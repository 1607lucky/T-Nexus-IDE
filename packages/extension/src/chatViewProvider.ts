import * as fs from 'fs';
import * as path from 'path';
import type {
  AcceptedRequestResult,
  AgentEvent,
  AgentRunParams,
  ChatChunkEvent,
  ChatMessage as ProtocolChatMessage,
  ChatSendParams,
  CheckpointRestoreParams,
  CheckpointRestoreResult,
  IndexBuildParams,
  IndexStats,
  RequestCancelParams,
  RequestCancelResult,
} from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig, getWorkspaceRoot } from './config';
import { DaemonClient } from './daemonClient';

interface IncomingWebviewMessage {
  type: string;
  payload?: {
    checkpointId?: string;
    sessionId?: string;
    requestId?: string;
    messages?: ProtocolChatMessage[];
    useCodebaseContext?: boolean;
  };
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 't-nexus.chatView';
  private view?: vscode.WebviewView;
  private panel?: vscode.WebviewPanel;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly daemon: DaemonClient
  ) {
    this.daemon.on('notification', (method: string, params: unknown) => {
      if (method !== 'chat/chunk' && method !== 'agent/event') {
        return;
      }
      const msg = { type: method, payload: params };
      this.view?.webview.postMessage(msg);
      this.panel?.webview.postMessage(msg);
    });
  }

  public openInRightPanel(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside);
      void this.panel.webview.postMessage({ type: 'ui/focusInput' });
      return;
    }

    const webviewDist = this.resolveWebviewDist();
    const panel = vscode.window.createWebviewPanel(
      't-nexus.chatPanel',
      'T-Nexus IDE',
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri, webviewDist],
      }
    );
    panel.webview.html = this.getHtml(panel.webview, webviewDist);
    panel.webview.onDidReceiveMessage((msg: IncomingWebviewMessage) => {
      void this.handleMessage(panel.webview, msg);
    });
    panel.onDidDispose(() => {
      this.panel = undefined;
    });
    this.panel = panel;
    setTimeout(() => {
      void panel.webview.postMessage({ type: 'ui/focusInput' });
    }, 120);
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    const webviewDist = this.resolveWebviewDist();

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri, webviewDist],
    };

    webviewView.webview.html = this.getHtml(webviewView.webview, webviewDist);
    webviewView.webview.onDidReceiveMessage((msg: IncomingWebviewMessage) => {
      void this.handleMessage(webviewView.webview, msg);
    });
  }

  private resolveWebviewDist(): vscode.Uri {
    const bundledDist = vscode.Uri.joinPath(this.extensionUri, 'webview-dist');
    const devDist = vscode.Uri.joinPath(this.extensionUri, '..', 'webview-ui', 'dist');
    return fs.existsSync(bundledDist.fsPath) ? bundledDist : devDist;
  }

  private async handleMessage(webview: vscode.Webview, msg: IncomingWebviewMessage): Promise<void> {
    const workspaceRoot = getWorkspaceRoot();
    if (msg.type === 'index/build') {
      await this.handleIndexBuild(webview, workspaceRoot);
    } else if (msg.type === 'checkpoint/restore') {
      await this.handleCheckpointRestore(webview, workspaceRoot, msg.payload?.checkpointId);
    } else if (msg.type === 'agent/run') {
      await this.handleAgentRun(webview, workspaceRoot, msg.payload);
    } else if (msg.type === 'chat/send') {
      await this.handleChatSend(webview, workspaceRoot, msg.payload);
    } else if (msg.type === 'request/cancel') {
      await this.handleRequestCancel(msg.payload?.requestId);
    } else if (msg.type === 'settings/openTnexus') {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'tnexus.');
    } else if (msg.type === 'settings/openVscode') {
      await vscode.commands.executeCommand('workbench.action.openSettings');
    }
  }

  private async handleIndexBuild(
    webview: vscode.Webview,
    workspaceRoot: string | null
  ): Promise<void> {
    if (!workspaceRoot) {
      webview.postMessage({ type: 'index/status', payload: { error: 'No workspace folder open' } });
      return;
    }
    try {
      const params: IndexBuildParams = { workspace_root: workspaceRoot };
      const stats = await this.daemon.request<IndexStats>('index/build', params);
      webview.postMessage({ type: 'index/status', payload: stats });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'index/status', payload: { error: message } });
    }
  }

  private async handleCheckpointRestore(
    webview: vscode.Webview,
    workspaceRoot: string | null,
    checkpointId?: string
  ): Promise<void> {
    if (!workspaceRoot || !checkpointId) {
      return;
    }
    try {
      const params: CheckpointRestoreParams = {
        workspace_root: workspaceRoot,
        checkpoint_id: checkpointId,
      };
      const res = await this.daemon.request<CheckpointRestoreResult>('checkpoint/restore', params);
      vscode.window.showInformationMessage(
        `T-Nexus IDE rolled back: ${res.restored_files.join(', ')}`
      );
      webview.postMessage({
        type: 'checkpoint/restored',
        payload: { checkpointId, files: res.restored_files },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Rollback failed: ${message}`);
    }
  }

  private async handleAgentRun(
    webview: vscode.Webview,
    workspaceRoot: string | null,
    payload: IncomingWebviewMessage['payload']
  ): Promise<void> {
    const sessionId = payload?.sessionId ?? '';
    const requestId = payload?.requestId ?? '';
    if (!workspaceRoot) {
      this.emitAgentError(
        webview,
        sessionId,
        requestId,
        'Open a workspace folder to run Agent mode.'
      );
      return;
    }
    try {
      const params: AgentRunParams = {
        session_id: sessionId,
        request_id: requestId,
        workspace_root: workspaceRoot,
        messages: payload?.messages ?? [],
        config: getLlmConfig(),
        max_steps: 12,
      };
      await this.daemon.request<AcceptedRequestResult>('agent/run', params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.emitAgentError(webview, sessionId, requestId, message);
    }
  }

  private emitAgentError(
    webview: vscode.Webview,
    sessionId: string,
    requestId: string,
    message: string
  ): void {
    const errEvent: AgentEvent = {
      session_id: sessionId,
      request_id: requestId,
      event: { kind: 'error', message },
    };
    const doneEvent: AgentEvent = {
      session_id: sessionId,
      request_id: requestId,
      event: { kind: 'done' },
    };
    webview.postMessage({ type: 'agent/event', payload: errEvent });
    webview.postMessage({ type: 'agent/event', payload: doneEvent });
  }

  private async handleChatSend(
    webview: vscode.Webview,
    workspaceRoot: string | null,
    payload: IncomingWebviewMessage['payload']
  ): Promise<void> {
    const sessionId = payload?.sessionId ?? '';
    const requestId = payload?.requestId ?? '';
    try {
      const params: ChatSendParams = {
        session_id: sessionId,
        request_id: requestId,
        messages: payload?.messages ?? [],
        config: getLlmConfig(),
        workspace_root: workspaceRoot ?? undefined,
        use_codebase_context: Boolean(payload?.useCodebaseContext),
      };
      await this.daemon.request<AcceptedRequestResult>('chat/send', params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const errChunk: ChatChunkEvent = {
        session_id: sessionId,
        request_id: requestId,
        delta: '',
        done: true,
        error: message,
      };
      webview.postMessage({ type: 'chat/chunk', payload: errChunk });
    }
  }

  private async handleRequestCancel(requestId?: string): Promise<void> {
    if (!requestId) {
      return;
    }
    try {
      const params: RequestCancelParams = { request_id: requestId };
      await this.daemon.request<RequestCancelResult>('request/cancel', params);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Cancel request failed: ${message}`);
    }
  }

  private getHtml(webview: vscode.Webview, webviewDist: vscode.Uri): string {
    const scriptDiskPath = path.join(webviewDist.fsPath, 'assets', 'index.js');
    const styleDiskPath = path.join(webviewDist.fsPath, 'assets', 'index.css');

    if (!fs.existsSync(scriptDiskPath)) {
      return `<!DOCTYPE html>
      <html>
        <body style="font-family: sans-serif; padding: 16px; color: var(--vscode-foreground);">
          <h3>T-Nexus IDE</h3>
          <p>Webview UI is not built yet. Run <code>npm run build:webview</code> and reload the window.</p>
        </body>
      </html>`;
    }

    const scriptUri = webview.asWebviewUri(vscode.Uri.file(scriptDiskPath));
    const styleUri = fs.existsSync(styleDiskPath)
      ? `<link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.file(styleDiskPath))}">`
      : '';

    return `<!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource};">
        <title>T-Nexus IDE</title>
        ${styleUri}
      </head>
      <body>
        <div id="root"></div>
        <script type="module" src="${scriptUri}"></script>
      </body>
    </html>`;
  }
}
