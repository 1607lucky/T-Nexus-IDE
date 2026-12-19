import * as cp from 'child_process';
import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig, getWorkspaceRoot } from './config';
import { DaemonClient } from './daemonClient';

const MAX_GIT_DIFF_CHARS = 12_000;
const GIT_TIMEOUT_MS = 5_000;

interface GitExtensionExports {
  getAPI(version: number): {
    repositories: Array<{ inputBox: { value: string } }>;
  };
}

function runGit(workspaceRoot: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    cp.execFile(
      'git',
      args,
      { cwd: workspaceRoot, timeout: GIT_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve('');
          return;
        }
        resolve(stdout.trim());
      }
    );
  });
}

export async function collectGitContext(workspaceRoot: string | null): Promise<string> {
  if (!workspaceRoot) {
    return 'No workspace folder open.';
  }
  const status = await runGit(workspaceRoot, ['status', '--short']);
  const staged = await runGit(workspaceRoot, ['diff', '--cached']);
  const unstaged = await runGit(workspaceRoot, ['diff']);

  const parts: string[] = [];
  if (status) {
    parts.push(`git status --short:\n${status}`);
  }
  if (staged) {
    parts.push(`git diff --cached:\n${staged}`);
  }
  if (unstaged) {
    parts.push(`git diff:\n${unstaged}`);
  }

  const combined = parts.length > 0 ? parts.join('\n\n') : 'Working tree is clean.';
  return combined.length > MAX_GIT_DIFF_CHARS
    ? `${combined.slice(0, MAX_GIT_DIFF_CHARS)}\n... [git diff truncated]`
    : combined;
}

export async function generateCommitMessage(daemon: DaemonClient): Promise<void> {
  const workspaceRoot = getWorkspaceRoot();
  if (!workspaceRoot) {
    vscode.window.showWarningMessage('Open a git workspace to generate a commit message.');
    return;
  }

  const staged = await runGit(workspaceRoot, ['diff', '--cached']);
  const diff = staged || (await runGit(workspaceRoot, ['diff']));
  if (!diff) {
    vscode.window.showInformationMessage('No git changes found to generate a commit message.');
    return;
  }

  const bounded =
    diff.length > MAX_GIT_DIFF_CHARS ? `${diff.slice(0, MAX_GIT_DIFF_CHARS)}\n...` : diff;

  const message = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Generating commit message...',
      cancellable: false,
    },
    async () => {
      const params: InlineEditParams = {
        file_path: 'COMMIT_EDITMSG',
        language_id: 'git-commit',
        prefix: '',
        selection: bounded,
        suffix: '',
        instruction:
          'Write a single concise Conventional Commit subject line (e.g. feat(scope): summary) for this git diff. Return ONLY the commit message line, no quotes or markdown.',
        config: getLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return res.replacement
        .trim()
        .split('\n')[0]
        .replace(/^["'`]+|["'`]+$/g, '');
    }
  );

  const gitExt = vscode.extensions.getExtension<GitExtensionExports>('vscode.git');
  const repo = gitExt?.exports?.getAPI(1)?.repositories?.[0];
  if (repo) {
    repo.inputBox.value = message;
  } else {
    await vscode.env.clipboard.writeText(message);
    vscode.window.showInformationMessage(`Commit message copied to clipboard: ${message}`);
  }
}

export async function reviewWorkspaceChanges(daemon: DaemonClient): Promise<void> {
  const workspaceRoot = getWorkspaceRoot();
  if (!workspaceRoot) {
    vscode.window.showWarningMessage('Open a git workspace to run AI Code Review.');
    return;
  }

  const diff = await collectGitContext(workspaceRoot);
  if (diff === 'Working tree is clean.') {
    vscode.window.showInformationMessage('Working tree is clean — nothing to review.');
    return;
  }

  const report = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Reviewing workspace changes...',
      cancellable: false,
    },
    async () => {
      const params: InlineEditParams = {
        file_path: 'CODE_REVIEW.md',
        language_id: 'markdown',
        prefix: '',
        selection: diff,
        suffix: '',
        instruction:
          'Perform a thorough Bugbot-style code review of this git diff. Group findings by severity ([CRITICAL], [HIGH], [MEDIUM], [LOW]) with exact `file:line` references, focusing on bugs, security vulnerabilities, race conditions, and performance issues. Conclude with a concise summary. Return clean Markdown.',
        config: getLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return res.replacement.trim();
    }
  );

  const doc = await vscode.workspace.openTextDocument({
    language: 'markdown',
    content: `# T-Nexus AI Code Review\n\n${report}\n`,
  });
  await vscode.window.showTextDocument(doc, { preview: true });
}
