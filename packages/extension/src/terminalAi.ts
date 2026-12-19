import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { addDocUrlCommand } from './docsStore';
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

async function installCliCommand(): Promise<void> {
  const appPath = '/Users/1607hi/data/mycode/VSCode-darwin-arm64/T-Nexus IDE.app';
  const script = `#!/bin/sh\nexec env -u ELECTRON_RUN_AS_NODE open -a "${appPath}" "$@"\n`;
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

  vscode.window.showInformationMessage(
    imported > 0
      ? `Imported ${imported} item(s) from ~/.cursor/ into ~/.t-nexus/.`
      : 'No ~/.cursor/mcp.json or ~/.cursor/rules/ files found to import.'
  );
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
