import * as fs from 'fs';
import type {
  AgentApprovalParams,
  AgentApprovalResult,
  AgentEvent,
  ChatChunkEvent,
  ChatMessage as ProtocolChatMessage,
  CheckpointRestoreParams,
  CheckpointRestoreResult,
  IndexBuildParams,
  IndexStats,
  RequestCancelParams,
  RequestCancelResult,
} from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { applyRuntimeConfig, getLlmConfig, getUiLanguage, getWorkspaceRoot } from './config';
import { runAgentRequest, runChatRequest } from './chatRun';
import {
  captureActiveSelection,
  replyDiagnosticsIfRequested,
  SelectionSnippet,
} from './contextBridge';
import { DaemonClient } from './daemonClient';
import { decorateFileHunks } from './hunkReview';
import { extractAndStoreMemories } from './memoryExtract';
import { SavedSession, SessionStore } from './sessionStore';
import { recordUsage } from './usageLog';
import { recoverInterruptedTabs } from './tabRecover';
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
    askOnly?: boolean;
    manualMode?: boolean;
    autoRun?: boolean;
    questionId?: string;
    answer?: string;
    message?: string;
    approvalId?: string;
    approved?: boolean;
    query?: string;
    code?: string;
    filePath?: string;
    model?: string;
    session?: SavedSession;
    maxMode?: boolean;
    reasoning?: string;
    customPrompt?: string;
    pinnedSkill?: string;
    command?: string;
  };
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 't-nexus.chatView';
  private view?: vscode.WebviewView;
  private readonly inflight = new Set<string>();
  public onAgentStart?: (prompt: string) => void;
  public onAgentIdle?: () => void;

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
      if (method === 'chat/chunk' && (params as ChatChunkEvent).done) {
        this.inflight.delete((params as ChatChunkEvent).request_id);
      }
      this.handleAgentSideEffects(method, params);
    });
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('tnexus.ui.language')) {
        void this.view?.webview.postMessage({
          type: 'config/language',
          payload: { language: getUiLanguage() },
        });
      }
    });
    this.daemon.on('exit', () => {
      this.view?.webview.postMessage({ type: 'ui/daemonRestarted', payload: {} });
      vscode.window.showWarningMessage('T-Nexus daemon restarted. Retry the interrupted turn.');
    });
  }

  public postIndexStats(stats: IndexStats): void {
    void this.view?.webview.postMessage({ type: 'index/status', payload: stats });
  }

  public postUi(type: string, payload?: Record<string, unknown>): void {
    void this.view?.webview.postMessage({ type, payload: payload ?? {} });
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
    if (msg.type === 'tabs/load') {
      const loaded = this.sessions.loadTabs();
      const tabs = Array.isArray(loaded.tabs) ? loaded.tabs : [];
      const recovered = recoverInterruptedTabs(
        tabs as Array<Record<string, unknown>>,
        this.inflight
      );
      void this.sessions.saveTabs(recovered, loaded.activeId);
      webview.postMessage({
        type: 'tabs/restored',
        payload: { tabs: recovered, activeId: loaded.activeId },
      });
      return;
    }
    if (await this.sessions.handleWebviewMessage(webview, msg.type, msg.payload)) {
      if (msg.type === 'sessions/save' && msg.payload?.session?.messages) {
        void extractAndStoreMemories(this.daemon, msg.payload.session.messages);
      }
      return;
    }
    if (await handleUtilityWebviewMessage(webview, msg.type, msg.payload, this.daemon)) {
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
      await this.daemon.request<AgentApprovalResult>('agent/approve', {
        approval_id: msg.payload.approvalId,
        approved: Boolean(msg.payload.approved),
      } as AgentApprovalParams);
    } else if (msg.type === 'agent/steer' && msg.payload?.requestId && msg.payload.message) {
      await this.daemon.request('agent/steer', {
        request_id: msg.payload.requestId,
        message: msg.payload.message,
      });
    } else if (msg.type === 'agent/answer' && msg.payload?.questionId) {
      await this.daemon.request('agent/answer', {
        question_id: msg.payload.questionId,
        answer: msg.payload.answer ?? '',
      });
    } else if (msg.type === 'chat/compact') {
      await this.handleCompact(webview, msg.payload);
    } else if (msg.type === 'checkpoint/keep' && msg.payload?.checkpointId) {
      await this.sessions.keepCheckpoint(msg.payload.checkpointId);
    } else if (msg.type === 'config/runtime') {
      await applyRuntimeConfig(msg.payload);
    } else if (msg.type === 'config/allowCommand' && msg.payload?.command) {
      await allowCommand(msg.payload.command);
    }
  }

  private handleAgentSideEffects(method: string, params: unknown): void {
    if (method !== 'agent/event') {
      return;
    }
    const ev = (params as AgentEvent).event;
    if (ev.kind === 'checkpoint_created' && ev.file_path) {
      void decorateFileHunks(this.daemon, ev.checkpoint_id, ev.file_path);
    }
    if (ev.kind === 'usage') {
      recordUsage('agent', ev.prompt_tokens, ev.completion_tokens);
    }
    if (ev.kind === 'done' && this.view && !this.view.visible) {
      void vscode.window.showInformationMessage('T-Nexus Agent finished.');
    }
    if (ev.kind === 'done' || ev.kind === 'error') {
      const requestId = String((params as AgentEvent).request_id || '');
      if (requestId) {
        this.inflight.delete(requestId);
      }
    }
    if (ev.kind === 'done') {
      this.onAgentIdle?.();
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
    const lastUser =
      [...(p.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';
    if (requestId) {
      this.inflight.add(requestId);
    }
    this.onAgentStart?.(lastUser);
    try {
      await runAgentRequest(this.daemon, workspaceRoot, { ...p, sessionId, requestId });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.inflight.delete(requestId);
      this.onAgentIdle?.();
      this.emitAgentError(webview, sessionId, requestId, message);
    }
  }

  private emitAgentError(
    webview: vscode.Webview,
    sessionId: string,
    requestId: string,
    message: string
  ): void {
    const base = { session_id: sessionId, request_id: requestId };
    webview.postMessage({
      type: 'agent/event',
      payload: { ...base, event: { kind: 'error', message } } as AgentEvent,
    });
    webview.postMessage({
      type: 'agent/event',
      payload: { ...base, event: { kind: 'done' } } as AgentEvent,
    });
  }

  private async handleChatSend(
    webview: vscode.Webview,
    workspaceRoot: string | null,
    payload: IncomingWebviewMessage['payload']
  ): Promise<void> {
    const sessionId = payload?.sessionId ?? '';
    const requestId = payload?.requestId ?? '';
    if (requestId) {
      this.inflight.add(requestId);
    }
    try {
      await runChatRequest(this.daemon, workspaceRoot, {
        ...payload,
        sessionId,
        requestId,
      });
    } catch (err) {
      this.inflight.delete(requestId);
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

  private async handleCompact(
    webview: vscode.Webview,
    payload: IncomingWebviewMessage['payload']
  ): Promise<void> {
    try {
      const res = await this.daemon.request<{ summary: string }>('chat/compact', {
        messages: payload?.messages ?? [],
        config: getLlmConfig(),
      });
      webview.postMessage({ type: 'chat/compactResult', payload: res });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'chat/compactResult', payload: { summary: message } });
    }
  }

  private async handleRequestCancel(requestId?: string): Promise<void> {
    if (!requestId) {
      return;
    }
    try {
      await this.daemon.request<RequestCancelResult>('request/cancel', {
        request_id: requestId,
      } as RequestCancelParams);
    } catch (err) {
      vscode.window.showErrorMessage(
        `Cancel request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}

async function allowCommand(command: string): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const current = cfg.get<string[]>('agent.allowCommands', []);
  const token = command.trim().split(/\s+/)[0] ?? command;
  if (!current.includes(token)) {
    await cfg.update('agent.allowCommands', [...current, token], vscode.ConfigurationTarget.Global);
  }
}
