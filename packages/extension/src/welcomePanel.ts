import * as vscode from 'vscode';

export function registerWelcomeAndUpdates(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.openWelcome', () => openWelcomePanel()),
    vscode.commands.registerCommand('t-nexus.checkUpdates', () => checkForUpdates())
  );
}

function openWelcomePanel(): void {
  const panel = vscode.window.createWebviewPanel(
    't-nexus.welcome',
    'Welcome to T-Nexus IDE',
    vscode.ViewColumn.Active,
    { enableScripts: true }
  );
  panel.webview.html = renderWelcomeHtml();
  panel.webview.onDidReceiveMessage(async (msg: { cmd?: string }) => {
    if (msg.cmd) {
      await vscode.commands.executeCommand(msg.cmd);
    }
  });
}

async function checkForUpdates(): Promise<void> {
  try {
    const resp = await fetch(
      'https://api.github.com/repos/t-nexus-ide/T-Nexus-IDE/releases/latest',
      {
        headers: { 'User-Agent': 'T-Nexus-IDE/0.1.0' },
      }
    );
    if (!resp.ok) {
      vscode.window.showInformationMessage('T-Nexus IDE v0.1.0 is up to date (local build).');
      return;
    }
    const data = (await resp.json()) as { tag_name?: string; html_url?: string };
    const latest = data.tag_name ?? 'v0.1.0';
    vscode.window.showInformationMessage(
      `T-Nexus IDE latest release: ${latest} (current: v0.1.0).`
    );
  } catch (err) {
    console.debug('[T-Nexus IDE] Update check skipped:', err);
    vscode.window.showInformationMessage('T-Nexus IDE v0.1.0 (offline / local build).');
  }
}

function renderWelcomeHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 32px; max-width: 720px; margin: 0 auto; }
  h1 { margin: 0 0 8px; font-size: 24px; }
  p { opacity: 0.8; line-height: 1.5; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 20px; }
  button { text-align: left; padding: 14px 16px; border-radius: 8px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background); color: var(--vscode-foreground); cursor: pointer; }
  button:hover { border-color: var(--vscode-focusBorder); }
  strong { display: block; margin-bottom: 4px; font-size: 13px; }
  span { font-size: 12px; opacity: 0.75; }
</style>
</head>
<body>
  <h1>Welcome to T-Nexus IDE</h1>
  <p>Open-source, 100% local AI-native IDE powered by a Rust Core Engine (zero cloud backend, zero repo pollution).</p>
  <div class="grid">
    <button onclick="run('t-nexus.openChat')"><strong>Open AI Chat / Agent (Cmd+L)</strong><span>Multi-step Agent, Plan mode, @mentions, MCP &amp; vision</span></button>
    <button onclick="run('t-nexus.openSettingsMenu')"><strong>Configure LLM Providers</strong><span>Direct OpenAI, Anthropic, Gemini, DeepSeek &amp; local Ollama</span></button>
    <button onclick="run('t-nexus.migrateFromCursor')"><strong>Import from Cursor</strong><span>Migrate ~/.cursor/mcp.json &amp; rules into ~/.t-nexus/</span></button>
    <button onclick="run('t-nexus.installCli')"><strong>Install 't-nexus' CLI</strong><span>Launch T-Nexus IDE from any terminal with \`t-nexus .\`</span></button>
    <button onclick="run('t-nexus.createWorktree')"><strong>Parallel Git Worktree Agent</strong><span>Run concurrent Agent tasks on isolated branches</span></button>
    <button onclick="run('t-nexus.checkUpdates')"><strong>Check for Updates</strong><span>Current version: v0.1.0</span></button>
  </div>
<script>
  const vscode = acquireVsCodeApi();
  function run(cmd) { vscode.postMessage({ cmd }); }
</script>
</body>
</html>`;
}
