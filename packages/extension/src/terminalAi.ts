import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { DaemonClient } from './daemonClient';

async function runTerminalAiCommand(daemon: DaemonClient): Promise<void> {
  const instruction = await vscode.window.showInputBox({
    title: 'T-Nexus IDE: Terminal AI Command (Cmd+K)',
    prompt: 'Describe the shell command you want to generate',
    placeHolder: 'e.g. find all .rs files modified in the last 24 hours',
  });
  if (!instruction?.trim()) {
    return;
  }

  const command = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Generating shell command...',
      cancellable: false,
    },
    async () => {
      const params: InlineEditParams = {
        file_path: 'terminal.sh',
        language_id: 'shellscript',
        prefix: `OS: ${process.platform}, Shell: ${process.env.SHELL ?? 'sh'}`,
        selection: '',
        suffix: '',
        instruction: `Generate a single safe shell command for: ${instruction.trim()}. Return ONLY the command line, with no markdown fences, explanations, or quotes.`,
        config: getLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return cleanShellOutput(res.replacement);
    }
  );

  if (!command) {
    vscode.window.showWarningMessage('T-Nexus IDE did not return a shell command.');
    return;
  }

  const picked = await vscode.window.showQuickPick(
    [
      { label: `$(play) Run: ${command}`, action: 'run' as const },
      { label: `$(edit) Insert without running`, action: 'insert' as const },
      { label: `$(close) Cancel`, action: 'cancel' as const },
    ],
    { placeHolder: `Review generated command: ${command}` }
  );
  if (!picked || picked.action === 'cancel') {
    return;
  }

  const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal('T-Nexus');
  terminal.show(false);
  terminal.sendText(command, picked.action === 'run');
}

function cleanShellOutput(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(trimmed);
  const body = fenced ? fenced[1].trim() : trimmed;
  return body.split('\n')[0].replace(/^`|`$/g, '').trim();
}

export function registerTerminalAi(context: vscode.ExtensionContext, daemon: DaemonClient): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.terminalCommand', async () => {
      try {
        await runTerminalAiCommand(daemon);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Terminal AI command failed: ${message}`);
      }
    })
  );
}
