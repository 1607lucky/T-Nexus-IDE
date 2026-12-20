import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

export async function captureWithoutShellIntegration(
  terminal: vscode.Terminal,
  command: string,
  timeoutSecs: number,
  onDelta?: (chunk: string) => void
): Promise<{ exitCode: number; text: string }> {
  const log = path.join(os.tmpdir(), `tnexus-cmd-${Date.now()}.log`);
  const wrapped = wrapCommand(command, log);
  terminal.sendText(wrapped, true);
  const deadline = Date.now() + Math.max(1, timeoutSecs) * 1000;
  let seen = '';
  while (Date.now() < deadline) {
    const text = readLog(log);
    if (text.length > seen.length) {
      onDelta?.(text.slice(seen.length));
      seen = text;
    }
    const exit = parseExit(seen);
    if (exit !== undefined) {
      cleanup(log);
      return { exitCode: exit, text: stripExit(seen).slice(0, 16_000) };
    }
    await sleep(200);
  }
  cleanup(log);
  return { exitCode: -1, text: (stripExit(seen) || 'Command timed out.').slice(0, 16_000) };
}

function wrapCommand(command: string, log: string): string {
  const quoted = JSON.stringify(log);
  if (process.platform === 'win32') {
    return `cmd /c "(${command}) > ${quoted} 2>&1 & echo __TNEXUS_EXIT:%ERRORLEVEL% >> ${quoted}"`;
  }
  return `{ ${command}; echo __TNEXUS_EXIT:$?; } > ${quoted} 2>&1`;
}

function readLog(file: string): string {
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  } catch (err) {
    console.debug('[T-Nexus IDE] Command log read skipped:', err);
    return '';
  }
}

function parseExit(text: string): number | undefined {
  const match = /__TNEXUS_EXIT:(-?\d+)/.exec(text);
  return match ? Number(match[1]) : undefined;
}

function stripExit(text: string): string {
  return text.replace(/\n?__TNEXUS_EXIT:-?\d+\s*$/, '');
}

function cleanup(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    console.debug('[T-Nexus IDE] Command log cleanup skipped:', err);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
