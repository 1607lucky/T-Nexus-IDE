import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { getWorkspaceRoot } from './config';

function execGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.execFile('git', args, { cwd, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr.trim() || err.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function createWorktreeForAgent(): Promise<void> {
  const root = getWorkspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage('Open a Git repository first.');
    return;
  }
  const taskName = await vscode.window.showInputBox({
    title: 'T-Nexus IDE: New Git Worktree for Parallel Agent',
    prompt:
      'Enter a short branch/task name (isolated worktree created under ~/.t-nexus/worktrees/)',
    placeHolder: 'e.g. refactor-auth',
  });
  if (!taskName?.trim()) {
    return;
  }
  const slug = taskName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-');
  const repoName = path.basename(root);
  const branch = `tnexus/${slug}`;
  const worktreeDir = path.join(os.homedir(), '.t-nexus', 'worktrees', `${repoName}-${slug}`);
  fs.mkdirSync(path.dirname(worktreeDir), { recursive: true });

  await execGit(root, ['worktree', 'add', '-b', branch, worktreeDir]);
  vscode.window.showInformationMessage(
    `Created isolated worktree on branch ${branch}. Opening in a new window...`
  );
  await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(worktreeDir), {
    forceNewWindow: true,
  });
}

async function mergeAndCleanWorktree(): Promise<void> {
  const root = getWorkspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage('Open a Git repository first.');
    return;
  }
  const raw = await execGit(root, ['worktree', 'list', '--porcelain']);
  const entries = parseWorktreeEntries(raw).filter((e) => e.path !== root && e.branch);
  if (entries.length === 0) {
    vscode.window.showInformationMessage('No secondary Git worktrees found.');
    return;
  }

  const picked = await vscode.window.showQuickPick(
    entries.map((e) => ({
      label: e.branch,
      description: e.path,
      entry: e,
    })),
    { placeHolder: 'Select a worktree branch to merge into current branch and remove' }
  );
  if (!picked) {
    return;
  }

  await execGit(root, ['merge', '--no-ff', picked.entry.branch]);
  await execGit(root, ['worktree', 'remove', '--force', picked.entry.path]);
  vscode.window.showInformationMessage(
    `Merged ${picked.entry.branch} and cleaned up worktree ${picked.entry.path}.`
  );
}

function parseWorktreeEntries(porcelain: string): Array<{ path: string; branch: string }> {
  const out: Array<{ path: string; branch: string }> = [];
  let curPath = '';
  let curBranch = '';
  for (const line of porcelain.split('\n')) {
    if (line.startsWith('worktree ')) {
      curPath = line.slice('worktree '.length).trim();
      curBranch = '';
    } else if (line.startsWith('branch refs/heads/')) {
      curBranch = line.slice('branch refs/heads/'.length).trim();
    } else if (!line.trim() && curPath) {
      out.push({ path: curPath, branch: curBranch });
      curPath = '';
      curBranch = '';
    }
  }
  if (curPath) {
    out.push({ path: curPath, branch: curBranch });
  }
  return out;
}

export function registerWorktreeCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.createWorktree', async () => {
      try {
        await createWorktreeForAgent();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Create worktree failed: ${message}`);
      }
    }),
    vscode.commands.registerCommand('t-nexus.mergeWorktree', async () => {
      try {
        await mergeAndCleanWorktree();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Merge worktree failed: ${message}`);
      }
    })
  );
}
