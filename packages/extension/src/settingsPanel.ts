import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type {
  IndexBuildParams,
  IndexStats,
  McpStatusParams,
  McpStatusResult,
} from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import {
  getLlmConfig,
  getModelPresets,
  getUiLanguage,
  getWorkspaceRoot,
  isCompletionEnabled,
} from './config';
import { DaemonClient } from './daemonClient';
import { renderSettingsHtml } from './settingsHtml';

let activePanel: vscode.WebviewPanel | undefined;
let sharedDaemon: DaemonClient | undefined;

interface SettingsPayload {
  language?: string;
  baseUrl?: string;
  apiKey?: string;
  proxyUrl?: string;
  model?: string;
  fallbackModel?: string;
  models?: string;
  autoRun?: boolean;
  completionEnabled?: boolean;
  completionModel?: string;
  embeddingModel?: string;
}

export function initSettingsPanel(daemon: DaemonClient): void {
  sharedDaemon = daemon;
}

export function openTnexusSettingsPanel(): void {
  if (activePanel) {
    activePanel.reveal(vscode.ViewColumn.Active);
    postCurrentState(activePanel.webview);
    void probeMcpServers(activePanel.webview);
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
  void probeMcpServers(panel.webview);
}

function postCurrentState(webview: vscode.Webview): void {
  const llm = getLlmConfig();
  const { models } = getModelPresets();
  const cfg = vscode.workspace.getConfiguration('tnexus');

  void webview.postMessage({
    type: 'state',
    payload: {
      language: getUiLanguage(),
      baseUrl: llm.base_url,
      apiKey: llm.api_key,
      proxyUrl: llm.proxy_url ?? '',
      model: llm.model,
      fallbackModel: llm.fallback_model ?? '',
      models: models.join(', '),
      autoRun: cfg.get<boolean>('agent.autoRun', false),
      completionEnabled: isCompletionEnabled(),
      completionModel: cfg.get<string>('completion.model', ''),
      embeddingModel: cfg.get<string>('index.embeddingModel', ''),
    },
  });
}

async function probeMcpServers(webview: vscode.Webview): Promise<void> {
  if (!sharedDaemon) {
    return;
  }
  const workspaceRoot = getWorkspaceRoot() ?? os.homedir();
  try {
    const params: McpStatusParams = { workspace_root: workspaceRoot };
    const result = await sharedDaemon.request<McpStatusResult>('mcp/status', params);
    void webview.postMessage({ type: 'mcpStatus', payload: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void webview.postMessage({
      type: 'mcpStatus',
      payload: {
        servers: [
          {
            name: 'daemon',
            transport: 'rpc',
            disabled: false,
            connected: false,
            tool_count: 0,
            tools: [],
            error: message,
          },
        ],
      },
    });
  }
}

async function rebuildWorkspaceIndex(webview: vscode.Webview): Promise<void> {
  const workspaceRoot = getWorkspaceRoot();
  if (!sharedDaemon || !workspaceRoot) {
    void webview.postMessage({
      type: 'indexStatus',
      payload: { text: 'Open a workspace folder first.' },
    });
    return;
  }
  try {
    const params: IndexBuildParams = { workspace_root: workspaceRoot };
    const stats = await sharedDaemon.request<IndexStats>('index/build', params);
    void webview.postMessage({
      type: 'indexStatus',
      payload: {
        text: `Indexed ${stats.total_files} files (${stats.total_chunks} chunks) in ${stats.elapsed_ms}ms`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    void webview.postMessage({ type: 'indexStatus', payload: { text: `Error: ${message}` } });
  }
}

async function saveSettingsPayload(p: SettingsPayload): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const target = vscode.ConfigurationTarget.Global;
  if (p.language === 'zh-CN' || p.language === 'en') {
    await cfg.update('ui.language', p.language, target);
  }
  await cfg.update('llm.baseUrl', p.baseUrl ?? '', target);
  await cfg.update('llm.apiKey', p.apiKey ?? '', target);
  await cfg.update('llm.proxyUrl', (p.proxyUrl ?? '').trim(), target);
  await cfg.update('llm.model', p.model ?? 'mock', target);
  await cfg.update('llm.fallbackModel', (p.fallbackModel ?? '').trim(), target);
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
  await cfg.update('index.embeddingModel', (p.embeddingModel ?? '').trim(), target);
  vscode.window.showInformationMessage('T-Nexus IDE settings saved.');
}

async function handleSettingsAction(
  webview: vscode.Webview,
  msg: { type: string; payload?: SettingsPayload }
): Promise<void> {
  if (msg.type === 'save' && msg.payload) {
    await saveSettingsPayload(msg.payload);
    postCurrentState(webview);
  } else if (msg.type === 'refreshMcp') {
    await probeMcpServers(webview);
  } else if (msg.type === 'rebuildIndex') {
    await rebuildWorkspaceIndex(webview);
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
