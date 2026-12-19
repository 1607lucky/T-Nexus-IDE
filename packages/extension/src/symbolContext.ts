import * as fs from 'fs';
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
