import type {
  InlineEditChunkEvent,
  InlineEditParams,
  InlineEditResult,
} from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { DaemonClient } from './daemonClient';
import { promptInlineInstruction, registerInlinePrompt } from './inlinePrompt';
import { addedDeco, clearInlineDiff, paintInlineDiff, removedDeco } from './inlinePreview';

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
  public setHunk(editor: vscode.TextEditor, hunk: PendingInlineHunk): void {
    this.hunks.set(hunk.uri.toString(), hunk);
    paintInlineDiff(editor, hunk.insertedRange, hunk.originalText);
    this.emitter.fire();
  }

  public getHunk(uri: vscode.Uri): PendingInlineHunk | undefined {
    return this.hunks.get(uri.toString());
  }

  public clearHunk(uri: vscode.Uri): void {
    this.hunks.delete(uri.toString());
    clearInlineDiff(uri);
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
    this.emitter.dispose();
  }
}

export function registerInlineEdit(context: vscode.ExtensionContext, daemon: DaemonClient): void {
  const manager = new InlineHunkReviewManager();
  const prompt = registerInlinePrompt(context);
  context.subscriptions.push(
    manager,
    addedDeco,
    removedDeco,
    vscode.languages.registerCodeLensProvider({ scheme: 'file' }, manager),
    vscode.commands.registerCommand('t-nexus.inlineEdit', (opts?: { askOnly?: boolean }) =>
      executeInlineEdit(manager, daemon, prompt, Boolean(opts?.askOnly))
    ),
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
  daemon: DaemonClient,
  prompt: vscode.CommentController,
  askOnly: boolean
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Open a file to use T-Nexus IDE Inline Edit.');
    return;
  }

  const instruction = await promptInlineInstruction(prompt, editor);
  if (!instruction?.trim()) {
    return;
  }
  if (askOnly || instruction.trim().startsWith('?')) {
    const answer = await requestReplacement(
      editor.document,
      editor.selection.isEmpty
        ? new vscode.Range(editor.selection.active, editor.selection.active)
        : new vscode.Range(editor.selection.start, editor.selection.end),
      `Answer this question without rewriting code: ${instruction.trim().replace(/^\?/, '')}`,
      daemon,
      false
    );
    void vscode.window.showInformationMessage(answer.slice(0, 400) || 'No answer returned.');
    return;
  }

  const ranges =
    editor.selections.length > 0
      ? editor.selections.map((s) =>
          s.isEmpty ? new vscode.Range(s.active, s.active) : new vscode.Range(s.start, s.end)
        )
      : [
          editor.selection.isEmpty
            ? new vscode.Range(editor.selection.active, editor.selection.active)
            : new vscode.Range(editor.selection.start, editor.selection.end),
        ];
  for (const targetRange of ranges) {
    await applyInlineGeneration(editor, targetRange, instruction.trim(), manager, daemon);
  }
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
  let liveRange = targetRange;
  const replacement = await requestReplacement(
    doc,
    targetRange,
    instruction,
    daemon,
    true,
    async (preview) => {
      liveRange = await replaceLive(doc.uri, liveRange, preview);
    }
  );
  liveRange = await replaceLive(doc.uri, liveRange, replacement || originalText);
  const insertedRange = liveRange;
  manager.setHunk(editor, {
    uri: doc.uri,
    startLine: targetRange.start.line,
    endLine: insertedRange.end.line,
    originalText,
    insertedRange,
  });
  await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false });
}

async function replaceLive(
  uri: vscode.Uri,
  range: vscode.Range,
  text: string
): Promise<vscode.Range> {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(uri, range, text);
  await vscode.workspace.applyEdit(edit);
  const doc = await vscode.workspace.openTextDocument(uri);
  const startOffset = doc.offsetAt(range.start);
  return new vscode.Range(range.start, doc.positionAt(startOffset + text.length));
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
  daemon: DaemonClient,
  previewInEditor: boolean,
  onPreview?: (text: string) => Promise<void>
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

  const requestId = `inline-${Date.now()}`;
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Generating inline edit...',
      cancellable: true,
    },
    async (_progress, token) => {
      if (token.isCancellationRequested) {
        return '';
      }
      let streamed = '';
      const onNote = (method: string, payload: unknown) => {
        if (method !== 'edit/inline_chunk') {
          return;
        }
        const chunk = payload as InlineEditChunkEvent;
        if (chunk.request_id !== requestId) {
          return;
        }
        streamed += chunk.delta;
        const preview = chunk.replacement ?? streamed;
        if (previewInEditor && preview && onPreview) {
          void onPreview(preview);
        }
      };
      daemon.on('notification', onNote);
      token.onCancellationRequested(() => {
        void daemon.request('request/cancel', { request_id: requestId });
      });
      try {
        const params: InlineEditParams = {
          file_path: vscode.workspace.asRelativePath(doc.uri),
          language_id: doc.languageId,
          prefix,
          selection,
          suffix,
          instruction,
          config: getLlmConfig(),
          request_id: requestId,
        };
        const res = await daemon.request<InlineEditResult>('edit/inline', params);
        return res.replacement;
      } finally {
        daemon.off('notification', onNote);
      }
    }
  );
}
