export interface UpdateAsset {
  name: string;
  url: string;
  size?: number | null;
  sha256Url?: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  publishedAt?: string | null;
  notes: string;
  assets: UpdateAsset[];
  platformAsset?: UpdateAsset | null;
  checkedAt: number;
  source: string;
}

export interface StagedUpdate {
  version: string;
  assetName: string;
  archivePath: string;
  stagedDir: string;
  stagedAt: number;
  ready: boolean;
}

export interface UpdateStatus {
  currentVersion: string;
  platform: string;
  installDir?: string | null;
  installMode: string;
  canSelfUpgrade: boolean;
  autoCheck: boolean;
  lastCheckedAt?: number | null;
  lastResult?: UpdateCheckResult | null;
  staged?: StagedUpdate | null;
  /** In-flight download progress: (received bytes, total bytes). */
  downloadProgress?: [number, number] | null;
}

export interface UpdateDownloadResult {
  version: string;
  assetName: string;
  archivePath: string;
  stagedDir: string;
  size: number;
  sha256Verified: boolean;
}

export interface UpdateApplyResult {
  ok: boolean;
  version: string;
  restarting: boolean;
  installDir: string;
  message: string;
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

export const getUpdateStatus = (): Promise<UpdateStatus> => req<UpdateStatus>('/api/update/status');

export const checkForUpdates = (force = true): Promise<UpdateCheckResult> =>
  req<UpdateCheckResult>('/api/update/check', jsonInit({ force }));

export const downloadUpdate = (version: string): Promise<UpdateDownloadResult> =>
  req<UpdateDownloadResult>('/api/update/download', jsonInit({ version }));

export const applyUpdate = (version: string, restart = true): Promise<UpdateApplyResult> =>
  req<UpdateApplyResult>('/api/update/apply', jsonInit({ version, restart }));
