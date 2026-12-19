import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { DaemonClient } from './daemonClient';

const PREVIEW_SCHEME = 'tnexus-inline-diff';

class InlineDiffContentProvider implements vscode.TextDocumentContentProvider {
  private contents = new Map<string, string>();
  private emitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.emitter.event;

  public setContent(uri: vscode.Uri, text: string): void {
    this.contents.set(uri.toString(), text);
    this.emitter.fire(uri);
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }
}

export function registerInlineEdit(context: vscode.ExtensionContext, daemon: DaemonClient): void {
  const provider = new InlineDiffContentProvider();
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, provider),
    vscode.commands.registerCommand('t-nexus.inlineEdit', () => executeInlineEdit(provider, daemon))
  );
}

async function executeInlineEdit(
  provider: InlineDiffContentProvider,
  daemon: DaemonClient
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Open a file to use T-Nexus IDE Inline Edit.');
    return;
  }

  const instruction = await vscode.window.showInputBox({
    prompt: 'T-Nexus IDE Inline Edit (Cmd+K)',
    placeHolder: 'Describe how to edit the selected code (or insert at cursor)...',
  });
  if (!instruction?.trim()) {
    return;
  }

  const doc = editor.document;
  const targetRange = editor.selection.isEmpty
    ? doc.lineAt(editor.selection.active.line).range
    : new vscode.Range(editor.selection.start, editor.selection.end);

  const replacement = await requestReplacement(doc, targetRange, instruction.trim(), daemon);
  await previewAndApply(doc, targetRange, replacement, provider);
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

async function previewAndApply(
  doc: vscode.TextDocument,
  targetRange: vscode.Range,
  replacement: string,
  provider: InlineDiffContentProvider
): Promise<void> {
  const fullText = doc.getText();
  const startOffset = doc.offsetAt(targetRange.start);
  const endOffset = doc.offsetAt(targetRange.end);
  const proposedFullText = fullText.slice(0, startOffset) + replacement + fullText.slice(endOffset);

  const previewUri = vscode.Uri.parse(
    `${PREVIEW_SCHEME}:${doc.fileName}.proposed?ts=${Date.now()}`
  );
  provider.setContent(previewUri, proposedFullText);

  await vscode.commands.executeCommand(
    'vscode.diff',
    doc.uri,
    previewUri,
    `T-Nexus IDE Diff: ${vscode.workspace.asRelativePath(doc.uri)}`
  );

  const choice = await vscode.window.showInformationMessage(
    'Apply T-Nexus IDE inline edit?',
    { modal: false },
    'Accept',
    'Reject'
  );

  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');

  if (choice === 'Accept') {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, targetRange, replacement);
    await vscode.workspace.applyEdit(edit);
  }
}
