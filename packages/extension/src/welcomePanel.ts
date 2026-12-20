import * as os from 'os';
import * as vscode from 'vscode';
import { persistApiKey } from './config';

export function registerWelcomeAndUpdates(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.openWelcome', () => openWelcomePanel()),
    vscode.commands.registerCommand('t-nexus.checkUpdates', () => checkForUpdates())
  );
  void checkForUpdates(true);
}

function openWelcomePanel(): void {
  const panel = vscode.window.createWebviewPanel(
    't-nexus.welcome',
    'Welcome to T-Nexus IDE',
    vscode.ViewColumn.Active,
    { enableScripts: true }
  );
  panel.webview.html = renderWelcomeHtml();
  panel.webview.onDidReceiveMessage(
    async (msg: { cmd?: string; baseUrl?: string; apiKey?: string; model?: string }) => {
      if (msg.cmd === 'saveSetup') {
        const cfg = vscode.workspace.getConfiguration('tnexus');
        await cfg.update('llm.baseUrl', msg.baseUrl ?? '', vscode.ConfigurationTarget.Global);
        await persistApiKey(msg.apiKey ?? '');
        await cfg.update('llm.model', msg.model || 'mock', vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage('T-Nexus model setup saved.');
        return;
      }
      if (msg.cmd) {
        await vscode.commands.executeCommand(msg.cmd);
      }
    }
  );
}

async function checkForUpdates(silent = false): Promise<void> {
  try {
    const resp = await fetch(
      'https://api.github.com/repos/t-nexus-ide/T-Nexus-IDE/releases/latest',
      {
        headers: { 'User-Agent': 'T-Nexus-IDE/0.1.0' },
      }
    );
    if (!resp.ok) {
      if (!silent) {
        vscode.window.showInformationMessage('T-Nexus IDE v0.1.0 is up to date (local build).');
      }
      return;
    }
    const data = (await resp.json()) as {
      tag_name?: string;
      html_url?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    const latest = data.tag_name ?? 'v0.1.0';
    const asset = data.assets?.find((a) => a.browser_download_url);
    if (silent && latest === 'v0.1.0') {
      return;
    }
    if (silent && asset?.browser_download_url) {
      await downloadUpdateAsset(asset.browser_download_url, asset.name || 'tnexus-update');
      return;
    }
    const pick = await vscode.window.showInformationMessage(
      `T-Nexus IDE latest release: ${latest} (current: v0.1.0).`,
      'Open release',
      asset ? 'Download asset' : 'OK'
    );
    if (pick === 'Open release' && data.html_url) {
      await vscode.env.openExternal(vscode.Uri.parse(data.html_url));
    }
    if (pick === 'Download asset' && asset?.browser_download_url) {
      await downloadUpdateAsset(asset.browser_download_url, asset.name || 'tnexus-update');
    }
  } catch (err) {
    console.debug('[T-Nexus IDE] Update check skipped:', err);
    if (!silent) {
      vscode.window.showInformationMessage('T-Nexus IDE v0.1.0 (offline / local build).');
    }
  }
}

async function downloadUpdateAsset(url: string, name: string): Promise<void> {
  const dest = vscode.Uri.joinPath(vscode.Uri.file(os.tmpdir()), name);
  const resp = await fetch(url, { headers: { 'User-Agent': 'T-Nexus-IDE/0.1.0' } });
  if (!resp.ok) {
    vscode.window.showErrorMessage(`Update download failed: ${resp.status}`);
    return;
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  await vscode.workspace.fs.writeFile(dest, buf);
  const open = await vscode.window.showInformationMessage(
    `Downloaded update to ${dest.fsPath}. Restart after replacing the app if this is a full build.`,
    'Reveal'
  );
  if (open === 'Reveal') {
    await vscode.commands.executeCommand('revealFileInOS', dest);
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
  .setup { margin: 20px 0; padding: 16px; border: 1px solid var(--vscode-panel-border); border-radius: 8px; display: grid; gap: 8px; }
  input { padding: 8px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-panel-border); }
</style>
</head>
<body>
  <h1>Welcome to T-Nexus IDE</h1>
  <p>Local AI-native IDE. Configure a model, then open Chat.</p>
  <div class="setup">
    <strong>Model setup</strong>
    <input id="baseUrl" placeholder="Base URL, e.g. https://api.openai.com/v1" />
    <input id="apiKey" type="password" placeholder="API Key" />
    <input id="model" placeholder="Model id, e.g. gpt-4o" />
    <button onclick="save()"><strong>Save and continue</strong><span>Writes provider settings locally</span></button>
  </div>
  <div class="grid">
    <button onclick="run('t-nexus.openChat')"><strong>Open AI Chat / Agent (Cmd+L)</strong><span>Multi-step Agent, Plan mode, @mentions, MCP &amp; vision</span></button>
    <button onclick="run('t-nexus.openSettingsMenu')"><strong>Configure LLM Providers</strong><span>Direct OpenAI, Anthropic, Gemini, DeepSeek &amp; local Ollama</span></button>
    <button onclick="run('t-nexus.migrateFromCursor')"><strong>Import from Cursor</strong><span>Migrate ~/.cursor/mcp.json &amp; rules into ~/.t-nexus/</span></button>
    <button onclick="run('t-nexus.installCli')"><strong>Install 't-nexus' CLI</strong><span>Launch T-Nexus IDE from any terminal with \`t-nexus .\`</span></button>
    <button onclick="run('t-nexus.openProjects')"><strong>Local Projects</strong><span>Workspace folders and recent chats</span></button>
    <button onclick="run('t-nexus.checkUpdates')"><strong>Check for Updates</strong><span>Current version: v0.1.0</span></button>
  </div>
<script>
  const vscode = acquireVsCodeApi();
  function run(cmd) { vscode.postMessage({ cmd }); }
  function save() {
    vscode.postMessage({
      cmd: 'saveSetup',
      baseUrl: document.getElementById('baseUrl').value,
      apiKey: document.getElementById('apiKey').value,
      model: document.getElementById('model').value
    });
  }
</script>
</body>
</html>`;
}
