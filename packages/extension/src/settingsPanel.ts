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
  persistApiKey,
} from './config';
import { DaemonClient } from './daemonClient';
import { renderSettingsHtml } from './settingsHtml';
import {
  globalTnexusPath,
  listGlobalRules,
  readTextFile,
  setRuleEnabled,
  toggleMcpServer,
  readMcpFile,
  toggleMcpTool,
  writeTextFile,
} from './settingsStore';
import { readUsageSummary } from './usageLog';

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
  disabledModels?: string;
  autoRun?: boolean;
  completionEnabled?: boolean;
  completionModel?: string;
  embeddingModel?: string;
  extraHeaders?: string;
  privacyMode?: boolean;
  commandSandbox?: boolean;
  allowCommands?: string;
  denyCommands?: string;
}

export function initSettingsPanel(daemon: DaemonClient): void {
  sharedDaemon = daemon;
}

export function openTnexusSettingsPanel(): void {
  if (activePanel) {
    activePanel.reveal(vscode.ViewColumn.Active);
    postCurrentState(activePanel.webview);
    void probeMcpServers(activePanel.webview);
    postRulesPreview(activePanel.webview);
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    't-nexus.settingsPanel',
    'T-Nexus IDE Settings',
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
  postRulesPreview(panel.webview);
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
      disabledModels: (cfg.get<string[]>('llm.disabledModels', []) || []).join(', '),
      autoRun: cfg.get<boolean>('agent.autoRun', false),
      completionEnabled: isCompletionEnabled(),
      completionModel: cfg.get<string>('completion.model', ''),
      embeddingModel: cfg.get<string>('index.embeddingModel', ''),
      extraHeaders: JSON.stringify(cfg.get('llm.extraHeaders', {})),
      privacyMode: cfg.get<boolean>('privacy.mode', true),
      commandSandbox: cfg.get<boolean>('agent.commandSandbox', false),
      allowCommands: (cfg.get<string[]>('agent.allowCommands', []) || []).join('\n'),
      denyCommands: (cfg.get<string[]>('agent.denyCommands', []) || []).join('\n'),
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
    const disabled = readMcpFile().mcpServers ?? {};
    const servers = result.servers.map((server) => ({
      ...server,
      tools: server.tools,
      disabledTools: disabled[server.name]?.disabledTools ?? [],
    }));
    void webview.postMessage({ type: 'mcpStatus', payload: { servers } });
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

async function probeLlm(webview: vscode.Webview): Promise<void> {
  if (!sharedDaemon) {
    return;
  }
  try {
    const res = await sharedDaemon.request<{ ok: boolean; message: string }>('llm/probe', {
      config: getLlmConfig(),
    });
    void webview.postMessage({
      type: 'probeStatus',
      payload: { text: res.message },
    });
    vscode.window.showInformationMessage(res.message);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`LLM probe failed: ${message}`);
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
  await persistApiKey(p.apiKey ?? '');
  await cfg.update('llm.apiKey', '', target);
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
  await cfg.update(
    'llm.disabledModels',
    (p.disabledModels ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    target
  );
  await cfg.update('agent.autoRun', Boolean(p.autoRun), target);
  await cfg.update('completion.enabled', Boolean(p.completionEnabled), target);
  await cfg.update('completion.model', (p.completionModel ?? '').trim(), target);
  await cfg.update('index.embeddingModel', (p.embeddingModel ?? '').trim(), target);
  if (typeof p.privacyMode === 'boolean') {
    await cfg.update('privacy.mode', p.privacyMode, target);
  }
  if (typeof p.commandSandbox === 'boolean') {
    await cfg.update('agent.commandSandbox', p.commandSandbox, target);
  }
  if (typeof p.allowCommands === 'string') {
    await cfg.update(
      'agent.allowCommands',
      p.allowCommands
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      target
    );
  }
  if (typeof p.denyCommands === 'string') {
    await cfg.update(
      'agent.denyCommands',
      p.denyCommands
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      target
    );
  }
  if (p.extraHeaders?.trim()) {
    try {
      await cfg.update('llm.extraHeaders', JSON.parse(p.extraHeaders), target);
    } catch (err) {
      vscode.window.showErrorMessage(`Invalid extra headers JSON: ${String(err)}`);
    }
  }
}

function postRulesPreview(webview: vscode.Webview): void {
  const rules = readTextFile(globalTnexusPath('rules', 'global.md'), 4000);
  const memories = readTextFile(globalTnexusPath('memories.md'), 4000);
  void webview.postMessage({
    type: 'rulesPreview',
    payload: { rules, memories, items: listGlobalRules() },
  });
}

async function handleSettingsAction(
  webview: vscode.Webview,
  msg: {
    type: string;
    payload?: SettingsPayload & {
      name?: string;
      enabled?: boolean;
      tool?: string;
      rules?: string;
      memories?: string;
    };
  }
): Promise<void> {
  if (msg.type === 'save' && msg.payload) {
    await saveSettingsPayload(msg.payload);
  } else if (msg.type === 'toggleMcp' && msg.payload?.name) {
    toggleMcpServer(msg.payload.name, Boolean(msg.payload.enabled));
    await probeMcpServers(webview);
  } else if (msg.type === 'toggleMcpTool' && msg.payload?.name && msg.payload.tool) {
    toggleMcpTool(msg.payload.name, msg.payload.tool, Boolean(msg.payload.enabled));
    await probeMcpServers(webview);
  } else if (msg.type === 'toggleRule' && msg.payload?.name) {
    setRuleEnabled(msg.payload.name, Boolean(msg.payload.enabled));
    postRulesPreview(webview);
  } else if (msg.type === 'saveRules' && typeof msg.payload?.rules === 'string') {
    writeTextFile(globalTnexusPath('rules', 'global.md'), msg.payload.rules);
    postRulesPreview(webview);
  } else if (msg.type === 'saveMemories' && typeof msg.payload?.memories === 'string') {
    writeTextFile(globalTnexusPath('memories.md'), msg.payload.memories);
    postRulesPreview(webview);
  } else if (msg.type === 'mcpOauth') {
    await vscode.commands.executeCommand('t-nexus.mcpOauthLogin');
  } else if (msg.type === 'refreshMcp') {
    await probeMcpServers(webview);
  } else if (msg.type === 'rebuildIndex') {
    await rebuildWorkspaceIndex(webview);
  } else if (msg.type === 'probeLlm') {
    await probeLlm(webview);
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
  } else if (msg.type === 'openIgnore') {
    await openOrCreateGlobalConfig(
      'ignore',
      '# Global ignore patterns (one glob per line)\nnode_modules/\n.git/\n'
    );
  } else if (msg.type === 'showUsage') {
    vscode.window.showInformationMessage(readUsageSummary());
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
