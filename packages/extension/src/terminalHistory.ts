import * as vscode from 'vscode';

export interface TerminalCommandEntry {
  command: string;
  exitCode?: number;
  cwd?: string;
  timestamp: number;
}

const MAX_TERMINAL_HISTORY = 12;
const history: TerminalCommandEntry[] = [];

export function registerTerminalHistoryTracker(context: vscode.ExtensionContext): void {
  const onEnd = (
    vscode.window as unknown as {
      onDidEndTerminalShellExecution?: (
        listener: (e: {
          execution: { commandLine: { value: string }; cwd?: vscode.Uri };
          exitCode?: number;
        }) => void
      ) => vscode.Disposable;
    }
  ).onDidEndTerminalShellExecution;

  if (typeof onEnd === 'function') {
    context.subscriptions.push(
      onEnd((e) => {
        const command = e.execution?.commandLine?.value?.trim();
        if (!command) {
          return;
        }
        history.unshift({
          command,
          exitCode: e.exitCode,
          cwd: e.execution.cwd?.fsPath,
          timestamp: Date.now(),
        });
        if (history.length > MAX_TERMINAL_HISTORY) {
          history.pop();
        }
      })
    );
  }
}

export function collectTerminalHistory(): string {
  if (history.length === 0) {
    const active = vscode.window.activeTerminal;
    return active
      ? `Active terminal: "${active.name}". No shell integration command history captured yet.`
      : 'No recent terminal commands recorded.';
  }
  return history
    .slice(0, 8)
    .map((h, i) => {
      const status = h.exitCode === undefined ? 'unknown' : `exit ${h.exitCode}`;
      const cwd = h.cwd ? ` (cwd: ${h.cwd})` : '';
      return `${i + 1}. \`${h.command}\` [${status}]${cwd}`;
    })
    .join('\n');
}

export function getLastFailedTerminalCommand(): TerminalCommandEntry | undefined {
  return history.find((h) => h.exitCode !== undefined && h.exitCode !== 0) ?? history[0];
}
