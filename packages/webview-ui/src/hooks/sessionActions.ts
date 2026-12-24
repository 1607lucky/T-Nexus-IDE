import React from 'react';
import { createAttachmentId, createMessageId, createRequestId, createSessionId } from '../ids';
import { postToHost } from '../services/host';
import { finalizeStreamingMessages } from './finalizeMessage';
import { serializeHistory } from './serializeHistory';
import { ChatMessage, ContextAttachment, PermissionMode, SessionMode } from '../types';
import { extractTypedMentions, mentionKind } from '../mentions';
import { formatSessionMarkdown, markApprovalDecision } from './sessionFormatters';

export { serializeHistory };

export interface ActionDeps {
  indexing: boolean;
  busy: boolean;
  mode: SessionMode;
  sessionId: string;
  targetPath?: string;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  autoRun: boolean;
  permissionMode?: PermissionMode;
  maxMode?: boolean;
  reasoning?: string;
  customPrompt?: string;
  pinnedSkill?: string;
  activeReqIdRef: React.MutableRefObject<string | null>;
  setIndexing: React.Dispatch<React.SetStateAction<boolean>>;
  setIndexLabel: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setMode: React.Dispatch<React.SetStateAction<SessionMode>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function createSessionActions(d: ActionDeps) {
  return {
    triggerReindex: () => {
      if (!d.indexing) {
        d.setIndexing(true);
        d.setIndexLabel('Indexing...');
        postToHost('index/build');
      }
    },
    restoreCheckpoint: (checkpointId: string) => postToHost('checkpoint/restore', { checkpointId }),
    resolveApproval: (
      approvalId: string,
      approved: boolean,
      reason?: string,
      managedRetry?: boolean
    ) => {
      postToHost('agent/approve', { approvalId, approved, reason, managedRetry });
      d.setMessages((prev) => markApprovalDecision(prev, approvalId, approved));
    },
    cancelActiveRequest: (reason?: string) => {
      const reqId = d.activeReqIdRef.current;
      if (reqId) {
        postToHost('request/cancel', { requestId: reqId });
      }
      d.setBusy(false);
      d.activeReqIdRef.current = null;
      const finishedAt = Date.now();
      const errorText = reason || '已手动停止，该轮回复未完成。';
      d.setMessages((prev) =>
        finalizeStreamingMessages(prev, finishedAt, errorText, reqId ? new Set([reqId]) : undefined)
      );
    },
    addFileAttachment: (filePath: string, content?: string) => {
      const kind = content !== undefined ? 'file' : resolveAttachmentKind(filePath);
      d.setAttachments((prev) => {
        const nextItem = {
          id: createAttachmentId(),
          kind,
          filePath,
          ...(content !== undefined ? { content } : {}),
        };
        const idx = prev.findIndex((a) => a.kind === kind && a.filePath === filePath);
        if (idx >= 0) {
          return content !== undefined ? prev.map((a, i) => (i === idx ? nextItem : a)) : prev;
        }
        return [...prev, nextItem];
      });
    },
    addPasteAttachment: (content: string) => {
      d.setAttachments((prev) => [
        ...prev,
        {
          id: createAttachmentId(),
          kind: 'snippet',
          filePath: 'clipboard',
          content: content.slice(0, 16_000),
        },
      ]);
    },
    addImageAttachment: (name: string, dataUrl: string) => {
      d.setAttachments((prev) =>
        prev.filter((a) => a.kind === 'image').length >= 4
          ? prev
          : [...prev, { id: createAttachmentId(), kind: 'image', filePath: name, dataUrl }]
      );
    },
    removeAttachment: (id: string) => d.setAttachments((prev) => prev.filter((a) => a.id !== id)),
    startNewSession: () => {
      if (d.activeReqIdRef.current) {
        postToHost('request/cancel', { requestId: d.activeReqIdRef.current });
      }
      d.setSessionId(createSessionId());
      d.setMessages([]);
      d.setAttachments([]);
      d.setBusy(false);
      d.activeReqIdRef.current = null;
      d.setHistoryOpen(false);
    },
    loadSession: (id: string) => postToHost('sessions/load', { sessionId: id }),
    deleteSession: (id: string) => postToHost('sessions/delete', { sessionId: id }),
    compactSession: () => {
      if (!d.busy && d.messages.length >= 4) {
        postToHost('chat/compact', {
          messages: serializeHistory(d.messages),
        });
      }
    },
    answerQuestion: (questionId: string, answer: string) => {
      postToHost('agent/answer', { questionId, answer });
      d.setMessages((prev) =>
        prev.map((m) => ({
          ...m,
          questions: m.questions?.map((q) => (q.questionId === questionId ? { ...q, answer } : q)),
        }))
      );
    },
    keepCheckpoint: (checkpointId: string) => {
      postToHost('checkpoint/keep', { checkpointId });
      d.setMessages((prev) =>
        prev.map((m) => ({
          ...m,
          checkpoints: m.checkpoints?.map((cp) =>
            cp.checkpointId === checkpointId ? { ...cp, kept: true } : cp
          ),
        }))
      );
    },
    buildPlan: (markdown: string) => {
      d.setMode('agent');
      postToHost('ui/setMode', { mode: 'agent' });
      sendUserPrompt({ ...d, mode: 'agent' }, `Build this approved plan:\n\n${markdown}`);
    },
    editMessage: (messageId: string, nextContent: string) =>
      editAndResendMessage(d, messageId, nextContent),
    recallMessage: (messageId: string) => recallUserMessage(d, messageId),
    retryMessage: (messageId: string) => retryAssistantMessage(d, messageId),
    continueMessage: (messageId: string) => continueAssistantMessage(d, messageId),
    forkMessage: (messageId: string) => forkFromMessage(d, messageId),
    exportMarkdown: async (): Promise<boolean> => {
      const md = formatSessionMarkdown(d.messages);
      if (!md) {
        return false;
      }
      await navigator.clipboard.writeText(md);
      return true;
    },
    sendPrompt: (text: string, attachments?: ContextAttachment[]) =>
      sendUserPrompt(d, text, attachments),
    steerPrompt: (text: string) => {
      const requestId = d.activeReqIdRef.current;
      if (requestId && text.trim()) {
        postToHost('agent/steer', { requestId, message: text.trim() });
      }
    },
  };
}

function runHistoryTurn(
  d: ActionDeps,
  nextHistory: ChatMessage[],
  attachments: ContextAttachment[]
): void {
  const requestId = createRequestId();
  d.setMessages([...nextHistory, createAssistantMessage(requestId)]);
  d.setAttachments([]);
  d.setBusy(true);
  d.activeReqIdRef.current = requestId;
  dispatchPrompt(
    d.mode,
    d.sessionId,
    d.targetPath,
    requestId,
    nextHistory,
    attachments,
    d.autoRun,
    d.permissionMode,
    d.maxMode,
    d.reasoning,
    d.customPrompt,
    d.pinnedSkill
  );
}

function sendUserPrompt(d: ActionDeps, text: string, queued?: ContextAttachment[]): void {
  const trimmed = text.trim();
  const currentAttachments = [...(queued ?? d.attachments)];
  for (const token of extractTypedMentions(trimmed)) {
    const filePath = mentionKind(token);
    if (!currentAttachments.some((a) => a.filePath === filePath)) {
      currentAttachments.push({
        id: `typed-${filePath}`,
        kind: resolveAttachmentKind(filePath),
        filePath,
      });
    }
  }
  const images = currentAttachments
    .filter((a) => a.kind === 'image' && a.dataUrl)
    .map((a) => a.dataUrl as string);
  const hasContent = currentAttachments.some((a) => Boolean(a.content));
  if (!trimmed && images.length === 0 && !hasContent) {
    return;
  }
  const nextHistory: ChatMessage[] = [
    ...d.messages,
    {
      id: createMessageId(),
      role: 'user',
      content:
        trimmed || (hasContent ? '请查看附加的文件内容。' : 'Inspect the attached image(s).'),
      attachments: currentAttachments,
      images: images.length > 0 ? images : undefined,
    },
  ];
  runHistoryTurn(d, nextHistory, currentAttachments);
}

function editAndResendMessage(d: ActionDeps, messageId: string, nextContent: string): void {
  const trimmed = nextContent.trim();
  if (!trimmed || d.busy) {
    return;
  }
  const idx = d.messages.findIndex((m) => m.id === messageId && m.role === 'user');
  if (idx < 0) {
    return;
  }
  const target = d.messages[idx];
  const updated: ChatMessage = { ...target, content: trimmed };
  runHistoryTurn(d, [...d.messages.slice(0, idx), updated], target.attachments ?? []);
}

function retryAssistantMessage(d: ActionDeps, messageId: string): void {
  if (d.busy) return;
  const idx = d.messages.findIndex((m) => m.id === messageId && m.role === 'assistant');
  if (idx <= 0) return;
  const prefix = d.messages.slice(0, idx);
  const lastUser = [...prefix].reverse().find((m) => m.role === 'user');
  if (!lastUser) return;
  runHistoryTurn(d, prefix, lastUser.attachments ?? []);
}

function continueAssistantMessage(d: ActionDeps, messageId: string): void {
  if (d.busy) return;
  const idx = d.messages.findIndex((m) => m.id === messageId && m.role === 'assistant');
  if (idx < 0) return;
  const prefix = d.messages
    .slice(0, idx + 1)
    .map((m, i) => (i === idx ? { ...m, error: undefined } : m));
  const followUp: ChatMessage = {
    id: createMessageId(),
    role: 'user',
    content: '请基于上面已完成的结果继续完成剩余任务。',
  };
  runHistoryTurn(d, [...prefix, followUp], []);
}

function forkFromMessage(d: ActionDeps, messageId: string): void {
  if (d.busy) {
    return;
  }
  const idx = d.messages.findIndex((m) => m.id === messageId);
  if (idx < 0) {
    return;
  }
  d.setSessionId(createSessionId());
  d.setMessages(d.messages.slice(0, idx + 1));
  d.setAttachments([]);
  d.setHistoryOpen(false);
}

function resolveAttachmentKind(filePath: string): ContextAttachment['kind'] {
  if (filePath === 'diagnostics' || filePath === 'git' || filePath === 'symbols') {
    return filePath;
  }
  if (
    filePath === 'rules' ||
    filePath === 'terminal' ||
    filePath === 'web' ||
    filePath === 'browser' ||
    filePath === 'codebase' ||
    filePath === 'blame'
  ) {
    return filePath;
  }
  if (filePath.startsWith('past:')) {
    return 'pastChat';
  }
  if (filePath === 'git:commit' || filePath === 'git:branch') {
    return 'file';
  }
  if (filePath.endsWith('/')) {
    return 'folder';
  }
  if (filePath.startsWith('doc:')) {
    return 'doc';
  }
  return filePath.startsWith('notepad:') ? 'notepad' : 'file';
}

function createAssistantMessage(requestId: string): ChatMessage {
  const now = Date.now();
  return {
    id: requestId,
    role: 'assistant',
    content: '',
    streaming: true,
    startedAt: now,
    lastActivityAt: now,
    tools: [],
    checkpoints: [],
  };
}

function dispatchPrompt(
  mode: SessionMode,
  sessionId: string,
  targetPath: string | undefined,
  requestId: string,
  history: ChatMessage[],
  attachments: ContextAttachment[],
  autoRun: boolean,
  permissionMode?: PermissionMode,
  maxMode?: boolean,
  reasoning?: string,
  customPrompt?: string,
  pinnedSkill?: string
): void {
  postToHost('config/runtime', { maxMode, reasoning });
  const serialized = serializeHistory(history);
  postToHost('agent/run', {
    sessionId,
    targetPath: targetPath ?? null,
    requestId,
    messages: serialized,
    attachments,
    planOnly: mode === 'plan',
    debugMode: mode === 'debug',
    askOnly: mode === 'ask' || mode === 'chat',
    manualMode: mode === 'manual',
    autoRun,
    permissionMode,
    customPrompt: mode === 'custom' ? customPrompt : undefined,
    pinnedSkill: pinnedSkill || undefined,
  });
}

function recallUserMessage(d: ActionDeps, messageId: string): void {
  const idx = d.messages.findIndex((m) => m.id === messageId && m.role === 'user');
  if (idx < 0) return;
  if (d.activeReqIdRef.current) {
    postToHost('request/cancel', { requestId: d.activeReqIdRef.current });
    d.activeReqIdRef.current = null;
    d.setBusy(false);
  }
  const target = d.messages[idx];
  const baseAttachments = target.attachments ?? [];
  const existingDataUrls = new Set(baseAttachments.map((a) => a.dataUrl).filter(Boolean));
  const imgs = (target.images ?? [])
    .filter((dataUrl) => !existingDataUrls.has(dataUrl))
    .map((dataUrl, i) => ({
      id: createAttachmentId(),
      kind: 'image' as const,
      filePath: `image-${i + 1}.png`,
      dataUrl,
    }));
  d.setMessages(d.messages.slice(0, idx));
  d.setAttachments([...baseAttachments, ...imgs]);
  window.dispatchEvent(
    new CustomEvent('tnexus-recall-draft', { detail: { text: target.content } })
  );
}
