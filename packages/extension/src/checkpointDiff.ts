import * as path from 'path';
import type { CheckpointOriginalParams, CheckpointOriginalResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { DaemonClient } from './daemonClient';

const SCHEME = 'tnexus-checkpoint';
const snapshotCache = new Map<string, string>();
let sharedDaemon: DaemonClient | undefined;

export function registerCheckpointDiffProvider(
  context: vscode.ExtensionContext,
  daemon: DaemonClient
): void {
  sharedDaemon = daemon;
  const provider: vscode.TextDocumentContentProvider = {
    provideTextDocumentContent(uri: vscode.Uri): string {
      return snapshotCache.get(uri.toString()) ?? '';
    },
  };
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider)
  );
}

export async function openCheckpointDiff(
  workspaceRoot: string | null,
  checkpointId?: string,
  filePath?: string
): Promise<void> {
  if (!sharedDaemon || !workspaceRoot || !checkpointId || !filePath) {
    return;
  }
  try {
    const params: CheckpointOriginalParams = {
      workspace_root: workspaceRoot,
      checkpoint_id: checkpointId,
      file_path: filePath,
    };
    const res = await sharedDaemon.request<CheckpointOriginalResult>('checkpoint/original', params);
    const leftUri = vscode.Uri.from({
      scheme: SCHEME,
      path: `/${checkpointId}/${filePath}`,
    });
    snapshotCache.set(leftUri.toString(), res.existed ? res.content : '');
    const rightUri = vscode.Uri.file(path.join(workspaceRoot, filePath));
    const title = `${path.basename(filePath)} (Before ↔ After)`;
    await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`Diff preview failed: ${msg}`);
  }
}
