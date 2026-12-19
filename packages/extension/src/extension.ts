import * as vscode from 'vscode';
import { DaemonClient } from './daemonClient';
import { ChatViewProvider } from './chatViewProvider';
import { registerInlineEdit } from './inlineEdit';
import { registerInlineCompletion } from './inlineCompletion';

let daemonClient: DaemonClient | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('T-Nexus IDE');
  daemonClient = new DaemonClient(context.extensionPath, output);
  daemonClient.start();

  const chatProvider = new ChatViewProvider(context.extensionUri, daemonClient);
  registerInlineEdit(context, daemonClient);
  registerInlineCompletion(context, daemonClient);
  context.subscriptions.push(
    output,
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chatProvider),
    vscode.commands.registerCommand('t-nexus.checkHealth', async () => {
      try {
        const res = await daemonClient!.request<{ name: string; version: string; status: string }>(
          'system/health'
        );
        vscode.window.showInformationMessage(`${res.name} v${res.version} — status: ${res.status}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`T-Nexus Daemon check failed: ${message}`);
      }
    }),
    vscode.commands.registerCommand('t-nexus.indexWorkspace', async () => {
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!workspaceRoot) {
        vscode.window.showWarningMessage('Open a folder first to index the workspace.');
        return;
      }
      try {
        const stats = await daemonClient!.request<{
          total_files: number;
          indexed_files: number;
          total_chunks: number;
          elapsed_ms: number;
        }>('index/build', { workspace_root: workspaceRoot });
        vscode.window.showInformationMessage(
          `T-Nexus IDE indexed ${stats.total_files} files (${stats.total_chunks} chunks) in ${stats.elapsed_ms}ms.`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Workspace indexing failed: ${message}`);
      }
    })
  );

  // Trigger initial background incremental index if a workspace is open
  const initialRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (initialRoot) {
    daemonClient
      .request('index/build', { workspace_root: initialRoot })
      .then(() => output.appendLine(`[T-Nexus] Background index ready for ${initialRoot}`))
      .catch((err) => output.appendLine(`[T-Nexus] Background index skipped: ${err}`));
  }
}

export function deactivate(): void {
  daemonClient?.dispose();
}
