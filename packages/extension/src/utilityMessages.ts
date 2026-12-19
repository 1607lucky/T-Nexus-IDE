import * as vscode from 'vscode';
import { openCheckpointDiff } from './checkpointDiff';
import { getModelPresets, getUiLanguage, getWorkspaceRoot, setActiveModel } from './config';
import { applyCodeToActiveEditor, findWorkspaceFiles, openWorkspaceFile } from './contextBridge';
import { openTnexusSettingsPanel } from './settingsPanel';
import { listSlashCommands } from './slashCommands';

export interface UtilityPayload {
  query?: string;
  code?: string;
  filePath?: string;
  checkpointId?: string;
  model?: string;
}

export async function handleUtilityWebviewMessage(
  webview: vscode.Webview,
  type: string,
  payload?: UtilityPayload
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
    'editor/applyCode': () => applyCodeToActiveEditor(payload?.code ?? ''),
    'editor/openFile': () => openWorkspaceFile(getWorkspaceRoot(), payload?.filePath ?? ''),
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
