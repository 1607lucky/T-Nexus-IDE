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

export function getLlmConfig(): LlmConfig {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const proxyUrl = cfg.get<string>('llm.proxyUrl', '').trim();
  const fallbackModel = cfg.get<string>('llm.fallbackModel', '').trim();
  const embeddingModel = cfg.get<string>('index.embeddingModel', '').trim();
  const extraHeaders = cfg.get<Record<string, string>>('llm.extraHeaders', {});
  return {
    base_url: cfg.get<string>('llm.baseUrl', ''),
    api_key: cfg.get<string>('llm.apiKey', ''),
    model: cfg.get<string>('llm.model', 'mock'),
    ...(proxyUrl ? { proxy_url: proxyUrl } : {}),
    ...(fallbackModel ? { fallback_model: fallbackModel } : {}),
    ...(embeddingModel ? { embedding_model: embeddingModel } : {}),
    ...(Object.keys(extraHeaders).length > 0 ? { extra_headers: extraHeaders } : {}),
  };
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
  const merged = Array.from(new Set([activeModel, ...configured.filter(Boolean)]));
  return { activeModel, models: merged };
}

export async function setActiveModel(model: string): Promise<void> {
  const target = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration('tnexus').update('llm.model', model, target);
}

export function isCompletionEnabled(): boolean {
  return vscode.workspace.getConfiguration('tnexus').get<boolean>('completion.enabled', false);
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
