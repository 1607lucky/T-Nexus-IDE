import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { getLlmConfig, getModelPresets, isCompletionEnabled } from './config';

let activePanel: vscode.WebviewPanel | undefined;

interface SettingsPayload {
  baseUrl?: string;
  apiKey?: string;
  proxyUrl?: string;
  model?: string;
  models?: string;
  autoRun?: boolean;
  completionEnabled?: boolean;
  completionModel?: string;
}

export function openTnexusSettingsPanel(): void {
  if (activePanel) {
    activePanel.reveal(vscode.ViewColumn.Active);
    postCurrentState(activePanel.webview);
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    't-nexus.settingsPanel',
    'T-Nexus Settings',
    vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true }
  );
  panel.webview.html = renderSettingsHtml();
  panel.webview.onDidReceiveMessage((msg: { type: string; payload?: SettingsPayload }) => {
    void handleSettingsAction(panel.webview, msg);
  });
  panel.onDidDispose(() => {
    activePanel = undefined;
  });
  activePanel = panel;
  postCurrentState(panel.webview);
}

function postCurrentState(webview: vscode.Webview): void {
  const llm = getLlmConfig();
  const { models } = getModelPresets();
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const hasMcp = fs.existsSync(path.join(os.homedir(), '.t-nexus', 'mcp.json'));

  void webview.postMessage({
    type: 'state',
    payload: {
      baseUrl: llm.base_url,
      apiKey: llm.api_key,
      proxyUrl: llm.proxy_url ?? '',
      model: llm.model,
      models: models.join(', '),
      autoRun: cfg.get<boolean>('agent.autoRun', false),
      completionEnabled: isCompletionEnabled(),
      completionModel: cfg.get<string>('completion.model', ''),
      hasMcp,
    },
  });
}

async function saveSettingsPayload(p: SettingsPayload): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const target = vscode.ConfigurationTarget.Global;
  await cfg.update('llm.baseUrl', p.baseUrl ?? '', target);
  await cfg.update('llm.apiKey', p.apiKey ?? '', target);
  await cfg.update('llm.proxyUrl', (p.proxyUrl ?? '').trim(), target);
  await cfg.update('llm.model', p.model ?? 'mock', target);
  const list = (p.models ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length > 0) {
    await cfg.update('llm.models', list, target);
  }
  await cfg.update('agent.autoRun', Boolean(p.autoRun), target);
  await cfg.update('completion.enabled', Boolean(p.completionEnabled), target);
  await cfg.update('completion.model', (p.completionModel ?? '').trim(), target);
  vscode.window.showInformationMessage('T-Nexus IDE settings saved.');
}

async function handleSettingsAction(
  webview: vscode.Webview,
  msg: { type: string; payload?: SettingsPayload }
): Promise<void> {
  if (msg.type === 'save' && msg.payload) {
    await saveSettingsPayload(msg.payload);
    postCurrentState(webview);
  } else if (msg.type === 'openMcp') {
    await openOrCreateGlobalConfig('mcp.json', '{\n  "mcpServers": {}\n}\n');
  } else if (msg.type === 'openRule') {
    await openOrCreateGlobalConfig(
      'rules/global.md',
      '# Global Rules\n\n- Follow repository coding conventions.\n'
    );
  } else if (msg.type === 'openMemories') {
    await openOrCreateGlobalConfig(
      'memories.md',
      '# User Memories\n\n- Record persistent conventions and preferences here.\n'
    );
  } else if (msg.type === 'openNotepad') {
    await openOrCreateGlobalConfig(
      'notepads/notes.md',
      '# Reusable Notepad\n\nWrite reusable specs or context snippets here. Reference with `@notepad:notes`.\n'
    );
  } else if (msg.type === 'migrateCursor') {
    await vscode.commands.executeCommand('t-nexus.migrateFromCursor');
  } else if (msg.type === 'openVscode') {
    await vscode.commands.executeCommand('workbench.action.openSettings');
  }
}

async function openOrCreateGlobalConfig(relPath: string, template: string): Promise<void> {
  const abs = path.join(os.homedir(), '.t-nexus', relPath);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, template, 'utf8');
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  await vscode.window.showTextDocument(doc);
}

function renderSettingsHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 20px 28px; max-width: 680px; }
  h2 { margin: 0 0 16px; font-size: 18px; }
  section { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
  h3 { margin: 0 0 10px; font-size: 13px; opacity: 0.85; text-transform: uppercase; letter-spacing: 0.4px; }
  label { display: block; font-size: 12px; margin: 8px 0 4px; }
  input[type="text"], input[type="password"] { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 4px; border: 1px solid var(--vscode-input-border); background: var(--vscode-input-background); color: var(--vscode-input-foreground); }
  .check { display: flex; align-items: center; gap: 8px; margin: 8px 0; cursor: pointer; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
  button { padding: 6px 14px; border-radius: 4px; border: none; cursor: pointer; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button.sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
</style>
</head>
<body>
  <h2>T-Nexus IDE Settings</h2>
  <section>
    <h3>LLM Provider (Direct — OpenAI / Anthropic / Gemini / Ollama)</h3>
    <div class="row" style="margin-top:0;margin-bottom:8px;">
      <button class="sec" type="button" data-preset="openai">OpenAI</button>
      <button class="sec" type="button" data-preset="anthropic">Anthropic</button>
      <button class="sec" type="button" data-preset="gemini">Gemini</button>
      <button class="sec" type="button" data-preset="deepseek">DeepSeek</button>
      <button class="sec" type="button" data-preset="ollama">Ollama (Local)</button>
      <button class="sec" type="button" data-preset="openrouter">OpenRouter</button>
    </div>
    <label>Base URL</label><input id="baseUrl" type="text" placeholder="https://api.openai.com/v1" />
    <label>API Key</label><input id="apiKey" type="password" placeholder="sk-..." />
    <label>HTTP / SOCKS5 Proxy URL (optional)</label><input id="proxyUrl" type="text" placeholder="http://127.0.0.1:7890" />
    <label>Active Model</label><input id="model" type="text" placeholder="gpt-4o / deepseek-chat / mock" />
    <label>Preset Models (comma-separated)</label><input id="models" type="text" />
  </section>
  <section>
    <h3>Agent Safety & Completion</h3>
    <label class="check"><input id="autoRun" type="checkbox" /><span>Auto-run non-dangerous shell commands without confirmation</span></label>
    <label class="check"><input id="completionEnabled" type="checkbox" /><span>Enable Tab ghost-text inline code completion</span></label>
    <label>Completion Fast Model (optional override)</label><input id="completionModel" type="text" placeholder="e.g. gpt-4o-mini / qwen2.5-coder:7b (blank = active model)" />
  </section>
  <section>
    <h3>Global Extensions &amp; Config (~/.t-nexus/)</h3>
    <div class="row">
      <button class="sec" id="openMcp">Configure MCP (~/.t-nexus/mcp.json)</button>
      <button class="sec" id="openRule">Edit Global Rules (~/.t-nexus/rules/)</button>
      <button class="sec" id="openMemories">Edit Memories (~/.t-nexus/memories.md)</button>
      <button class="sec" id="openNotepad">Open Notepad (~/.t-nexus/notepads/)</button>
      <button class="sec" id="migrateCursor">Import from Cursor (~/.cursor/)</button>
      <button class="sec" id="openVscode">Open VS Code Settings</button>
    </div>
  </section>
  <div class="row"><button id="save">Save Settings</button></div>
<script>${renderSettingsScript()}</script>
</body>
</html>`;
}

function renderSettingsScript(): string {
  return `
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const PRESETS = {
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', models: 'gpt-4o, gpt-4o-mini, o3-mini' },
    anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514', models: 'claude-sonnet-4-20250514, claude-3-7-sonnet-20250219, claude-3-5-haiku-20241022' },
    gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-pro', models: 'gemini-2.5-pro, gemini-2.5-flash' },
    deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: 'deepseek-chat, deepseek-reasoner' },
    ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:14b', models: 'qwen2.5-coder:14b, llama3.3, deepseek-r1:14b' },
    openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4', models: 'anthropic/claude-sonnet-4, google/gemini-2.5-pro, openai/gpt-4o' },
  };
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      const p = PRESETS[btn.getAttribute('data-preset')];
      if (!p) return;
      $('baseUrl').value = p.baseUrl;
      $('model').value = p.model;
      $('models').value = p.models;
    };
  });
  window.addEventListener('message', (e) => {
    if (e.data?.type !== 'state') return;
    const s = e.data.payload;
    $('baseUrl').value = s.baseUrl || '';
    $('apiKey').value = s.apiKey || '';
    $('proxyUrl').value = s.proxyUrl || '';
    $('model').value = s.model || '';
    $('models').value = s.models || '';
    $('autoRun').checked = Boolean(s.autoRun);
    $('completionEnabled').checked = Boolean(s.completionEnabled);
    $('completionModel').value = s.completionModel || '';
  });
  $('save').onclick = () => vscode.postMessage({ type: 'save', payload: {
    baseUrl: $('baseUrl').value, apiKey: $('apiKey').value, proxyUrl: $('proxyUrl').value,
    model: $('model').value, models: $('models').value, autoRun: $('autoRun').checked,
    completionEnabled: $('completionEnabled').checked, completionModel: $('completionModel').value
  }});
  $('openMcp').onclick = () => vscode.postMessage({ type: 'openMcp' });
  $('openRule').onclick = () => vscode.postMessage({ type: 'openRule' });
  $('openMemories').onclick = () => vscode.postMessage({ type: 'openMemories' });
  $('openNotepad').onclick = () => vscode.postMessage({ type: 'openNotepad' });
  $('migrateCursor').onclick = () => vscode.postMessage({ type: 'migrateCursor' });
  $('openVscode').onclick = () => vscode.postMessage({ type: 'openVscode' });`;
}
