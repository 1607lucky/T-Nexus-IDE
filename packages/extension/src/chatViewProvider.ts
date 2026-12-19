import * as fs from 'fs';
import type {
  AcceptedRequestResult,
  AgentApprovalParams,
  AgentApprovalResult,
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
import { getLlmConfig, getUiLanguage, getWorkspaceFolders, getWorkspaceRoot } from './config';
import {
  captureActiveSelection,
  prependAttachments,
  replyDiagnosticsIfRequested,
  SelectionSnippet,
} from './contextBridge';
import { DaemonClient } from './daemonClient';
import { SavedSession, SessionStore } from './sessionStore';
import { handleUtilityWebviewMessage } from './utilityMessages';
import { buildWebviewHtml } from './webviewHtml';

interface IncomingWebviewMessage {
  type: string;
  payload?: {
    checkpointId?: string;
    sessionId?: string;
    requestId?: string;
    messages?: ProtocolChatMessage[];
    attachments?: SelectionSnippet[];
    useCodebaseContext?: boolean;
    planOnly?: boolean;
    debugMode?: boolean;
    autoRun?: boolean;
    approvalId?: string;
    approved?: boolean;
    query?: string;
    code?: string;
    filePath?: string;
    model?: string;
    session?: SavedSession;
  };
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 't-nexus.chatView';
  private view?: vscode.WebviewView;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly daemon: DaemonClient,
    private readonly sessions: SessionStore
  ) {
    this.daemon.on('notification', (method: string, params: unknown) => {
      if (replyDiagnosticsIfRequested(this.daemon, method, params)) {
        return;
      }
      if (method !== 'chat/chunk' && method !== 'agent/event') {
        return;
      }
      this.view?.webview.postMessage({ type: method, payload: params });
    });
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('tnexus.ui.language')) {
        void this.view?.webview.postMessage({
          type: 'config/language',
          payload: { language: getUiLanguage() },
        });
      }
    });
  }

  public postIndexStats(stats: IndexStats): void {
    void this.view?.webview.postMessage({ type: 'index/status', payload: stats });
  }

  public async focusChatView(extraAttachment?: SelectionSnippet): Promise<void> {
    const snippet = extraAttachment ?? captureActiveSelection();
    await vscode.commands.executeCommand('t-nexus.chatView.focus');
    setTimeout(() => {
      if (snippet) {
        void this.view?.webview.postMessage({ type: 'context/addSnippet', payload: snippet });
      }
      void this.view?.webview.postMessage({ type: 'ui/focusInput' });
    }, 100);
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    const webviewDist = this.resolveWebviewDist();

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri, webviewDist],
    };

    webviewView.webview.html = buildWebviewHtml(webviewView.webview, webviewDist);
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
    if (await this.sessions.handleWebviewMessage(webview, msg.type, msg.payload)) {
      return;
    }
    if (await handleUtilityWebviewMessage(webview, msg.type, msg.payload)) {
      return;
    }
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
    } else if (msg.type === 'agent/approve' && msg.payload?.approvalId) {
      const params: AgentApprovalParams = {
        approval_id: msg.payload.approvalId,
        approved: Boolean(msg.payload.approved),
      };
      await this.daemon.request<AgentApprovalResult>('agent/approve', params);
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
    const p = payload ?? {};
    const sessionId = p.sessionId ?? '';
    const requestId = p.requestId ?? '';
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
      const messages = await prependAttachments(
        workspaceRoot,
        p.messages ?? [],
        p.attachments ?? []
      );
      const defaultAutoRun = vscode.workspace
        .getConfiguration('tnexus')
        .get<boolean>('agent.autoRun', false);
      const params: AgentRunParams = {
        session_id: sessionId,
        request_id: requestId,
        workspace_root: workspaceRoot,
        workspace_roots: getWorkspaceFolders().map((f) => f.path),
        messages,
        config: getLlmConfig(),
        max_steps: 12,
        plan_only: Boolean(p.planOnly),
        debug_mode: Boolean(p.debugMode),
        auto_run: p.autoRun ?? defaultAutoRun,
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
      const messages = await prependAttachments(
        workspaceRoot,
        payload?.messages ?? [],
        payload?.attachments ?? []
      );
      const params: ChatSendParams = {
        session_id: sessionId,
        request_id: requestId,
        messages,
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
}
