import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

const MAX_SYMBOLS = 40;
const MAX_FOLDER_ITEMS = 60;

export async function collectActiveSymbols(): Promise<string> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return 'No active editor open.';
  }
  const rel = vscode.workspace.asRelativePath(editor.document.uri);
  const symbols = await vscode.commands.executeCommand<
    Array<vscode.DocumentSymbol | vscode.SymbolInformation>
  >('vscode.executeDocumentSymbolProvider', editor.document.uri);

  if (!symbols || symbols.length === 0) {
    return `No LSP symbols found in ${rel}.`;
  }

  const lines: string[] = [];
  collectSymbolLines(symbols, '', lines);
  return `File: ${rel}\n${lines.slice(0, MAX_SYMBOLS).join('\n')}`;
}

function collectSymbolLines(
  items: Array<vscode.DocumentSymbol | vscode.SymbolInformation>,
  indent: string,
  out: string[]
): void {
  for (const sym of items) {
    if (out.length >= MAX_SYMBOLS) {
      return;
    }
    const kind = vscode.SymbolKind[sym.kind] ?? 'Symbol';
    if ('range' in sym) {
      const start = sym.range.start.line + 1;
      const end = sym.range.end.line + 1;
      out.push(`${indent}- [${kind}] ${sym.name} (L${start}-L${end})`);
      if (sym.children.length > 0) {
        collectSymbolLines(sym.children, `${indent}  `, out);
      }
    } else {
      const line = sym.location.range.start.line + 1;
      out.push(`${indent}- [${kind}] ${sym.name} (L${line})`);
    }
  }
}

export function listGlobalNotepads(): string[] {
  const dir = path.join(os.homedir(), '.t-nexus', 'notepads');
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => `notepad:${f.slice(0, -3)}`);
}

export function readNotepadContent(nameWithPrefix: string): string | null {
  const name = nameWithPrefix.replace(/^notepad:/, '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!name) {
    return null;
  }
  const file = path.join(os.homedir(), '.t-nexus', 'notepads', `${name}.md`);
  if (!fs.existsSync(file)) {
    return null;
  }
  return `Notepad (${name}):\n${fs.readFileSync(file, 'utf8').slice(0, 12_000)}`;
}

export function collectRulesSummary(workspaceRoot: string | null): string {
  const candidates: string[] = [path.join(os.homedir(), '.t-nexus', 'memories.md')];
  collectRuleFiles(path.join(os.homedir(), '.t-nexus', 'rules'), candidates);
  if (workspaceRoot) {
    candidates.push(
      path.join(workspaceRoot, 'AGENTS.md'),
      path.join(workspaceRoot, 'CLAUDE.md'),
      path.join(workspaceRoot, '.cursorrules')
    );
    collectRuleFiles(path.join(workspaceRoot, '.t-nexus', 'rules'), candidates);
    collectRuleFiles(path.join(workspaceRoot, '.cursor', 'rules'), candidates);
  }
  const parts: string[] = [];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      parts.push(`### ${path.basename(file)}\n${fs.readFileSync(file, 'utf8').slice(0, 3000)}`);
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : 'No rules or memories configured yet.';
}

function collectRuleFiles(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      collectRuleFiles(full, out);
    } else if (/\.(md|mdc|txt)$/.test(name)) {
      out.push(full);
    }
  }
}

export async function applyCodeToActiveEditor(
  code: string,
  _payload?: { fastApply?: boolean }
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Open a file in the editor first to apply this code block.');
    return;
  }
  const targetRange = editor.selection.isEmpty
    ? new vscode.Range(editor.selection.active, editor.selection.active)
    : new vscode.Range(editor.selection.start, editor.selection.end);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(editor.document.uri, targetRange, code);
  if (await vscode.workspace.applyEdit(edit)) {
    vscode.window.showInformationMessage(
      `Applied snippet to ${vscode.workspace.asRelativePath(editor.document.uri)} (Cmd+Z to undo).`
    );
  }
}

export async function openWorkspaceFile(
  workspaceRoot: string | null,
  relPath: string,
  startLine?: number
): Promise<void> {
  if (!workspaceRoot || !relPath) {
    return;
  }
  const abs = path.resolve(workspaceRoot, relPath);
  if (!abs.startsWith(path.resolve(workspaceRoot))) {
    return;
  }
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    if (startLine && startLine > 0) {
      const pos = new vscode.Position(startLine - 1, 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`Cannot open ${relPath}: ${message}`);
  }
}

export async function readWorkspaceFileSafe(
  workspaceRoot: string,
  relPath: string,
  maxChars = 16_000
): Promise<string | null> {
  try {
    const abs = path.resolve(workspaceRoot, relPath);
    if (!abs.startsWith(path.resolve(workspaceRoot))) {
      return null;
    }
    const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === abs);
    const text = open
      ? open.getText()
      : Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(abs))).toString('utf8');
    return text.length > maxChars ? `${text.slice(0, maxChars)}\n... [truncated]` : text;
  } catch (err) {
    console.debug('[T-Nexus IDE] Failed to read attached file:', relPath, err);
    return null;
  }
}

export function readFolderSummary(workspaceRoot: string, relFolder: string): string | null {
  const clean = relFolder.replace(/\/+$/, '');
  const abs = path.resolve(workspaceRoot, clean);
  if (!abs.startsWith(path.resolve(workspaceRoot))) {
    return null;
  }
  try {
    const entries = fs
      .readdirSync(abs, { withFileTypes: true })
      .filter((e) => !['.git', 'node_modules', 'target', '.t-nexus', 'dist'].includes(e.name))
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort();
    const shown = entries.slice(0, MAX_FOLDER_ITEMS);
    const suffix =
      entries.length > MAX_FOLDER_ITEMS
        ? `\n... (${entries.length - MAX_FOLDER_ITEMS} more entries)`
        : '';
    return `Folder: ${clean}/\n${shown.join('\n')}${suffix}`;
  } catch (err) {
    console.debug('[T-Nexus IDE] Failed to list folder:', clean, err);
    return null;
  }
}
