import * as vscode from 'vscode';

export interface LlmConfig {
  base_url: string;
  api_key: string;
  model: string;
}

export function getLlmConfig(): LlmConfig {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  return {
    base_url: cfg.get<string>('llm.baseUrl', ''),
    api_key: cfg.get<string>('llm.apiKey', ''),
    model: cfg.get<string>('llm.model', 'mock'),
  };
}

export function isCompletionEnabled(): boolean {
  return vscode.workspace.getConfiguration('tnexus').get<boolean>('completion.enabled', false);
}

export function getWorkspaceRoot(): string | null {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
}
