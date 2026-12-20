import type { LlmConfig } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';

export type { LlmConfig };
export type UiLanguage = 'zh-CN' | 'en';

export function getUiLanguage(): UiLanguage {
  const val = vscode.workspace.getConfiguration('tnexus').get<string>('ui.language', '');
  if (val === 'en' || val === 'zh-CN') {
    return val;
  }
  return vscode.env.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

let cachedApiKey = '';
let runtimeMaxMode = false;
let runtimeReasoning = '';
let secretStore: vscode.SecretStorage | undefined;

export async function initSecretStorage(secrets: vscode.SecretStorage): Promise<void> {
  secretStore = secrets;
  const stored = await secrets.get('tnexus.llm.apiKey');
  const fromSettings = vscode.workspace.getConfiguration('tnexus').get<string>('llm.apiKey', '');
  if (stored) {
    cachedApiKey = stored;
  } else if (fromSettings) {
    cachedApiKey = fromSettings;
    await secrets.store('tnexus.llm.apiKey', fromSettings);
    await vscode.workspace
      .getConfiguration('tnexus')
      .update('llm.apiKey', '', vscode.ConfigurationTarget.Global);
  }
}

export async function storeApiKey(secrets: vscode.SecretStorage, apiKey: string): Promise<void> {
  cachedApiKey = apiKey;
  await secrets.store('tnexus.llm.apiKey', apiKey);
}

export async function persistApiKey(apiKey: string): Promise<void> {
  cachedApiKey = apiKey;
  if (secretStore) {
    await secretStore.store('tnexus.llm.apiKey', apiKey);
  }
}

export function setRuntimeModelFlags(maxMode?: boolean, reasoning?: string): void {
  runtimeMaxMode = Boolean(maxMode);
  runtimeReasoning = reasoning ?? '';
}

export function getLlmConfig(hints?: {
  task?: 'chat' | 'agent' | 'ask' | 'tab' | 'inline';
  images?: boolean;
  prompt?: string;
}): LlmConfig {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const proxyUrl = cfg.get<string>('llm.proxyUrl', '').trim();
  const fallbackModel = cfg.get<string>('llm.fallbackModel', '').trim();
  const privacy = cfg.get<boolean>('privacy.mode', true);
  const embeddingModel = privacy ? '' : cfg.get<string>('index.embeddingModel', '').trim();
  const extraHeaders = cfg.get<Record<string, string>>('llm.extraHeaders', {});
  const temperature = cfg.get<number>('llm.temperature');
  const maxTokens = cfg.get<number>('llm.maxTokens');
  let model = cfg.get<string>('llm.model', 'mock');
  const enabledModels = getModelPresets().models;
  if (model === 'auto') {
    model = pickAutoModel(
      enabledModels.filter((m) => m !== 'mock' && m !== 'auto'),
      hints
    );
  }
  return {
    base_url: cfg.get<string>('llm.baseUrl', ''),
    api_key: cachedApiKey || cfg.get<string>('llm.apiKey', ''),
    model,
    ...(proxyUrl ? { proxy_url: proxyUrl } : {}),
    ...(fallbackModel ? { fallback_model: fallbackModel } : {}),
    ...(embeddingModel ? { embedding_model: embeddingModel } : {}),
    ...(Object.keys(extraHeaders).length > 0 ? { extra_headers: extraHeaders } : {}),
    ...(typeof temperature === 'number' ? { temperature } : {}),
    ...(typeof maxTokens === 'number' && maxTokens > 0 ? { max_tokens: maxTokens } : {}),
    ...(runtimeMaxMode ? { max_mode: true } : {}),
    ...(runtimeReasoning ? { reasoning_effort: runtimeReasoning } : {}),
  };
}

export async function applyRuntimeConfig(payload?: {
  maxMode?: boolean;
  reasoning?: string;
}): Promise<void> {
  setRuntimeModelFlags(payload?.maxMode, payload?.reasoning);
}

function pickAutoModel(
  models: string[],
  hints?: { task?: string; images?: boolean; prompt?: string }
): string {
  const list = models.filter(Boolean);
  const find = (re: RegExp) => list.find((m) => re.test(m.toLowerCase()));
  const prompt = (hints?.prompt ?? '').toLowerCase();
  if (hints?.images || /image|screenshot|photo|图/.test(prompt)) {
    const vision = find(/vision|vl|gpt-4o|gemini|claude-3|claude-4/);
    if (vision) {
      return vision;
    }
  }
  if (runtimeReasoning || /why|prove|reason|debug|root cause|为什么|推理/.test(prompt)) {
    const reason = find(/reason|o1|o3|r1|thinking/);
    if (reason) {
      return reason;
    }
  }
  if (runtimeMaxMode || /refactor|architecture|migrate|entire|全量|重构/.test(prompt)) {
    const strong = find(/opus|sonnet|gpt-4o|gemini-2.5-pro|deepseek-chat/);
    return strong || list[list.length - 1] || list[0] || 'gpt-4o';
  }
  if (
    hints?.task === 'ask' ||
    hints?.task === 'chat' ||
    hints?.task === 'tab' ||
    /what is|explain|where is|是什么|解释/.test(prompt)
  ) {
    const fast = find(/mini|flash|haiku|small|lite|coder|fast/);
    if (fast) {
      return fast;
    }
  }
  if (
    hints?.task === 'agent' ||
    hints?.task === 'inline' ||
    /implement|fix|edit|write|实现|修复/.test(prompt)
  ) {
    const coder = find(/sonnet|gpt-4o|coder|deepseek-chat|gemini-2.5-pro|opus/);
    if (coder) {
      return coder;
    }
  }
  return list[0] || 'gpt-4o';
}

export function getModelPresets(): { activeModel: string; models: string[] } {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const activeModel = cfg.get<string>('llm.model', 'mock').trim() || 'mock';
  const configured = cfg.get<string[]>('llm.models', [
    'gpt-4o',
    'deepseek-chat',
    'deepseek-reasoner',
    'qwen2.5-coder:7b',
    'mock',
  ]);
  const disabled = new Set(cfg.get<string[]>('llm.disabledModels', []));
  const merged = Array.from(new Set([activeModel, ...configured.filter(Boolean)])).filter(
    (m) => !disabled.has(m) || m === activeModel
  );
  return { activeModel, models: merged };
}

export async function setActiveModel(model: string): Promise<void> {
  const target = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration('tnexus').update('llm.model', model, target);
}

export function isCompletionEnabled(languageId?: string): boolean {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  if (!cfg.get<boolean>('completion.enabled', true)) {
    return false;
  }
  const disabled = cfg.get<string[]>('completion.disabledLanguages', ['markdown', 'json']);
  return !languageId || !disabled.includes(languageId);
}

export function getCompletionLlmConfig(): LlmConfig {
  const base = getLlmConfig();
  const fastModel = vscode.workspace
    .getConfiguration('tnexus')
    .get<string>('completion.model', '')
    .trim();
  return fastModel ? { ...base, model: fastModel } : base;
}

export function getWorkspaceRoot(): string | null {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
}

export function getWorkspaceFolders(): Array<{ name: string; path: string }> {
  return (vscode.workspace.workspaceFolders ?? []).map((f) => ({
    name: f.name,
    path: f.uri.fsPath,
  }));
}
