import * as path from 'path';
import type {
  AgentDiagnosticsParams,
  AgentDiagnosticsResult,
  AgentEvent,
} from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getWorkspaceFolders, getWorkspaceRoot } from './config';
import { DaemonClient } from './daemonClient';
import { listIndexedDocs, readIndexedDoc } from './docsStore';
import { collectGitContext } from './gitBridge';
import { collectTerminalHistory } from './terminalHistory';
import {
  collectActiveSymbols,
  collectRulesSummary,
  listGlobalNotepads,
  readFolderSummary,
  readNotepadContent,
} from './symbolContext';

const MAX_SNIPPET_CHARS = 16_000;
const MAX_FILE_RESULTS = 12;
const EXCLUDE_GLOB = '**/{node_modules,target,.git,dist,out,.t-nexus}/**';

export interface SelectionSnippet {
  id: string;
  kind:
    | 'snippet'
    | 'file'
    | 'diagnostics'
    | 'git'
    | 'symbols'
    | 'rules'
    | 'notepad'
    | 'doc'
    | 'terminal'
    | 'image';
  filePath: string;
  languageId?: string;
  startLine?: number;
  endLine?: number;
  content?: string;
  dataUrl?: string;
}

export function captureActiveSelection(): SelectionSnippet | null {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    return null;
  }

  const doc = editor.document;
  const startLine = editor.selection.start.line + 1;
  const endLine = editor.selection.end.line + 1;
  const raw = doc.getText(editor.selection);
  const content =
    raw.length > MAX_SNIPPET_CHARS ? `${raw.slice(0, MAX_SNIPPET_CHARS)}\n... [truncated]` : raw;

  return {
    id: `snip-${Date.now()}-${startLine}`,
    kind: 'snippet',
    filePath: vscode.workspace.asRelativePath(doc.uri),
    languageId: doc.languageId,
    startLine,
    endLine,
    content,
  };
}

const BUILTIN_MENTIONS: Array<{ name: string; aliases: string[] }> = [
  { name: 'diagnostics', aliases: ['diagnostics', 'errors'] },
  { name: 'git', aliases: ['git'] },
  { name: 'symbols', aliases: ['symbols', 'code'] },
  { name: 'rules', aliases: ['rules'] },
  { name: 'terminal', aliases: ['terminal'] },
];

export async function findWorkspaceFiles(query: string): Promise<string[]> {
  const uris = await vscode.workspace.findFiles('**/*', EXCLUDE_GLOB, 400);
  const needle = query.trim().toLowerCase();
  const relPaths = uris.map((u) => vscode.workspace.asRelativePath(u));
  const folderSet = new Set<string>();
  for (const p of relPaths) {
    const slash = p.lastIndexOf('/');
    if (slash > 0) {
      folderSet.add(`${p.slice(0, slash)}/`);
    }
  }
  const combined = [
    ...listIndexedDocs(),
    ...listGlobalNotepads(),
    ...Array.from(folderSet),
    ...relPaths,
  ];
  const filtered = needle ? combined.filter((p) => p.toLowerCase().includes(needle)) : combined;
  filtered.sort((a, b) => a.length - b.length || a.localeCompare(b));
  const builtins = BUILTIN_MENTIONS.filter(
    (b) => !needle || b.aliases.some((a) => a.includes(needle))
  ).map((b) => b.name);
  return [...builtins, ...filtered].slice(0, MAX_FILE_RESULTS);
}

export async function formatAttachedContext(
  workspaceRoot: string | null,
  attachments: SelectionSnippet[]
): Promise<string> {
  if (attachments.length === 0) {
    return '';
  }

  const blocks: string[] = [];
  for (const item of attachments) {
    const block = await formatSingleAttachment(workspaceRoot, item);
    if (block) {
      blocks.push(block);
    }
  }
  return blocks.length > 0
    ? `<attached_context>\n${blocks.join('\n\n')}\n</attached_context>\n\n`
    : '';
}

async function formatSingleAttachment(
  workspaceRoot: string | null,
  item: SelectionSnippet
): Promise<string | null> {
  switch (item.kind) {
    case 'snippet':
      return formatSnippetAttachment(item);
    case 'diagnostics':
      return `Workspace Diagnostics (LSP Errors & Warnings):\n${collectWorkspaceDiagnostics()}`;
    case 'git':
      return `Git Context:\n${await collectGitContext(workspaceRoot)}`;
    case 'symbols':
      return `Active File Symbols:\n${await collectActiveSymbols()}`;
    case 'rules':
      return `Active Rules & Memories:\n${collectRulesSummary(workspaceRoot)}`;
    case 'notepad':
      return readNotepadContent(item.filePath);
    case 'doc':
      return readIndexedDoc(item.filePath);
    case 'terminal':
      return `Recent Terminal History:\n${collectTerminalHistory()}`;
    case 'file':
      return formatFileOrFolder(workspaceRoot, item.filePath);
    default:
      return null;
  }
}

function formatSnippetAttachment(item: SelectionSnippet): string | null {
  if (!item.content) {
    return null;
  }
  const range = item.startLine && item.endLine ? ` (L${item.startLine}-L${item.endLine})` : '';
  return `File: ${item.filePath}${range}\n\`\`\`${item.languageId ?? ''}\n${item.content}\n\`\`\``;
}

