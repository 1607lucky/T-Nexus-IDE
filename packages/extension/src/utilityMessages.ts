import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { openCheckpointDiff } from './checkpointDiff';
import { getModelPresets, getUiLanguage, getWorkspaceRoot, setActiveModel } from './config';
import { applyCodeToActiveEditor, openWorkspaceFile } from './contextBridge';
import { findWorkspaceFiles } from './mentionsQuery';
import { DaemonClient } from './daemonClient';
import { openTnexusSettingsPanel } from './settingsPanel';
import { listSlashCommands } from './slashCommands';

export interface UtilityPayload {
  query?: string;
  code?: string;
  filePath?: string;
  checkpointId?: string;
  model?: string;
  startLine?: number;
  language?: string;
  fastApply?: boolean;
}

export async function handleUtilityWebviewMessage(
  webview: vscode.Webview,
  type: string,
  payload?: UtilityPayload,
  daemon?: DaemonClient
): Promise<boolean> {
  const handlers: Record<string, () => Promise<void>> = {
    'settings/openTnexus': async () => {
      openTnexusSettingsPanel();
    },
    'settings/openVscode': async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings');
    },
    'context/listFiles': async () => {
      const files = await findWorkspaceFiles(payload?.query ?? '');
      webview.postMessage({ type: 'context/filesResult', payload: { files } });
    },
    'commands/list': async () => {
      const commands = listSlashCommands(getWorkspaceRoot(), payload?.query ?? '');
      webview.postMessage({ type: 'commands/listResult', payload: { commands } });
    },
    'review/findIssues': async () => {
      await vscode.commands.executeCommand('t-nexus.findIssues');
    },
    'editor/applyCode': () => applySnippetFast(daemon, payload?.code ?? ''),
    'editor/openFile': () =>
      openWorkspaceFile(getWorkspaceRoot(), payload?.filePath ?? '', payload?.startLine),
    'editor/readImage': async () => {
      postImageData(webview, payload?.filePath ?? '');
    },
    'editor/openExternal': async () => {
      if (payload?.filePath) {
        await vscode.env.openExternal(vscode.Uri.parse(payload.filePath));
      }
    },
    'checkpoint/diff': () =>
      openCheckpointDiff(getWorkspaceRoot(), payload?.checkpointId, payload?.filePath),
    'terminal/runCode': async () => {
      const code = payload?.code?.trim();
      if (!code) {
        return;
      }
      const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal('T-Nexus');
      terminal.show(false);
      terminal.sendText(code, true);
    },
    'config/getModels': async () => {
      webview.postMessage({
        type: 'config/models',
        payload: { ...getModelPresets(), language: getUiLanguage() },
      });
    },
    'config/setModel': async () => {
      if (payload?.model) {
        await setActiveModel(payload.model);
        webview.postMessage({ type: 'config/models', payload: getModelPresets() });
      }
    },
  };

  const handler = handlers[type];
  if (!handler) {
    return false;
  }
  await handler();
  return true;
}

function postImageData(webview: vscode.Webview, filePath: string): void {
  const root = getWorkspaceRoot();
  if (!root || !filePath || filePath.includes('..') || path.isAbsolute(filePath)) {
    return;
  }
  const abs = path.join(root, filePath);
  if (!abs.startsWith(root) || !fs.existsSync(abs)) {
    return;
  }
  const ext = path.extname(abs).toLowerCase();
  const mime =
    ext === '.svg'
      ? 'image/svg+xml'
      : ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : 'image/png';
  const dataUrl = `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
  void webview.postMessage({ type: 'ui/generatedImage', payload: { filePath, dataUrl } });
}

async function applySnippetFast(daemon: DaemonClient | undefined, code: string): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const root = getWorkspaceRoot();
  if (!daemon || !editor || !root || editor.document.uri.scheme !== 'file') {
    await applyCodeToActiveEditor(code);
    return;
  }
  try {
    await daemon.request('edit/apply', {
      workspace_root: root,
      file_path: vscode.workspace.asRelativePath(editor.document.uri),
      snippet: code,
    });
    vscode.window.showInformationMessage('Applied snippet with Fast Apply.');
  } catch (err) {
    await applyCodeToActiveEditor(code);
    console.debug('[T-Nexus] Fast Apply fallback:', err);
  }
}
