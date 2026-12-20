import * as vscode from 'vscode';
import { DaemonClient } from './daemonClient';
import { captureWithoutShellIntegration } from './hostTerminalCapture';

interface CommandExecuteEvent {
  command_id: string;
  command: string;
  cwd: string;
  timeout_secs: number;
}

export async function runHostCommand(
  daemon: DaemonClient,
  event: CommandExecuteEvent,
  onDelta?: (chunk: string) => void
): Promise<void> {
  const terminal = vscode.window.createTerminal({
    name: 'T-Nexus Agent',
    cwd: event.cwd,
  });
  terminal.show(true);
  const started = Date.now();
  while (!terminal.shellIntegration && Date.now() - started < 2500) {
    await sleep(100);
  }
  try {
    if (terminal.shellIntegration) {
      const output = await readShellExecution(terminal, event.command, event.timeout_secs, onDelta);
      await daemon.request('agent/commandResult', {
        command_id: event.command_id,
        exit_code: output.exitCode,
        output: output.text.slice(0, 16_000),
      });
      return;
    }
    const captured = await captureWithoutShellIntegration(
      terminal,
      event.command,
      event.timeout_secs,
      onDelta
    );
    await daemon.request('agent/commandResult', {
      command_id: event.command_id,
      exit_code: captured.exitCode,
      output: captured.text,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await daemon.request('agent/commandResult', {
      command_id: event.command_id,
      exit_code: -1,
      output: `Integrated terminal failed: ${message}`,
    });
  }
}

async function readShellExecution(
  terminal: vscode.Terminal,
  command: string,
  timeoutSecs: number,
  onDelta?: (chunk: string) => void
): Promise<{ exitCode: number; text: string }> {
  const execution = terminal.shellIntegration!.executeCommand(command);
  const chunks: string[] = [];
  const reader = (async () => {
    for await (const data of execution.read()) {
      chunks.push(data);
      onDelta?.(data);
      if (chunks.join('').length > 16_000) {
        break;
      }
    }
  })();
  const ended = waitForEnd(execution, timeoutSecs);
  const [exitCode] = await Promise.all([ended, reader]);
  return { exitCode, text: chunks.join('') };
}

function waitForEnd(
  execution: vscode.TerminalShellExecution,
  timeoutSecs: number
): Promise<number> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(-1), Math.max(1, timeoutSecs) * 1000);
    const sub = vscode.window.onDidEndTerminalShellExecution((e) => {
      if (e.execution === execution) {
        clearTimeout(timer);
        sub.dispose();
        resolve(e.exitCode ?? 0);
      }
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
