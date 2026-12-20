import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getCompletionLlmConfig } from './config';
import { DaemonClient } from './daemonClient';

interface EditHistoryEntry {
  filePath: string;
  line: number;
  text: string;
}

const MAX_EDIT_HISTORY = 8;
const recentEdits: EditHistoryEntry[] = [];

export function formatRecentEdits(): string {
  if (recentEdits.length === 0) {
    return '';
  }
  return recentEdits
    .slice(0, 5)
    .map((e) => `${e.filePath}:${e.line}: ${e.text.replace(/\s+/g, ' ').slice(0, 100)}`)
    .join('\n');
}

async function runAutoImportAfterTab(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  try {
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
      'vscode.executeCodeActionProvider',
      editor.document.uri,
      editor.selection,
      vscode.CodeActionKind.Source.append('addMissingImports').value
    );
    if (actions && actions.length > 0 && actions[0].edit) {
      await vscode.workspace.applyEdit(actions[0].edit);
    }
  } catch (err) {
    console.debug('[T-Nexus IDE] Auto-import skipped:', err);
  }
  void jumpToNextSimilarEdit(editor);
}

async function jumpToNextSimilarEdit(editor: vscode.TextEditor): Promise<void> {
  const needle = editor.document.lineAt(editor.selection.active.line).text.trim();
  if (needle.length < 4) {
    return;
  }
  const key = needle.slice(0, 24);
  for (let line = editor.selection.active.line + 1; line < editor.document.lineCount; line++) {
    if (editor.document.lineAt(line).text.includes(key)) {
      const pos = new vscode.Position(line, 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos));
      return;
    }
  }
  await jumpToOtherFile(editor.document.uri, key);
}

async function jumpToOtherFile(current: vscode.Uri, key: string): Promise<void> {
  const files = await vscode.workspace.findFiles(
    '**/*.{ts,tsx,js,jsx,rs,py,go}',
    '**/node_modules/**',
    40
  );
  for (const uri of files) {
    if (uri.toString() === current.toString()) {
      continue;
    }
    const doc = await vscode.workspace.openTextDocument(uri);
    for (let line = 0; line < doc.lineCount; line++) {
      if (doc.lineAt(line).text.includes(key)) {
        const editor = await vscode.window.showTextDocument(doc, { preview: false });
        const pos = new vscode.Position(line, 0);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos));
        return;
      }
    }
  }
}

async function runNextEditPrediction(daemon: DaemonClient): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const doc = editor.document;
  const startLine = Math.max(0, editor.selection.active.line - 3);
  const endLine = Math.min(doc.lineCount - 1, editor.selection.active.line + 5);
  const targetRange = new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).text.length);
  const prefixStart = Math.max(0, startLine - 30);
  const suffixEnd = Math.min(doc.lineCount - 1, endLine + 30);

  const prefix = doc.getText(new vscode.Range(prefixStart, 0, startLine, 0));
  const selection = doc.getText(targetRange);
  const suffix = doc.getText(
    new vscode.Range(
      endLine,
      doc.lineAt(endLine).text.length,
      suffixEnd,
      doc.lineAt(suffixEnd).text.length
    )
  );
  const historyNote = formatRecentEdits();

  const replacement = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Predicting next edit...',
      cancellable: false,
    },
    async () => {
      const params: InlineEditParams = {
        file_path: vscode.workspace.asRelativePath(doc.uri),
        language_id: doc.languageId,
        prefix: historyNote ? `// Recent edits:\n${historyNote}\n\n${prefix}` : prefix,
        selection,
        suffix,
        instruction:
          'Based on the recent edit history and surrounding code, predict the exact multi-line rewrite needed for <SELECTION>. Return ONLY the replacement code.',
        config: getCompletionLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return res.replacement;
    }
  );

  if (!replacement || replacement.trim() === selection.trim()) {
    vscode.window.showInformationMessage('No next edit predicted for this block.');
    return;
  }

  const pick = await vscode.window.showInformationMessage(
    'Apply T-Nexus Next Edit Prediction?',
    'Accept (Tab)',
    'Dismiss'
  );
  if (pick === 'Accept (Tab)') {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, targetRange, replacement);
    await vscode.workspace.applyEdit(edit);
    await runAutoImportAfterTab();
  }
}

let nextEditTimer: NodeJS.Timeout | undefined;

function maybeSuggestNextEdit(daemon: DaemonClient, e: vscode.TextDocumentChangeEvent): void {
  if (e.document.uri.scheme !== 'file' || e.contentChanges.length === 0) {
    return;
  }
  if (nextEditTimer) {
    clearTimeout(nextEditTimer);
  }
  nextEditTimer = setTimeout(() => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.toString() !== e.document.uri.toString()) {
      return;
    }
    void runNextEditPrediction(daemon);
  }, 1400);
}

export function registerNextEditFeatures(
  context: vscode.ExtensionContext,
  daemon: DaemonClient
): void {
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => {
      maybeSuggestNextEdit(daemon, e);
      if (e.document.uri.scheme !== 'file' || e.contentChanges.length === 0) {
        return;
      }
      const change = e.contentChanges[0];
      const text = change.text.trim();
      if (!text) {
        return;
      }
      recentEdits.unshift({
        filePath: vscode.workspace.asRelativePath(e.document.uri),
        line: change.range.start.line + 1,
        text,
      });
      if (recentEdits.length > MAX_EDIT_HISTORY) {
        recentEdits.pop();
      }
    }),
    vscode.commands.registerCommand('t-nexus.autoImportAfterTab', () => runAutoImportAfterTab()),
    vscode.commands.registerCommand('t-nexus.nextEditPredict', async () => {
      try {
        await runNextEditPrediction(daemon);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Next Edit Prediction failed: ${message}`);
      }
    })
  );
}
