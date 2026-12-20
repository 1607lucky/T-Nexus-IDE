import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { addDocUrlCommand } from './docsStore';
import { DaemonClient } from './daemonClient';
import { promptTerminalInstruction } from './terminalPrompt';

async function runTerminalAiCommand(daemon: DaemonClient): Promise<void> {
  const instruction = await promptTerminalInstruction();
  if (!instruction?.trim()) {
    return;
  }

  const command = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Generating shell command...',
      cancellable: true,
    },
    async (_progress, token) => {
      const requestId = `term-${Date.now()}`;
      token.onCancellationRequested(() => {
        void daemon.request('request/cancel', { request_id: requestId });
      });
      const params: InlineEditParams = {
        file_path: 'terminal.sh',
        language_id: 'shellscript',
        prefix: `OS: ${process.platform}, Shell: ${process.env.SHELL ?? 'sh'}`,
        selection: '',
        suffix: '',
        instruction: `Generate a single safe shell command for: ${instruction.trim()}. Return ONLY the command line, with no markdown fences, explanations, or quotes.`,
        config: getLlmConfig(),
        request_id: requestId,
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

function resolveAppPath(): string {
  if (process.env.TNEXUS_APP_PATH) {
    return process.env.TNEXUS_APP_PATH;
  }
  if (process.platform === 'darwin') {
    return '/Applications/T-Nexus IDE.app';
  }
  return 'T-Nexus IDE';
}

function cleanShellOutput(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(trimmed);
  const body = fenced ? fenced[1].trim() : trimmed;
  return body.split('\n')[0].replace(/^`|`$/g, '').trim();
}

async function installCliCommand(): Promise<void> {
  const appPath = resolveAppPath();
  const scriptSrc = path.join(__dirname, '..', 'headless-agent.mjs');
  const scriptDst = path.join(os.homedir(), '.t-nexus', 'headless-agent.mjs');
  fs.mkdirSync(path.dirname(scriptDst), { recursive: true });
  if (fs.existsSync(scriptSrc)) {
    fs.copyFileSync(scriptSrc, scriptDst);
  }
  const daemonGuess = path.join(
    __dirname,
    '..',
    'bin',
    process.platform === 'win32' ? 'tnexus-daemon.exe' : 'tnexus-daemon'
  );
  if (fs.existsSync(daemonGuess)) {
    fs.writeFileSync(path.join(os.homedir(), '.t-nexus', 'daemon-path'), daemonGuess);
  }
  const script = `#!/bin/sh
# Launch T-Nexus IDE. Headless agent: t-nexus agent "prompt" | tui | acp
if [ "$1" = "agent" ] || [ "$1" = "tui" ] || [ "$1" = "acp" ]; then
  if [ "$1" = "tui" ] || [ "$1" = "acp" ]; then
    set -- agent "$1"
  fi
  shift
  SCRIPT="$HOME/.t-nexus/headless-agent.mjs"
  if [ -f "$SCRIPT" ]; then
    exec node "$SCRIPT" "$@"
  fi
  echo "Headless agent script missing. Reinstall the CLI from T-Nexus IDE."
  exit 1
fi
exec env -u ELECTRON_RUN_AS_NODE open -a "${appPath}" "$@"
`;
  const candidates = ['/usr/local/bin/t-nexus', path.join(os.homedir(), '.local/bin/t-nexus')];

  for (const target of candidates) {
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, script, { mode: 0o755 });
      vscode.window.showInformationMessage(
        `Installed 't-nexus' CLI launcher at ${target}. Run \`t-nexus .\` from any terminal.`
      );
      return;
    } catch (err) {
      console.debug('[T-Nexus IDE] CLI install attempt skipped:', target, err);
    }
  }
  vscode.window.showErrorMessage(
    'Could not write t-nexus launcher to /usr/local/bin or ~/.local/bin.'
  );
}

async function migrateFromCursorCommand(): Promise<void> {
  const home = os.homedir();
  const cursorDir = path.join(home, '.cursor');
  const nexusDir = path.join(home, '.t-nexus');
  let imported = 0;

  const cursorMcp = path.join(cursorDir, 'mcp.json');
  if (fs.existsSync(cursorMcp)) {
    const targetMcp = path.join(nexusDir, 'mcp.json');
    fs.mkdirSync(nexusDir, { recursive: true });
    const src = JSON.parse(fs.readFileSync(cursorMcp, 'utf8')) as {
      mcpServers?: Record<string, unknown>;
    };
    const existing = fs.existsSync(targetMcp)
      ? (JSON.parse(fs.readFileSync(targetMcp, 'utf8')) as {
          mcpServers?: Record<string, unknown>;
        })
      : { mcpServers: {} };
    const merged = { mcpServers: { ...(existing.mcpServers ?? {}), ...(src.mcpServers ?? {}) } };
    fs.writeFileSync(targetMcp, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
    imported++;
  }

  const cursorRulesDir = path.join(cursorDir, 'rules');
  if (fs.existsSync(cursorRulesDir)) {
    const targetRulesDir = path.join(nexusDir, 'rules');
    fs.mkdirSync(targetRulesDir, { recursive: true });
    for (const file of fs.readdirSync(cursorRulesDir)) {
      if (file.endsWith('.md') || file.endsWith('.mdc')) {
        const destName = file.endsWith('.mdc') ? `${file.slice(0, -4)}.md` : file;
        fs.copyFileSync(path.join(cursorRulesDir, file), path.join(targetRulesDir, destName));
        imported++;
      }
    }
  }

  imported += copyDirIfExists(path.join(cursorDir, 'skills'), path.join(nexusDir, 'skills'));
  imported += copyDirIfExists(path.join(cursorDir, 'commands'), path.join(nexusDir, 'commands'));

  vscode.window.showInformationMessage(
    imported > 0
      ? `Imported ${imported} item(s) from ~/.cursor/ into ~/.t-nexus/.`
      : 'No ~/.cursor/mcp.json or ~/.cursor/rules/ files found to import.'
  );
}

function copyDirIfExists(src: string, dest: string): number {
  if (!fs.existsSync(src)) {
    return 0;
  }
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const file of fs.readdirSync(src)) {
    const from = path.join(src, file);
    const to = path.join(dest, file);
    if (fs.statSync(from).isDirectory()) {
      count += copyDirIfExists(from, to);
    } else {
      fs.copyFileSync(from, to);
      count++;
    }
  }
  return count;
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
    }),
    vscode.commands.registerCommand('t-nexus.installCli', async () => {
      await installCliCommand();
    }),
    vscode.commands.registerCommand('t-nexus.addDocUrl', async () => {
      try {
        await addDocUrlCommand();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Failed to index doc URL: ${message}`);
      }
    }),
    vscode.commands.registerCommand('t-nexus.migrateFromCursor', async () => {
      try {
        await migrateFromCursorCommand();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Cursor config import failed: ${message}`);
      }
    })
  );
}
