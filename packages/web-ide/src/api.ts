export interface WorkspaceState {
  roots: string[];
  primary: string | null;
  workspace_file: string | null;
  open_file: string | null;
}

export type TargetKind = 'project' | 'workspace';

export interface WorkspaceTarget {
  kind: TargetKind;
  name: string;
  path: string;
  primary: string;
  updatedAt: number;
}

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const raw = await response.text();
  let parsed: (T & { error?: string }) | undefined;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as T & { error?: string };
    } catch {
      if (!response.ok) {
        throw new Error(raw.trim().slice(0, 200) || `request failed: ${response.status}`);
      }
      throw new Error(`Invalid JSON response (${response.status})`);
    }
  }
  if (!response.ok) {
    throw new Error(
      parsed?.error || raw.trim().slice(0, 200) || `request failed: ${response.status}`
    );
  }
  return (parsed ?? {}) as T;
}

const request = apiRequest;

export function getWorkspace(): Promise<WorkspaceState> {
  return request<WorkspaceState>('/api/workspace');
}

export function openWorkspace(path: string): Promise<WorkspaceState> {
  return request<WorkspaceState>('/api/workspace/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export function addWorkspaceFolder(path: string): Promise<WorkspaceState> {
  return request<WorkspaceState>('/api/workspace/add-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export interface WorkspaceRootInfo {
  name: string;
  path: string;
}

export function workspaceRoots(path: string): Promise<WorkspaceRootInfo[]> {
  return request<WorkspaceRootInfo[]>('/api/workspace/roots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export function createWorkspace(parent: string, name: string): Promise<WorkspaceState> {
  return request<WorkspaceState>('/api/workspace/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parent, name }),
  });
}

export function closeWorkspace(): Promise<WorkspaceState> {
  return request<WorkspaceState>('/api/workspace/close', { method: 'POST' });
}

export function getTargets(): Promise<{ targets: WorkspaceTarget[]; defaultParent: string }> {
  return request('/api/targets');
}

export function createTarget(
  kind: TargetKind,
  parent: string,
  name: string
): Promise<{ target: WorkspaceTarget; targets: WorkspaceTarget[] }> {
  return request('/api/targets/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, parent, name }),
  });
}

export function registerTarget(
  path: string
): Promise<{ target: WorkspaceTarget; targets: WorkspaceTarget[] }> {
  return request('/api/targets/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export function createWorktree(
  path: string,
  name = ''
): Promise<{ target: WorkspaceTarget; targets: WorkspaceTarget[] }> {
  return request('/api/targets/worktree', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, name }),
  });
}

export function removeTarget(path: string): Promise<{ targets: WorkspaceTarget[] }> {
  return request('/api/targets/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export type NativeDialogMode = 'file' | 'folder' | 'workspace' | 'app';

export function pickNativeDialog(
  mode: NativeDialogMode,
  prompt?: string,
  defaultDir?: string
): Promise<{ cancelled: boolean; path: string | null }> {
  return request('/api/dialog/pick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, prompt, defaultDir }),
  });
}

export type ThemeMode = 'dark' | 'light' | 'system';
export type PermissionMode = 'ask' | 'auto' | 'always';

export interface CustomEditor {
  name: string;
  command: string;
}

export interface WebSettings {
  language: 'zh-CN' | 'en';
  theme: ThemeMode;
  accent: string;
  model: string;
  models: string[];
  base_url: string;
  api_key: string;
  proxy_url: string;
  fallback_model: string;
  external_editor: string;
  custom_editors?: CustomEditor[];
  permission_mode: PermissionMode;
  allow_network: boolean;
  auto_check_updates: boolean;
  update_repo: string;
  allow_commands: string[];
  deny_commands: string[];
  context_window_tokens?: number | null;
  max_output_tokens?: number | null;
  resolved_context_window?: number;
  resolved_context_source?: 'manual' | 'probed' | 'builtin' | 'default';
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  detectedContextWindow?: number | null;
}

export interface RuleItem {
  name: string;
  enabled: boolean;
}

export interface McpServerItem {
  name: string;
  enabled: boolean;
  command: string;
  args: string[];
  url: string;
}

export interface SkillItem {
  name: string;
  description: string;
  source: string;
  enabled: boolean;
}

export function getSettings(): Promise<WebSettings> {
  return request<WebSettings>('/api/settings');
}

export function saveSettings(settings: WebSettings): Promise<WebSettings> {
  return request<WebSettings>('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
}

export function testSettingsConnection(payload: {
  base_url: string;
  api_key: string;
  model: string;
  proxy_url: string;
}): Promise<ConnectionTestResult> {
  return request<ConnectionTestResult>('/api/settings/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function openInExternalEditor(
  path?: string,
  line?: number,
  editor?: string
): Promise<{ ok: boolean; path: string }> {
  return request('/api/editor/open-workspace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, line, editor }),
  });
}

export function getRules(): Promise<{ rules: RuleItem[] }> {
  return request('/api/rules');
}

export function toggleRule(name: string, enabled: boolean): Promise<{ rules: RuleItem[] }> {
  return request('/api/rules/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, enabled }),
  });
}

export function getMcpServers(): Promise<{ servers: McpServerItem[] }> {
  return request('/api/mcp');
}

export function toggleMcpServer(
  name: string,
  enabled: boolean
): Promise<{ servers: McpServerItem[] }> {
  return request('/api/mcp/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, enabled }),
  });
}

export function getSkills(): Promise<{ skills: SkillItem[] }> {
  return request('/api/skills');
}

export function toggleSkill(name: string, enabled: boolean): Promise<{ skills: SkillItem[] }> {
  return request('/api/skills/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, enabled }),
  });
}

export function openDiskFile(
  path: string
): Promise<{ workspace: WorkspaceState; content: string }> {
  return request('/api/file/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export function browse(path: string): Promise<{ path: string; entries: DirEntry[] }> {
  const query = path ? `?path=${encodeURIComponent(path)}` : '';
  return request(`/api/fs/browse${query}`);
}

export function listWorkspace(path = ''): Promise<{ entries: DirEntry[] }> {
  const query = path ? `?path=${encodeURIComponent(path)}` : '';
  return request(`/api/fs/list${query}`);
}

export function readFile(path: string): Promise<{ path: string; content: string }> {
  return request(`/api/fs/read?path=${encodeURIComponent(path)}`);
}

export function writeFile(path: string, content: string): Promise<{ ok: boolean }> {
  return request('/api/fs/write', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, content }),
  });
}
