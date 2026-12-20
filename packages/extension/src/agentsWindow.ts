import * as cp from 'child_process';
import * as vscode from 'vscode';
import { getWorkspaceRoot } from './config';
import { reviewWorkspaceChanges } from './gitBridge';
import { ChatViewProvider } from './chatViewProvider';
import { DaemonClient } from './daemonClient';
import { SessionStore } from './sessionStore';
import { readUsageSummary } from './usageLog';

export function registerAgentsAndReviews(
  context: vscode.ExtensionContext,
  daemon: DaemonClient,
  chat: ChatViewProvider,
  sessions: SessionStore
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.openAgentsWindow', () =>
      openAgentsPanel(sessions, chat)
    ),
    vscode.commands.registerCommand('t-nexus.findIssues', async () => {
      try {
        await reviewWorkspaceChanges(daemon, 'issues');
      } catch (err) {
        vscode.window.showErrorMessage(String(err));
      }
    }),
    vscode.commands.registerCommand('t-nexus.securityReview', async () => {
      try {
        await reviewWorkspaceChanges(daemon, 'security');
      } catch (err) {
        vscode.window.showErrorMessage(String(err));
      }
    }),
    vscode.commands.registerCommand('t-nexus.bestOfN', async () => {
      const n = await vscode.window.showQuickPick(['2', '3'], { placeHolder: 'Best of N runs' });
      const text = await vscode.window.showInputBox({ prompt: 'Prompt to run in parallel tabs' });
      if (!text?.trim()) {
        return;
      }
      await chat.focusChatView();
      chat.postUi('ui/bestOfN', { n: Number(n ?? '2'), text: text.trim() });
    }),
    vscode.commands.registerCommand('t-nexus.showUsage', async () => {
      vscode.window.showInformationMessage(readUsageSummary());
    }),
    vscode.commands.registerCommand('t-nexus.createPr', async () => {
      const root = getWorkspaceRoot();
      if (!root) {
        return;
      }
      const title = await vscode.window.showInputBox({ prompt: 'PR title' });
      if (!title) {
        return;
      }
      const term = vscode.window.createTerminal('T-Nexus PR');
      term.show();
      term.sendText(`gh pr create --title ${JSON.stringify(title)} --fill`, true);
    })
  );
}

async function openAgentsPanel(sessions: SessionStore, chat: ChatViewProvider): Promise<void> {
  const panel = vscode.window.createWebviewPanel(
    't-nexus.agents',
    'T-Nexus Agents',
    vscode.ViewColumn.Beside,
    { enableScripts: true }
  );
  const render = async () => {
    panel.webview.html = await agentsHtml(sessions);
  };
  panel.webview.onDidReceiveMessage(async (msg: { type?: string; tabId?: string }) => {
    if (msg.type === 'openChat') {
      await chat.focusChatView();
      if (msg.tabId) {
        setTimeout(() => chat.postUi('ui/selectTab', { tabId: msg.tabId }), 150);
      }
    } else if (msg.type === 'newChat') {
      await chat.focusChatView();
      chat.postUi('ui/newChat');
    } else if (msg.type === 'newWorktree') {
      await vscode.commands.executeCommand('t-nexus.createWorktree');
      await render();
    } else if (msg.type === 'refresh') {
      await render();
    }
  });
  await render();
}

async function agentsHtml(sessions: SessionStore): Promise<string> {
  const tabs = sessions.loadTabs();
  const tabRows = Array.isArray(tabs.tabs)
    ? (tabs.tabs as Array<{ title?: string; busy?: boolean; id?: string }>)
        .map(
          (t) =>
            `<li><button data-tab="${escapeHtml(t.id || '')}">${escapeHtml(t.title || t.id || 'Chat')}</button>${t.busy ? ' · running' : ''}</li>`
        )
        .join('')
    : '<li>No open chat tabs</li>';
  const worktrees = await listWorktrees();
  return `<html><body style="font-family:var(--vscode-font-family);padding:16px;color:var(--vscode-foreground);background:var(--vscode-editor-background)">
    <h2>Agents</h2>
    <p>Local parallel agents in this window. Cloud VMs are not hosted by this build.</p>
    <p>
      <button id="openChat">Open Chat</button>
      <button id="newChat">New Agent Chat</button>
      <button id="newWorktree">New Worktree</button>
      <button id="refresh">Refresh</button>
    </p>
    <h3>Chat tabs</h3>
    <ul>${tabRows}</ul>
    <h3>Git worktrees</h3>
    <ul>${worktrees.map((w) => `<li>${escapeHtml(w)}</li>`).join('') || '<li>None</li>'}</ul>
    <script>
      const vscode = acquireVsCodeApi();
      document.getElementById('openChat').onclick = () => vscode.postMessage({ type: 'openChat' });
      document.getElementById('newChat').onclick = () => vscode.postMessage({ type: 'newChat' });
      document.getElementById('newWorktree').onclick = () => vscode.postMessage({ type: 'newWorktree' });
      document.getElementById('refresh').onclick = () => vscode.postMessage({ type: 'refresh' });
      document.querySelectorAll('button[data-tab]').forEach((btn) => {
        btn.onclick = () => vscode.postMessage({ type: 'openChat', tabId: btn.getAttribute('data-tab') });
      });
    </script>
  </body></html>`;
}

function listWorktrees(): Promise<string[]> {
  const root = getWorkspaceRoot();
  if (!root) {
    return Promise.resolve([]);
  }
  return new Promise((resolve) => {
    cp.execFile('git', ['worktree', 'list'], { cwd: root }, (err, stdout) => {
      if (err) {
        resolve([]);
        return;
      }
      resolve(
        stdout
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 30)
      );
    });
  });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
