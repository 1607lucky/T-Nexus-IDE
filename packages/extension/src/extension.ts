import type { HealthStatus, IndexBuildParams, IndexStats } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { registerCheckpointDiffProvider } from './checkpointDiff';
import { DaemonClient } from './daemonClient';
import { ChatViewProvider } from './chatViewProvider';
import { generateCommitMessage, reviewWorkspaceChanges } from './gitBridge';
import { registerMergeConflictResolver } from './mergeConflict';
import { registerNextEditFeatures } from './nextEdit';
import { SessionStore } from './sessionStore';
import { openTnexusSettingsPanel } from './settingsPanel';
import { registerInlineEdit } from './inlineEdit';
import { registerInlineCompletion } from './inlineCompletion';
import { initSettingsPanel } from './settingsPanel';
import { registerTerminalAi } from './terminalAi';
import { getLastFailedTerminalCommand, registerTerminalHistoryTracker } from './terminalHistory';
import { registerWelcomeAndUpdates } from './welcomePanel';
import { registerWorktreeCommands } from './worktreeManager';

let daemonClient: DaemonClient | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('T-Nexus IDE');
  daemonClient = new DaemonClient(context.extensionPath, output);
  daemonClient.start();
  initSettingsPanel(daemonClient);
  registerCheckpointDiffProvider(context, daemonClient);

  const sessions = new SessionStore(context.workspaceState);
  const chatProvider = new ChatViewProvider(context.extensionUri, daemonClient, sessions);
  registerInlineEdit(context, daemonClient);
  registerInlineCompletion(context, daemonClient);
  registerNextEditFeatures(context, daemonClient);
  registerMergeConflictResolver(context, daemonClient);
  registerTerminalAi(context, daemonClient);
  registerTerminalHistoryTracker(context);
  registerWorktreeCommands(context);
  registerWelcomeAndUpdates(context);
  context.subscriptions.push(
    output,
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chatProvider),
    vscode.commands.registerCommand('t-nexus.openChat', () => chatProvider.focusChatView()),
    vscode.commands.registerCommand('t-nexus.fixTerminalError', () => {
      const failed = getLastFailedTerminalCommand();
      const mention = failed
        ? {
            id: `term-${Date.now()}`,
            kind: 'terminal' as const,
            filePath: 'terminal',
            content: `Command: ${failed.command} (exit ${failed.exitCode ?? 'unknown'})`,
          }
        : undefined;
      return chatProvider.focusChatView(mention);
    }),
    vscode.commands.registerCommand('t-nexus.openSettingsMenu', () => openSettingsQuickPick()),
    vscode.commands.registerCommand('t-nexus.generateCommitMessage', async () => {
      try {
        await generateCommitMessage(daemonClient!);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Commit message generation failed: ${message}`);
      }
    }),
    vscode.commands.registerCommand('t-nexus.reviewChanges', async () => {
      try {
        await reviewWorkspaceChanges(daemonClient!);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`AI Code Review failed: ${message}`);
      }
    }),
    vscode.commands.registerCommand('t-nexus.checkHealth', async () => {
      try {
        const res = await daemonClient!.request<HealthStatus>('system/health');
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
        const params: IndexBuildParams = { workspace_root: workspaceRoot };
        const stats = await daemonClient!.request<IndexStats>('index/build', params);
        vscode.window.showInformationMessage(
          `T-Nexus IDE indexed ${stats.total_files} files (${stats.total_chunks} chunks) in ${stats.elapsed_ms}ms.`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Workspace indexing failed: ${message}`);
      }
    })
  );

  setupAutoIndexing(context, daemonClient, chatProvider, output);
}

function setupAutoIndexing(
  context: vscode.ExtensionContext,
  client: DaemonClient,
  chatProvider: ChatViewProvider,
  output: vscode.OutputChannel
): void {
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const initParams: IndexBuildParams = { workspace_root: folder.uri.fsPath };
    client
      .request<IndexStats>('index/build', initParams)
      .then((stats) => {
        chatProvider.postIndexStats(stats);
        output.appendLine(`[T-Nexus] Background index ready for ${folder.uri.fsPath}`);
      })
      .catch((err) => output.appendLine(`[T-Nexus] Background index skipped: ${err}`));
  }

  let saveTimer: NodeJS.Timeout | undefined;
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
      const root = folder?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) {
        return;
      }
      if (saveTimer) {
        clearTimeout(saveTimer);
      }
      saveTimer = setTimeout(() => {
        const params: IndexBuildParams = { workspace_root: root };
        client
          .request<IndexStats>('index/build', params)
          .then((stats) => chatProvider.postIndexStats(stats))
          .catch((err) => output.appendLine(`[T-Nexus] Auto-index skipped: ${err}`));
      }, 1500);
    })
  );
}

export function deactivate(): void {
  daemonClient?.dispose();
}

async function openSettingsQuickPick(): Promise<void> {
  const picked = await vscode.window.showQuickPick(
    [
      {
        label: '$(sparkle) T-Nexus Settings',
        description: 'LLM provider, API key, model, daemon & completion',
        target: 'tnexus' as const,
      },
      {
        label: '$(gear) VS Code Settings',
        description: 'Editor, theme, keybindings & general IDE settings',
        target: 'vscode' as const,
      },
    ],
    { placeHolder: 'Select settings to open' }
  );
  if (!picked) {
    return;
  }
  if (picked.target === 'tnexus') {
    openTnexusSettingsPanel();
  } else {
    await vscode.commands.executeCommand('workbench.action.openSettings');
  }
}