async function formatFileOrFolder(
  workspaceRoot: string | null,
  filePath: string
): Promise<string | null> {
  if (!workspaceRoot) {
    return null;
  }
  if (filePath.endsWith('/')) {
    return readFolderSummary(workspaceRoot, filePath);
  }
  const text = await readWorkspaceFileSafe(workspaceRoot, filePath);
  return text !== null ? `File: ${filePath}\n\`\`\`\n${text}\n\`\`\`` : null;
}

export async function prependAttachments<T extends { content: string }>(
  workspaceRoot: string | null,
  messages: T[],
  attachments: SelectionSnippet[]
): Promise<T[]> {
  if (messages.length === 0) {
    return messages;
  }
  const ideState = collectActiveIdeState();
  const attached = await formatAttachedContext(workspaceRoot, attachments);
  const prefix = `${ideState}${attached}`;
  if (!prefix) {
    return messages;
  }
  const copy = [...messages];
  const last = copy[copy.length - 1];
  copy[copy.length - 1] = { ...last, content: `${prefix}${last.content}` };
  return copy;
}

function collectActiveIdeState(): string {
  const lines: string[] = [];
  const folders = getWorkspaceFolders();
  if (folders.length > 0) {
    lines.push(`Workspace folders (${folders.length}):`);
    for (const f of folders) {
      lines.push(`- ${f.name}: ${f.path}`);
    }
  }
  const editor = vscode.window.activeTextEditor;
  if (editor && editor.document.uri.scheme === 'file') {
    const rel = vscode.workspace.asRelativePath(editor.document.uri);
    const line = editor.selection.active.line + 1;
    lines.push(`Active file: ${rel} (cursor line ${line})`);
  }
  const openTabs = vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .map((t) => (t.input instanceof vscode.TabInputText ? t.input.uri : null))
    .filter((u): u is vscode.Uri => Boolean(u && u.scheme === 'file'))
    .map((u) => vscode.workspace.asRelativePath(u));
  const uniqueTabs = Array.from(new Set(openTabs)).slice(0, 8);
  if (uniqueTabs.length > 0) {
    lines.push(`Open tabs: ${uniqueTabs.join(', ')}`);
  }
  return lines.length > 0 ? `<ide_state>\n${lines.join('\n')}\n</ide_state>\n\n` : '';
}

async function readWorkspaceFileSafe(
  workspaceRoot: string,
  relPath: string
): Promise<string | null> {
  try {
    const abs = path.resolve(workspaceRoot, relPath);
    if (!abs.startsWith(path.resolve(workspaceRoot))) {
      return null;
    }
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(abs));
    const text = Buffer.from(bytes).toString('utf8');
    return text.length > MAX_SNIPPET_CHARS
      ? `${text.slice(0, MAX_SNIPPET_CHARS)}\n... [truncated]`
      : text;
  } catch (err) {
    console.debug('[T-Nexus IDE] Failed to read attached file:', relPath, err);
    return null;
  }
}

export { applyCodeToActiveEditor, openWorkspaceFile } from './symbolContext';

export function replyDiagnosticsIfRequested(
  daemon: DaemonClient,
  method: string,
  params: unknown
): boolean {
  if (method !== 'agent/event') {
    return false;
  }
  const ev = (params as AgentEvent)?.event;
  if (ev?.kind !== 'diagnostics_requested') {
    return false;
  }
  setTimeout(() => {
    const req: AgentDiagnosticsParams = {
      diag_id: ev.diag_id,
      diagnostics: collectFileDiagnostics(getWorkspaceRoot(), ev.file_path),
    };
    void daemon
      .request<AgentDiagnosticsResult>('agent/diagnostics', req)
      .catch((err) => console.debug('[T-Nexus] Diagnostics reply skipped:', err));
  }, 350);
  return true;
}

export function collectFileDiagnostics(workspaceRoot: string | null, relPath: string): string {
  if (!workspaceRoot || !relPath) {
    return '';
  }
  const uri = vscode.Uri.file(path.resolve(workspaceRoot, relPath));
  const list = vscode.languages.getDiagnostics(uri);
  const entries: string[] = [];
  for (const d of list) {
    if (d.severity > vscode.DiagnosticSeverity.Warning) {
      continue;
    }
    const level = d.severity === vscode.DiagnosticSeverity.Error ? 'Error' : 'Warning';
    entries.push(`${relPath}:${d.range.start.line + 1}: [${level}] ${d.message}`);
    if (entries.length >= 15) {
      break;
    }
  }
  return entries.join('\n');
}

export function collectWorkspaceDiagnostics(): string {
  const entries: string[] = [];
  for (const [uri, list] of vscode.languages.getDiagnostics()) {
    const rel = vscode.workspace.asRelativePath(uri);
    for (const d of list) {
      if (d.severity > vscode.DiagnosticSeverity.Warning) {
        continue;
      }
      const level = d.severity === vscode.DiagnosticSeverity.Error ? 'Error' : 'Warning';
      entries.push(`${rel}:${d.range.start.line + 1}: [${level}] ${d.message}`);
      if (entries.length >= 25) {
        return entries.join('\n');
      }
    }
  }
  return entries.length > 0 ? entries.join('\n') : 'No errors or warnings found in workspace.';
}
