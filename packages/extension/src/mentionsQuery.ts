import * as vscode from 'vscode';
import { listIndexedDocs } from './docsStore';
import { listGlobalNotepads } from './symbolContext';

const MAX_FILE_RESULTS = 40;
const EXCLUDE_GLOB = '**/{node_modules,target,.git,dist,out,.t-nexus}/**';

export const BUILTIN_MENTIONS: Array<{ name: string; aliases: string[] }> = [
  { name: 'diagnostics', aliases: ['diagnostics', 'errors'] },
  { name: 'git', aliases: ['git'] },
  { name: 'git:commit', aliases: ['commit'] },
  { name: 'git:branch', aliases: ['branch'] },
  { name: 'symbols', aliases: ['symbols', 'code'] },
  { name: 'rules', aliases: ['rules'] },
  { name: 'terminal', aliases: ['terminal', 'terminals'] },
  { name: 'web', aliases: ['web'] },
  { name: 'browser', aliases: ['browser'] },
  { name: 'codebase', aliases: ['codebase'] },
  { name: 'past:recent', aliases: ['past', 'chats'] },
  { name: 'blame', aliases: ['blame'] },
];

let pastChatMentions: () => string[] = () => [];

export function setPastChatMentions(loader: () => string[]): void {
  pastChatMentions = loader;
}

export async function findWorkspaceFiles(query: string): Promise<string[]> {
  const needle = query.trim();
  if (needle.includes('/') || needle.endsWith('/')) {
    return listFolderChildren(needle);
  }
  const uris = await vscode.workspace.findFiles('**/*', EXCLUDE_GLOB, 2000);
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
  const lower = needle.toLowerCase();
  const filtered = lower ? combined.filter((p) => p.toLowerCase().includes(lower)) : combined;
  filtered.sort((a, b) => a.length - b.length || a.localeCompare(b));
  const builtins = BUILTIN_MENTIONS.filter(
    (b) => !lower || b.aliases.some((a) => a.includes(lower))
  ).map((b) => b.name);
  const chats = pastChatMentions().filter(
    (id) => !lower || id.toLowerCase().includes(lower) || 'chats'.includes(lower)
  );
  return [...builtins, ...chats, ...filtered].slice(0, MAX_FILE_RESULTS);
}

async function listFolderChildren(query: string): Promise<string[]> {
  const root = vscode.workspace.workspaceFolders?.[0];
  if (!root) {
    return [];
  }
  const normalized = query.replace(/^\/+/, '');
  const slash = normalized.lastIndexOf('/');
  const dirRel = slash >= 0 ? normalized.slice(0, slash) : '';
  const prefix = slash >= 0 ? normalized.slice(slash + 1).toLowerCase() : normalized.toLowerCase();
  if (dirRel.includes('..')) {
    return [];
  }
  const dirUri = dirRel ? vscode.Uri.joinPath(root.uri, dirRel) : root.uri;
  let entries: [string, vscode.FileType][] = [];
  try {
    entries = await vscode.workspace.fs.readDirectory(dirUri);
  } catch (err) {
    console.debug('[T-Nexus IDE] Mention folder skipped:', dirRel, err);
    return [];
  }
  const out: string[] = [];
  for (const [name, kind] of entries) {
    if (name.startsWith('.') || name === 'node_modules' || name === 'target') {
      continue;
    }
    if (prefix && !name.toLowerCase().includes(prefix)) {
      continue;
    }
    const rel = dirRel ? `${dirRel}/${name}` : name;
    out.push(kind === vscode.FileType.Directory ? `${rel}/` : rel);
  }
  out.sort((a, b) => a.localeCompare(b));
  return out.slice(0, MAX_FILE_RESULTS);
}
