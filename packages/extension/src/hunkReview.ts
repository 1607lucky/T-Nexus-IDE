import type { CheckpointOriginalParams, CheckpointOriginalResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getWorkspaceRoot } from './config';
import { DaemonClient } from './daemonClient';

interface Hunk {
  start: number;
  original: string[];
  current: string[];
}

interface HunkSession {
  uri: vscode.Uri;
  before: string;
  hunks: Hunk[];
}

const addedDeco = vscode.window.createTextEditorDecorationType({
  backgroundColor: 'rgba(46, 160, 67, 0.18)',
  isWholeLine: true,
});
const removedDeco = vscode.window.createTextEditorDecorationType({
  backgroundColor: 'rgba(248, 81, 73, 0.16)',
  isWholeLine: true,
  textDecoration: 'line-through',
});

let session: HunkSession | undefined;
const lensEmitter = new vscode.EventEmitter<void>();

export function registerHunkReview(context: vscode.ExtensionContext, daemon: DaemonClient): void {
  context.subscriptions.push(
    addedDeco,
    removedDeco,
    lensEmitter,
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file' },
      {
        onDidChangeCodeLenses: lensEmitter.event,
        provideCodeLenses(document) {
          if (!session || document.uri.toString() !== session.uri.toString()) {
            return [];
          }
          return session.hunks.flatMap((hunk, idx) => hunkLenses(document, hunk, idx));
        },
      }
    ),
    vscode.commands.registerCommand('t-nexus.reviewHunks', () => reviewHunks(daemon)),
    vscode.commands.registerCommand(
      't-nexus.decorateCheckpointHunks',
      (checkpointId: string, filePath: string) => decorateFileHunks(daemon, checkpointId, filePath)
    ),
    vscode.commands.registerCommand('t-nexus.acceptHunk', (idx: number) => acceptHunk(idx)),
    vscode.commands.registerCommand('t-nexus.rejectHunk', (idx: number) => rejectHunkAt(idx))
  );
}

export async function decorateFileHunks(
  daemon: DaemonClient,
  checkpointId: string,
  filePath: string
): Promise<void> {
  const root = getWorkspaceRoot();
  if (!root) {
    return;
  }
  const uri = vscode.Uri.file(`${root}/${filePath}`);
  const editor = await vscode.window.showTextDocument(uri, { preview: true, preserveFocus: true });
  const original = await daemon.request<CheckpointOriginalResult>('checkpoint/original', {
    workspace_root: root,
    checkpoint_id: checkpointId,
    file_path: filePath,
  } as CheckpointOriginalParams);
  const before = original.existed ? original.content : '';
  const hunks = collectHunks(before, editor.document.getText());
  session = { uri, before, hunks };
  paintHunks(editor, hunks);
  lensEmitter.fire();
}

async function reviewHunks(daemon: DaemonClient): Promise<void> {
  const root = getWorkspaceRoot();
  const editor = vscode.window.activeTextEditor;
  if (!root || !editor) {
    return;
  }
  const filePath = vscode.workspace.asRelativePath(editor.document.uri);
  const checkpoints = await daemon.request<Array<{ id: string; files: string[] }>>(
    'checkpoint/list',
    { workspace_root: root }
  );
  const match = checkpoints.find((cp) => cp.files.includes(filePath)) ?? checkpoints[0];
  if (!match) {
    vscode.window.showInformationMessage('No checkpoints available for hunk review.');
    return;
  }
  await decorateFileHunks(daemon, match.id, filePath);
  if (!session || session.hunks.length === 0) {
    vscode.window.showInformationMessage('No hunks found for this checkpoint.');
    return;
  }
  vscode.window.showInformationMessage('Use Accept / Reject CodeLens on each hunk.');
}

function hunkLenses(document: vscode.TextDocument, hunk: Hunk, idx: number): vscode.CodeLens[] {
  const line = Math.min(hunk.start, Math.max(0, document.lineCount - 1));
  const range = new vscode.Range(line, 0, line, 0);
  return [
    new vscode.CodeLens(range, {
      title: `$(check) Accept hunk ${idx + 1}`,
      command: 't-nexus.acceptHunk',
      arguments: [idx],
    }),
    new vscode.CodeLens(range, {
      title: `$(discard) Reject hunk ${idx + 1}`,
      command: 't-nexus.rejectHunk',
      arguments: [idx],
    }),
  ];
}

function paintHunks(editor: vscode.TextEditor, hunks: Hunk[]): void {
  const added: vscode.Range[] = [];
  const removed: vscode.DecorationOptions[] = [];
  for (const hunk of hunks) {
    for (let i = 0; i < hunk.current.length; i++) {
      const line = hunk.start + i;
      if (line < editor.document.lineCount) {
        added.push(editor.document.lineAt(line).range);
      }
    }
    if (hunk.original.length > 0) {
      const line = Math.min(hunk.start, Math.max(0, editor.document.lineCount - 1));
      for (const text of hunk.original.slice(0, 16)) {
        removed.push({
          range: editor.document.lineAt(line).range,
          renderOptions: {
            before: {
              contentText: text || ' ',
              backgroundColor: 'rgba(248, 81, 73, 0.18)',
              color: 'rgba(248, 81, 73, 0.95)',
              textDecoration: 'line-through',
            },
          },
        });
      }
    }
  }
  editor.setDecorations(addedDeco, added);
  editor.setDecorations(removedDeco, removed);
}

function collectHunks(before: string, after: string): Hunk[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    const start = j;
    const original: string[] = [];
    const current: string[] = [];
    while ((i < a.length || j < b.length) && a[i] !== b[j]) {
      if (i < a.length) {
        original.push(a[i]);
        i += 1;
      }
      if (j < b.length) {
        current.push(b[j]);
        j += 1;
      }
    }
    hunks.push({ start, original, current });
  }
  return hunks.slice(0, 40);
}

async function acceptHunk(idx: number): Promise<void> {
  if (!session) {
    return;
  }
  session.hunks = session.hunks.filter((_, i) => i !== idx);
  const editor = vscode.window.visibleTextEditors.find(
    (ed) => ed.document.uri.toString() === session?.uri.toString()
  );
  if (editor) {
    paintHunks(editor, session.hunks);
  }
  lensEmitter.fire();
}

async function rejectHunkAt(idx: number): Promise<void> {
  if (!session) {
    return;
  }
  const hunk = session.hunks[idx];
  const editor = vscode.window.visibleTextEditors.find(
    (ed) => ed.document.uri.toString() === session?.uri.toString()
  );
  if (!hunk || !editor) {
    return;
  }
  await rejectHunk(editor, hunk);
  const refreshed = await vscode.window.showTextDocument(session.uri, { preview: true });
  session.hunks = collectHunks(session.before, refreshed.document.getText());
  paintHunks(refreshed, session.hunks);
  lensEmitter.fire();
}

async function rejectHunk(editor: vscode.TextEditor, hunk: Hunk): Promise<void> {
  const start = new vscode.Position(hunk.start, 0);
  const endLine = Math.min(
    editor.document.lineCount - 1,
    hunk.start + Math.max(hunk.current.length - 1, 0)
  );
  const end = editor.document.lineAt(endLine).range.end;
  const edit = new vscode.WorkspaceEdit();
  const replacement = hunk.original.join('\n');
  edit.replace(editor.document.uri, new vscode.Range(start, end), replacement);
  await vscode.workspace.applyEdit(edit);
}
