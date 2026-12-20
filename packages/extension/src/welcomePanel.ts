import * as os from 'os';
import * as vscode from 'vscode';
import { persistApiKey } from './config';

const UPDATE_REPO = '1607lucky/T-Nexus-IDE';

export function registerWelcomeAndUpdates(context: vscode.ExtensionContext): void {
  const pkg = context.extension.packageJSON as { version?: string } | undefined;
  const currentVersion = pkg?.version || '0.1.0';
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.openWelcome', () => openWelcomePanel(currentVersion)),
    vscode.commands.registerCommand('t-nexus.checkUpdates', () => checkForUpdates(currentVersion))
  );
  void checkForUpdates(currentVersion, true);
}

function openWelcomePanel(currentVersion: string): void {
  const panel = vscode.window.createWebviewPanel(
    't-nexus.welcome',
    'Welcome to T-Nexus IDE',
    vscode.ViewColumn.Active,
    { enableScripts: true }
  );
  panel.webview.html = renderWelcomeHtml(currentVersion);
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

interface ReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface ReleaseInfo {
  tag_name?: string;
  html_url?: string;
  body?: string;
  assets?: ReleaseAsset[];
}

async function checkForUpdates(currentVersion: string, silent = false): Promise<void> {
  try {
    const data = await fetchLatestRelease(currentVersion);
    if (!data) {
      if (!silent) {
        vscode.window.showInformationMessage(
          `T-Nexus IDE v${currentVersion} (offline / local build).`
        );
      }
      return;
    }
    const latest = data.tag_name || `v${currentVersion}`;
    const hasUpdate = isNewerVersion(latest, currentVersion);
    if (!hasUpdate) {
      if (!silent) {
        vscode.window.showInformationMessage(
          `T-Nexus IDE v${currentVersion} is up to date (latest: ${latest}).`
        );
      }
      return;
    }
    const asset = pickReleaseAsset(data.assets || []);
    if (silent && asset?.browser_download_url) {
      await downloadUpdateAsset(
        asset.browser_download_url,
        asset.name || 'tnexus-update',
        currentVersion
      );
      return;
    }
    const pick = await vscode.window.showInformationMessage(
      `T-Nexus IDE latest release: ${latest} (current: v${currentVersion}).`,
      'Open release',
      asset ? 'Download asset' : 'OK'
    );
    if (pick === 'Open release' && data.html_url) {
      await vscode.env.openExternal(vscode.Uri.parse(data.html_url));
    }
    if (pick === 'Download asset' && asset?.browser_download_url) {
      await downloadUpdateAsset(
        asset.browser_download_url,
        asset.name || 'tnexus-update',
        currentVersion
      );
    }
  } catch (err) {
    console.debug('[T-Nexus IDE] Update check skipped:', err);
    if (!silent) {
      vscode.window.showInformationMessage(
        `T-Nexus IDE v${currentVersion} (offline / local build).`
      );
    }
  }
}

async function fetchLatestRelease(currentVersion: string): Promise<ReleaseInfo | null> {
  const ua = `T-Nexus-IDE/${currentVersion}`;
  const headers = { 'User-Agent': ua, Accept: 'application/vnd.github+json' };
  const api = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
  const resp = await fetch(api, { headers });
  if (resp.ok) {
    return (await resp.json()) as ReleaseInfo;
  }
  const page = await fetch(`https://github.com/${UPDATE_REPO}/releases/latest`, {
    headers: { 'User-Agent': ua },
  });
  if (!page.ok) {
    return null;
  }
  const finalUrl = page.url || '';
  const marker = '/releases/tag/';
  const idx = finalUrl.indexOf(marker);
  if (idx < 0) {
    return null;
  }
  const tag = finalUrl.slice(idx + marker.length).replace(/\/+$/, '');
  return { tag_name: tag, html_url: finalUrl, assets: [] };
}

async function downloadUpdateAsset(
  url: string,
  name: string,
  currentVersion: string
): Promise<void> {
  const dest = vscode.Uri.joinPath(vscode.Uri.file(os.tmpdir()), name);
  const resp = await fetch(url, { headers: { 'User-Agent': `T-Nexus-IDE/${currentVersion}` } });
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

function pickReleaseAsset(assets: ReleaseAsset[]): ReleaseAsset | undefined {
  const platform = detectPlatform();
  const usable = assets.filter(
    (a) => a.name && a.browser_download_url && !a.name.endsWith('.sha256')
  );
  const preferred = platform.startsWith('darwin')
    ? [`T-Nexus-IDE-${platform}.dmg`, `t-nexus-ide-${platform}.tar.gz`]
    : [`t-nexus-ide-${platform}.tar.gz`, `t-nexus-ide-${platform}.zip`];
  for (const name of preferred) {
    const hit = usable.find((a) => a.name === name);
    if (hit) {
      return hit;
    }
  }
  return usable.find((a) => a.name?.includes(platform));
}

function detectPlatform(): string {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'darwin') {
    return `darwin-${arch}`;
  }
  if (process.platform === 'win32') {
    return `win32-${arch}`;
  }
  return `linux-${arch}`;
}

function isNewerVersion(latest: string, current: string): boolean {
  const next = parseVersion(latest);
  const cur = parseVersion(current);
  if (!next || !cur) {
    return false;
  }
  for (let i = 0; i < 3; i += 1) {
    if (next.nums[i] !== cur.nums[i]) {
      return next.nums[i] > cur.nums[i];
    }
  }
  if (next.pre.length === 0 && cur.pre.length > 0) {
    return true;
  }
  if (next.pre.length > 0 && cur.pre.length === 0) {
    return false;
  }
  for (let i = 0; i < Math.min(next.pre.length, cur.pre.length); i += 1) {
    if (next.pre[i] !== cur.pre[i]) {
      return next.pre[i] > cur.pre[i];
    }
  }
  return next.pre.length > cur.pre.length;
}

function parseVersion(raw: string): { nums: number[]; pre: string[] } | null {
  const trimmed = raw.trim().replace(/^[vV]/, '').split('+')[0];
  const [core, preRaw] = trimmed.split('-', 2);
  const parts = core.split('.');
  if (parts.length === 0 || parts.length > 3) {
    return null;
  }
  const nums = [0, 0, 0];
  for (let i = 0; i < parts.length; i += 1) {
    const n = Number(parts[i]);
    if (!Number.isFinite(n)) {
      return null;
    }
    nums[i] = n;
  }
  const pre = preRaw ? preRaw.toLowerCase().split('.') : [];
  return { nums, pre };
}

function renderWelcomeHtml(currentVersion: string): string {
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
    <button onclick="run('t-nexus.checkUpdates')"><strong>Check for Updates</strong><span>Current version: v${currentVersion}</span></button>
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
