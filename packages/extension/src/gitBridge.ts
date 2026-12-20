import * as cp from 'child_process';
import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig, getWorkspaceRoot } from './config';
import { showReviewFindings } from './reviewPanel';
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

export async function collectGitBlame(
  workspaceRoot: string | null,
  relPath?: string
): Promise<string> {
  if (!workspaceRoot) {
    return 'No workspace folder open.';
  }
  const file =
    relPath ||
    (vscode.window.activeTextEditor
      ? vscode.workspace.asRelativePath(vscode.window.activeTextEditor.document.uri)
      : '');
  if (!file) {
    return 'Open a file to collect git blame.';
  }
  const blame = await runGit(workspaceRoot, ['blame', '--date=short', '-L', '1,80', file]);
  return blame ? `git blame ${file}:\n${blame}` : `No blame output for ${file}.`;
}

export async function collectGitContext(workspaceRoot: string | null): Promise<string> {
  if (!workspaceRoot) {
    return 'No workspace folder open.';
  }
  const status = await runGit(workspaceRoot, ['status', '--short']);
  const staged = await runGit(workspaceRoot, ['diff', '--cached']);
  const unstaged = await runGit(workspaceRoot, ['diff']);
  const branch = await runGit(workspaceRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const log = await runGit(workspaceRoot, ['log', '--oneline', '-12']);

  const parts: string[] = [];
  if (branch) {
    parts.push(`branch: ${branch}`);
  }
  if (log) {
    parts.push(`recent commits:\n${log}`);
  }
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

export async function collectGitCommitDiff(workspaceRoot: string | null): Promise<string> {
  if (!workspaceRoot) {
    return 'No workspace folder open.';
  }
  const staged = await runGit(workspaceRoot, ['diff', '--cached']);
  const unstaged = await runGit(workspaceRoot, ['diff']);
  const combined = [staged && `staged:\n${staged}`, unstaged && `unstaged:\n${unstaged}`]
    .filter(Boolean)
    .join('\n\n');
  return clipGit(combined || 'Working tree is clean.');
}

export async function collectGitBranchDiff(workspaceRoot: string | null): Promise<string> {
  if (!workspaceRoot) {
    return 'No workspace folder open.';
  }
  const hasMain = Boolean(await runGit(workspaceRoot, ['rev-parse', '--verify', 'main']));
  const hasMaster = Boolean(await runGit(workspaceRoot, ['rev-parse', '--verify', 'master']));
  const base = hasMain ? 'main' : hasMaster ? 'master' : 'HEAD';
  const diff = await runGit(workspaceRoot, ['diff', `${base}...HEAD`]);
  const unstaged = await runGit(workspaceRoot, ['diff']);
  return clipGit([diff, unstaged].filter(Boolean).join('\n\n') || 'No branch diff.');
}

function clipGit(text: string): string {
  return text.length > MAX_GIT_DIFF_CHARS
    ? `${text.slice(0, MAX_GIT_DIFF_CHARS)}\n... [git diff truncated]`
    : text;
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

export async function reviewWorkspaceChanges(
  daemon: DaemonClient,
  kind: 'review' | 'issues' | 'security' = 'review'
): Promise<void> {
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
        instruction: reviewInstruction(kind),
        config: getLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return res.replacement.trim();
    }
  );

  const title = `T-Nexus ${kind === 'security' ? 'Security Review' : kind === 'issues' ? 'Find Issues' : 'AI Code Review'}`;
  await showReviewFindings(title, report);
}

function reviewInstruction(kind: 'review' | 'issues' | 'security'): string {
  if (kind === 'issues') {
    return 'Find likely bugs, broken edge cases, and logic errors in this git diff. Ignore style nits. Group by severity with exact `file:line` references. Return clean Markdown.';
  }
  if (kind === 'security') {
    return 'Perform a security review of this git diff. Focus on injection, authz, secrets, unsafe deserialization, path traversal, SSRF, and crypto misuse. Group by severity with exact `file:line` references. Return clean Markdown.';
  }
  return 'Perform a thorough Bugbot-style code review of this git diff. Group findings by severity ([CRITICAL], [HIGH], [MEDIUM], [LOW]) with exact `file:line` references, focusing on bugs, security vulnerabilities, race conditions, and performance issues. Conclude with a concise summary. Return clean Markdown.';
}
