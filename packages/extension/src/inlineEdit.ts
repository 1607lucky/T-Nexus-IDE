import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { DaemonClient } from './daemonClient';

interface PendingInlineHunk {
  uri: vscode.Uri;
  startLine: number;
  endLine: number;
  originalText: string;
  insertedRange: vscode.Range;
}

class InlineHunkReviewManager implements vscode.CodeLensProvider {
  private readonly hunks = new Map<string, PendingInlineHunk>();
  private readonly emitter = new vscode.EventEmitter<void>();
  public readonly onDidChangeCodeLenses = this.emitter.event;
  private readonly decoration = vscode.window.createTextEditorDecorationType({
    backgroundColor: 'rgba(46, 160, 67, 0.20)',
    isWholeLine: true,
    overviewRulerColor: 'rgba(46, 160, 67, 0.8)',
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });

  public setHunk(editor: vscode.TextEditor, hunk: PendingInlineHunk): void {
    this.hunks.set(hunk.uri.toString(), hunk);
    editor.setDecorations(this.decoration, [hunk.insertedRange]);
    this.emitter.fire();
  }

  public getHunk(uri: vscode.Uri): PendingInlineHunk | undefined {
    return this.hunks.get(uri.toString());
  }

  public clearHunk(uri: vscode.Uri): void {
    this.hunks.delete(uri.toString());
    for (const ed of vscode.window.visibleTextEditors) {
      if (ed.document.uri.toString() === uri.toString()) {
        ed.setDecorations(this.decoration, []);
      }
    }
    this.emitter.fire();
  }

  public provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const hunk = this.hunks.get(document.uri.toString());
    if (!hunk) {
      return [];
    }
    const line = Math.min(hunk.startLine, Math.max(0, document.lineCount - 1));
    const range = new vscode.Range(line, 0, line, 0);
    return [
      new vscode.CodeLens(range, {
        title: '$(check) Accept AI Edit',
        command: 't-nexus.inlineAccept',
        arguments: [document.uri],
      }),
      new vscode.CodeLens(range, {
        title: '$(discard) Reject',
        command: 't-nexus.inlineReject',
        arguments: [document.uri],
      }),
      new vscode.CodeLens(range, {
        title: '$(edit) Follow-up',
        command: 't-nexus.inlineFollowUp',
        arguments: [document.uri],
      }),
    ];
  }

  public dispose(): void {
    this.decoration.dispose();
    this.emitter.dispose();
  }
}

export function registerInlineEdit(context: vscode.ExtensionContext, daemon: DaemonClient): void {
  const manager = new InlineHunkReviewManager();
  context.subscriptions.push(
    manager,
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, manager),
    vscode.commands.registerCommand('t-nexus.inlineEdit', () => executeInlineEdit(manager, daemon)),
    vscode.commands.registerCommand('t-nexus.inlineAccept', (uri: vscode.Uri) =>
      manager.clearHunk(uri)
    ),
    vscode.commands.registerCommand('t-nexus.inlineReject', (uri: vscode.Uri) =>
      rejectInlineHunk(manager, uri)
    ),
    vscode.commands.registerCommand('t-nexus.inlineFollowUp', (uri: vscode.Uri) =>
      followUpInlineHunk(manager, daemon, uri)
    )
  );
}

async function executeInlineEdit(
  manager: InlineHunkReviewManager,
  daemon: DaemonClient
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Open a file to use T-Nexus IDE Inline Edit.');
    return;
  }

  const isEmpty = editor.selection.isEmpty;
  const instruction = await vscode.window.showInputBox({
    prompt: isEmpty
      ? 'T-Nexus IDE: Generate code at cursor (Cmd+K)'
      : 'T-Nexus IDE: Edit selection (Cmd+K)',
    placeHolder: isEmpty
      ? 'Describe what code to generate here...'
      : 'Describe how to modify the selected code...',
  });
  if (!instruction?.trim()) {
    return;
  }

  const targetRange = isEmpty
    ? new vscode.Range(editor.selection.active, editor.selection.active)
    : new vscode.Range(editor.selection.start, editor.selection.end);

  await applyInlineGeneration(editor, targetRange, instruction.trim(), manager, daemon);
}

async function applyInlineGeneration(
  editor: vscode.TextEditor,
  targetRange: vscode.Range,
  instruction: string,
  manager: InlineHunkReviewManager,
  daemon: DaemonClient
): Promise<void> {
  const doc = editor.document;
  const originalText = doc.getText(targetRange);
  const replacement = await requestReplacement(doc, targetRange, instruction, daemon);
  const startOffset = doc.offsetAt(targetRange.start);

  const edit = new vscode.WorkspaceEdit();
  edit.replace(doc.uri, targetRange, replacement);
  if (!(await vscode.workspace.applyEdit(edit))) {
    return;
  }

  const updatedDoc = editor.document;
  const endPos = updatedDoc.positionAt(startOffset + replacement.length);
  const insertedRange = new vscode.Range(targetRange.start, endPos);
  manager.setHunk(editor, {
    uri: doc.uri,
    startLine: targetRange.start.line,
    endLine: endPos.line,
    originalText,
    insertedRange,
  });
}

async function rejectInlineHunk(manager: InlineHunkReviewManager, uri: vscode.Uri): Promise<void> {
  const hunk = manager.getHunk(uri);
  if (!hunk) {
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.replace(uri, hunk.insertedRange, hunk.originalText);
  await vscode.workspace.applyEdit(edit);
  manager.clearHunk(uri);
}

async function followUpInlineHunk(
  manager: InlineHunkReviewManager,
  daemon: DaemonClient,
  uri: vscode.Uri
): Promise<void> {
  const hunk = manager.getHunk(uri);
  const editor = vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.toString() === uri.toString()
  );
  if (!hunk || !editor) {
    return;
  }
  const followUp = await vscode.window.showInputBox({
    prompt: 'T-Nexus IDE: Follow-up refinement',
    placeHolder: 'e.g. handle edge cases, add JSDoc, use async/await...',
  });
  if (!followUp?.trim()) {
    return;
  }
  const preservedOriginal = hunk.originalText;
  await applyInlineGeneration(editor, hunk.insertedRange, followUp.trim(), manager, daemon);
  const refreshed = manager.getHunk(uri);
  if (refreshed) {
    manager.setHunk(editor, { ...refreshed, originalText: preservedOriginal });
  }
}

async function requestReplacement(
  doc: vscode.TextDocument,
  targetRange: vscode.Range,
  instruction: string,
  daemon: DaemonClient
): Promise<string> {
  const prefixStartLine = Math.max(0, targetRange.start.line - 40);
  const suffixEndLine = Math.min(doc.lineCount - 1, targetRange.end.line + 40);

  const prefix = doc.getText(
    new vscode.Range(prefixStartLine, 0, targetRange.start.line, targetRange.start.character)
  );
  const selection = doc.getText(targetRange);
  const suffix = doc.getText(
    new vscode.Range(
      targetRange.end.line,
      targetRange.end.character,
      suffixEndLine,
      doc.lineAt(suffixEndLine).text.length
    )
  );

  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Generating inline edit...',
      cancellable: false,
    },
    async () => {
      const params: InlineEditParams = {
        file_path: vscode.workspace.asRelativePath(doc.uri),
        language_id: doc.languageId,
        prefix,
        selection,
        suffix,
        instruction,
        config: getLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return res.replacement;
    }
  );
}
