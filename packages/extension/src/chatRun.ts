import type {
  AcceptedRequestResult,
  AgentRunParams,
  ChatMessage as ProtocolChatMessage,
  ChatSendParams,
} from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig, getWorkspaceFolders } from './config';
import { prependAttachments, SelectionSnippet } from './contextBridge';
import { DaemonClient } from './daemonClient';
import { persistGoal, readActiveGoal } from './localProduct';

export interface ChatRunPayload {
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
  customPrompt?: string;
  pinnedSkill?: string;
}

export async function syncEditorBuffers(daemon: DaemonClient): Promise<void> {
  const files: Record<string, string> = {};
  for (const doc of vscode.workspace.textDocuments) {
    if (doc.uri.scheme !== 'file' || !doc.isDirty) {
      continue;
    }
    files[vscode.workspace.asRelativePath(doc.uri)] = doc.getText();
  }
  try {
    await daemon.request('editor/syncBuffers', { files });
  } catch (err) {
    console.debug('[T-Nexus] Buffer sync skipped:', err);
  }
}

export async function runAgentRequest(
  daemon: DaemonClient,
  workspaceRoot: string,
  payload: ChatRunPayload
): Promise<void> {
  await syncEditorBuffers(daemon);
  const messages = await prependAttachments(
    workspaceRoot,
    payload.messages ?? [],
    payload.attachments ?? []
  );
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  if (/^\/goal\b/i.test(lastUser.trim())) {
    persistGoal(lastUser.replace(/^\/goal\s*/i, ''));
  }
  const goal = readActiveGoal();
  const custom = [payload.customPrompt, goal ? `Active goal:\n${goal}` : '']
    .filter((s) => s && s.trim())
    .join('\n\n');
  const cfg = vscode.workspace.getConfiguration('tnexus');
  const params: AgentRunParams = {
    session_id: payload.sessionId ?? '',
    request_id: payload.requestId ?? '',
    workspace_root: workspaceRoot,
    workspace_roots: getWorkspaceFolders().map((f) => f.path),
    messages,
    config: getLlmConfig({
      task: payload.askOnly ? 'ask' : 'agent',
      images: messages.some((m) => (m.images?.length ?? 0) > 0),
      prompt: lastUser,
    }),
    max_steps: cfg.get<number>('agent.maxSteps', 200),
    plan_only: Boolean(payload.planOnly),
    debug_mode: Boolean(payload.debugMode),
    ask_only: Boolean(payload.askOnly),
    manual_mode: Boolean(payload.manualMode),
    auto_run: payload.autoRun ?? cfg.get<boolean>('agent.autoRun', false),
    allow_commands: cfg.get<string[]>('agent.allowCommands', []),
    deny_commands: cfg.get<string[]>('agent.denyCommands', []),
    privacy_mode: cfg.get<boolean>('privacy.mode', true),
    custom_prompt: custom || undefined,
    pinned_skill: payload.pinnedSkill,
  };
  await daemon.request<AcceptedRequestResult>('agent/run', params);
}

export async function runChatRequest(
  daemon: DaemonClient,
  workspaceRoot: string | null,
  payload: ChatRunPayload
): Promise<void> {
  const messages = await prependAttachments(
    workspaceRoot,
    payload.messages ?? [],
    payload.attachments ?? []
  );
  const params: ChatSendParams = {
    session_id: payload.sessionId ?? '',
    request_id: payload.requestId ?? '',
    messages,
    config: getLlmConfig({
      task: 'chat',
      images: messages.some((m) => (m.images?.length ?? 0) > 0),
      prompt: [...messages].reverse().find((m) => m.role === 'user')?.content ?? '',
    }),
    workspace_root: workspaceRoot ?? undefined,
    use_codebase_context: Boolean(payload.useCodebaseContext),
  };
  await daemon.request<AcceptedRequestResult>('chat/send', params);
}
