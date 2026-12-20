import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';

export function registerEditorExtras(
  context: vscode.ExtensionContext,
  chatProvider: ChatViewProvider
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.addTerminalSelectionToChat', () => {
      const terminal = vscode.window.activeTerminal as
        (vscode.Terminal & { selection?: string }) | undefined;
      const selected = terminal?.selection?.trim();
      if (!selected) {
        vscode.window.showInformationMessage('Select terminal output first.');
        return;
      }
      return chatProvider.focusChatView({
        id: `term-sel-${Date.now()}`,
        kind: 'terminal',
        filePath: 'terminal',
        content: selected,
      });
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.scheme !== 'file' || e.contentChanges.length === 0) {
        return;
      }
      const inserted = e.contentChanges[0]?.text ?? '';
      if (inserted.length < 8) {
        return;
      }
      void maybeImportAfterPaste(inserted);
    }),
    vscode.commands.registerCommand('t-nexus.inlineAskOnly', async () => {
      await vscode.commands.executeCommand('t-nexus.inlineEdit', { askOnly: true });
    })
  );
}

async function maybeImportAfterPaste(inserted: string): Promise<void> {
  const clip = (await vscode.env.clipboard.readText()).trim();
  if (!clip || inserted.trim() !== clip) {
    return;
  }
  try {
    await vscode.commands.executeCommand('editor.action.addMissingImports');
  } catch (err) {
    console.debug('[T-Nexus IDE] Paste import skipped:', err);
  }
}
