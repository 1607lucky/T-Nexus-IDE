import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { getWorkspaceRoot } from './config';
import { openCanvasPanel } from './canvasPanel';
import { ChatViewProvider } from './chatViewProvider';
import { SessionStore } from './sessionStore';

const BUSY_KEY = 'tnexus.backgroundRun.v1';

export function persistGoal(text: string): void {
  const root = getWorkspaceRoot();
  if (!root) {
    return;
  }
  const file = path.join(root, '.t-nexus', 'goal.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `# Goal\n\n${text.trim()}\n`, 'utf8');
}

export function readActiveGoal(): string {
  const root = getWorkspaceRoot();
  if (!root) {
    return '';
  }
  const file = path.join(root, '.t-nexus', 'goal.md');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
}

export function registerLocalProduct(
  context: vscode.ExtensionContext,
  chat: ChatViewProvider,
  sessions: SessionStore
): void {
  startAutomations(context, chat);
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.openProjects', () =>
      openProjectsPanel(sessions, chat)
    ),
    vscode.commands.registerCommand('t-nexus.openCanvas', () => openCanvasPanel()),
    vscode.commands.registerCommand('t-nexus.openFolderProject', async () => {
      await vscode.commands.executeCommand('vscode.openFolder');
    }),
    vscode.commands.registerCommand('t-nexus.setGoal', async () => {
      const text = await vscode.window.showInputBox({ prompt: 'Long-running goal' });
      if (text?.trim()) {
        persistGoal(text);
        vscode.window.showInformationMessage('Goal saved to .t-nexus/goal.md');
      }
    }),
    vscode.commands.registerCommand('t-nexus.editAutomations', () => editAutomations())
  );
}

export function rememberBackgroundRun(
  context: vscode.ExtensionContext,
  prompt: string,
  busy: boolean
): void {
  void context.workspaceState.update(BUSY_KEY, busy ? { prompt, at: Date.now() } : undefined);
}

export function resumeBackgroundRun(
  context: vscode.ExtensionContext,
  chat: ChatViewProvider
): void {
  const saved = context.workspaceState.get<{ prompt?: string }>(BUSY_KEY);
  if (!saved?.prompt) {
    return;
  }
  void vscode.window
    .showInformationMessage(
      'A previous Agent turn was interrupted. Resume it?',
      'Resume',
      'Dismiss'
    )
    .then(async (pick) => {
      if (pick === 'Resume') {
        await chat.focusChatView();
        chat.postUi('ui/resumePrompt', { text: saved.prompt });
      }
      void context.workspaceState.update(BUSY_KEY, undefined);
    });
}

function startAutomations(context: vscode.ExtensionContext, chat: ChatViewProvider): void {
  const timer = setInterval(() => {
    const root = getWorkspaceRoot();
    if (!root) {
      return;
    }
    const file = path.join(root, '.t-nexus', 'automations.json');
    if (!fs.existsSync(file)) {
      return;
    }
    try {
      const items = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{
        prompt?: string;
        everyMinutes?: number;
        lastRun?: number;
      }>;
      const now = Date.now();
      let dirty = false;
      for (const item of items) {
        const every = Math.max(1, item.everyMinutes ?? 60) * 60_000;
        if (!item.prompt || now - (item.lastRun ?? 0) < every) {
          continue;
        }
        item.lastRun = now;
        dirty = true;
        void chat.focusChatView();
        chat.postUi('ui/resumePrompt', { text: item.prompt });
      }
      if (dirty) {
        fs.writeFileSync(file, `${JSON.stringify(items, null, 2)}\n`, 'utf8');
      }
    } catch (err) {
      console.debug('[T-Nexus IDE] Automations skipped:', err);
    }
  }, 60_000);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
}

async function openProjectsPanel(sessions: SessionStore, chat: ChatViewProvider): Promise<void> {
  const panel = vscode.window.createWebviewPanel(
    't-nexus.projects',
    'T-Nexus Projects',
    vscode.ViewColumn.Active,
    { enableScripts: true }
  );
  const folders = vscode.workspace.workspaceFolders ?? [];
  const recents = sessions.listSummaries().slice(0, 12);
  panel.webview.html = `<html><body style="font-family:var(--vscode-font-family);padding:16px;color:var(--vscode-foreground);background:var(--vscode-editor-background)">
    <h2>Projects</h2>
    <p><button id="openFolder">Open Folder</button></p>
    <h3>Workspace folders</h3>
    <ul>${folders.map((f) => `<li>${escapeHtml(f.name)} · ${escapeHtml(f.uri.fsPath)}</li>`).join('') || '<li>None</li>'}</ul>
    <h3>Recent chats</h3>
    <ul>${recents.map((s) => `<li><button data-id="${escapeHtml(s.id)}">${escapeHtml(s.title)}</button></li>`).join('') || '<li>None</li>'}</ul>
    <script>
      const vscode = acquireVsCodeApi();
      document.getElementById('openFolder').onclick = () => vscode.postMessage({ type: 'openFolder' });
      document.querySelectorAll('button[data-id]').forEach((btn) => {
        btn.onclick = () => vscode.postMessage({ type: 'open', id: btn.getAttribute('data-id') });
      });
    </script>
  </body></html>`;
  panel.webview.onDidReceiveMessage(async (msg: { type?: string; id?: string }) => {
    if (msg.type === 'openFolder') {
      await vscode.commands.executeCommand('vscode.openFolder');
      return;
    }
    if (msg.type === 'open' && msg.id) {
      const session = sessions.get(msg.id);
      if (!session) {
        return;
      }
      await chat.focusChatView();
      chat.postUi('sessions/loaded', { session });
    }
  });
}

async function editAutomations(): Promise<void> {
  const root = getWorkspaceRoot();
  if (!root) {
    return;
  }
  const file = path.join(root, '.t-nexus', 'automations.json');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      '[\n  { "prompt": "Summarize workspace status", "everyMinutes": 60 }\n]\n',
      'utf8'
    );
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  await vscode.window.showTextDocument(doc);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
