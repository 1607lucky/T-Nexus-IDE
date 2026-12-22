import type { McpServerItem, RuleItem } from './api';

export interface GitFileChange {
  path: string;
  status: string;
}

export interface GitStatusInfo {
  is_repo: boolean;
  branch: string;
  branches: string[];
  files: GitFileChange[];
  is_worktree: boolean;
}

export interface GitFileDiff {
  file_path: string;
  original: string;
  modified: string;
}

export interface QuickExecResult {
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
}

export interface McpProbeServer {
  name: string;
  online: boolean;
  tool_count: number;
  error?: string | null;
}

export interface BackgroundJob {
  id: string;
  command: string;
  cwd: string;
  started_at_ms: number;
  running: boolean;
  exit_code: number | null;
  pid?: number | null;
  output: string;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `请求失败 (${res.status})`);
  }
  return body;
}

const jsonInit = (payload: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

export const getGitStatus = (root?: string): Promise<GitStatusInfo> => {
  const qs = root ? `?root=${encodeURIComponent(root)}` : '';
  return req<GitStatusInfo>(`/api/git/status${qs}`);
};

export const getGitDiff = (path: string, root?: string): Promise<GitFileDiff> => {
  const qs = root
    ? `path=${encodeURIComponent(path)}&root=${encodeURIComponent(root)}`
    : `path=${encodeURIComponent(path)}`;
  return req<GitFileDiff>(`/api/git/diff?${qs}`);
};

export const commitGit = (
  message: string,
  root?: string
): Promise<{ summary: string; status: GitStatusInfo }> =>
  req<{ summary: string; status: GitStatusInfo }>(
    '/api/git/commit',
    jsonInit({ message, ...(root ? { root } : {}) })
  );

export const checkoutGit = (
  branch: string,
  create = false,
  root?: string
): Promise<GitStatusInfo> =>
  req<GitStatusInfo>('/api/git/checkout', jsonInit({ branch, create, ...(root ? { root } : {}) }));

export const mergeWorktree = (root?: string): Promise<{ summary: string }> =>
  req<{ summary: string }>('/api/git/merge-worktree', jsonInit(root ? { root } : {}));

export const execQuickCommand = (command: string, root?: string): Promise<QuickExecResult> =>
  req<QuickExecResult>('/api/terminal/exec', jsonInit({ command, ...(root ? { root } : {}) }));

export const getRuleContent = (name: string): Promise<{ name: string; content: string }> =>
  req<{ name: string; content: string }>(`/api/rules/content?name=${encodeURIComponent(name)}`);

export const saveRule = (name: string, content: string): Promise<{ rules: RuleItem[] }> =>
  req<{ rules: RuleItem[] }>('/api/rules/save', jsonInit({ name, content }));

export const deleteRule = (name: string): Promise<{ rules: RuleItem[] }> =>
  req<{ rules: RuleItem[] }>('/api/rules/delete', jsonInit({ name }));

export const saveMcpServer = (payload: {
  name: string;
  command: string;
  args: string[];
  url: string;
}): Promise<{ servers: McpServerItem[] }> =>
  req<{ servers: McpServerItem[] }>('/api/mcp/save', jsonInit(payload));

export const deleteMcpServer = (name: string): Promise<{ servers: McpServerItem[] }> =>
  req<{ servers: McpServerItem[] }>('/api/mcp/delete', jsonInit({ name }));

export const probeMcpServers = (): Promise<{ servers: McpProbeServer[] }> =>
  req<{ servers: McpProbeServer[] }>('/api/mcp/probe', jsonInit({}));

export const listBackgroundJobs = (): Promise<{ jobs: BackgroundJob[] }> =>
  req<{ jobs: BackgroundJob[] }>('/api/jobs');

export const killBackgroundJob = (job_id: string): Promise<{ jobs: BackgroundJob[] }> =>
  req<{ jobs: BackgroundJob[] }>('/api/jobs/kill', jsonInit({ job_id }));

export interface ExportDiagnosticsPayload {
  reportId: string;
  category: string;
  userNote: string;
  anchorSessionId?: string;
  anchorMessageId?: string;
  errorSummary?: string;
  includeTimeline: boolean;
  includeLogs: boolean;
  browser?: string;
  indexStatus?: string;
  mode?: string;
  timeline?: unknown[];
  frontendErrors: unknown[];
}

export interface ExportDiagnosticsResult {
  filename: string;
  sizeBytes: number;
  repo: string;
  appVersion: string;
  content: string;
}

export const exportDiagnostics = (
  payload: ExportDiagnosticsPayload
): Promise<ExportDiagnosticsResult> =>
  req<ExportDiagnosticsResult>('/api/diagnostics/export', jsonInit(payload));

export const sendBackgroundJobStdin = (
  job_id: string,
  input: string
): Promise<{ ok: boolean; message: string }> =>
  req<{ ok: boolean; message: string }>('/api/jobs/stdin', jsonInit({ job_id, input }));
