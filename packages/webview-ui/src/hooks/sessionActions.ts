import React from 'react';
import { postToExtension } from '../services/vscode';
import { ChatMessage, ContextAttachment, SessionMode } from '../types';
import {
  buildCompactedMessages,
  formatSessionMarkdown,
  markApprovalDecision,
} from './sessionEvents';

export interface ActionDeps {
  indexing: boolean;
  busy: boolean;
  mode: SessionMode;
  sessionId: string;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  useCodebase: boolean;
  autoRun: boolean;
  activeReqIdRef: React.MutableRefObject<string | null>;
  setIndexing: React.Dispatch<React.SetStateAction<boolean>>;
  setIndexLabel: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function createSessionActions(d: ActionDeps) {
  return {
    triggerReindex: () => {
      if (!d.indexing) {
        d.setIndexing(true);
        d.setIndexLabel('Indexing...');
        postToExtension('index/build');
      }
    },
    restoreCheckpoint: (checkpointId: string) =>
      postToExtension('checkpoint/restore', { checkpointId }),
    resolveApproval: (approvalId: string, approved: boolean) => {
      postToExtension('agent/approve', { approvalId, approved });
      d.setMessages((prev) => markApprovalDecision(prev, approvalId, approved));
    },
    cancelActiveRequest: () => {
      if (d.activeReqIdRef.current) {
        postToExtension('request/cancel', { requestId: d.activeReqIdRef.current });
      }
    },
    addFileAttachment: (filePath: string) => {
      const kind = resolveAttachmentKind(filePath);
      d.setAttachments((prev) =>
        prev.some((a) => a.kind === kind && a.filePath === filePath)
          ? prev
          : [...prev, { id: `${kind}-${Date.now()}-${filePath}`, kind, filePath }]
      );
    },
    addImageAttachment: (name: string, dataUrl: string) => {
      d.setAttachments((prev) =>
        prev.filter((a) => a.kind === 'image').length >= 4
          ? prev
          : [...prev, { id: `img-${Date.now()}-${name}`, kind: 'image', filePath: name, dataUrl }]
      );
    },
    removeAttachment: (id: string) => d.setAttachments((prev) => prev.filter((a) => a.id !== id)),
    startNewSession: () => {
      if (d.activeReqIdRef.current) {
        postToExtension('request/cancel', { requestId: d.activeReqIdRef.current });
      }
      d.setSessionId(`session-${Date.now()}`);
      d.setMessages([]);
      d.setAttachments([]);
      d.setBusy(false);
      d.activeReqIdRef.current = null;
      d.setHistoryOpen(false);
    },
    loadSession: (id: string) => postToExtension('sessions/load', { sessionId: id }),
    deleteSession: (id: string) => postToExtension('sessions/delete', { sessionId: id }),
    compactSession: () => {
      if (!d.busy && d.messages.length >= 4) {
        d.setMessages((prev) => buildCompactedMessages(prev));
      }
    },
    editMessage: (messageId: string, nextContent: string) =>
      editAndResendMessage(d, messageId, nextContent),
    retryMessage: (messageId: string) => retryAssistantMessage(d, messageId),
    forkMessage: (messageId: string) => forkFromMessage(d, messageId),
    exportMarkdown: async (): Promise<boolean> => {
      const md = formatSessionMarkdown(d.messages);
      if (!md) {
        return false;
      }
      await navigator.clipboard.writeText(md);
      return true;
    },
    sendPrompt: (text: string) => sendUserPrompt(d, text),
  };
}

function runHistoryTurn(
  d: ActionDeps,
  nextHistory: ChatMessage[],
  attachments: ContextAttachment[]
): void {
  const requestId = `req-${Date.now()}`;
  d.setMessages([...nextHistory, createAssistantMessage(requestId)]);
  d.setAttachments([]);
  d.setBusy(true);
  d.activeReqIdRef.current = requestId;
  dispatchPrompt(
    d.mode,
    d.sessionId,
    requestId,
    nextHistory,
    attachments,
    d.useCodebase,
    d.autoRun
  );
}

function sendUserPrompt(d: ActionDeps, text: string): void {
  const trimmed = text.trim();
  const currentAttachments = [...d.attachments];
  const images = currentAttachments
    .filter((a) => a.kind === 'image' && a.dataUrl)
    .map((a) => a.dataUrl as string);
  if ((!trimmed && images.length === 0) || d.busy) {
    return;
  }
  const nextHistory: ChatMessage[] = [
    ...d.messages,
    {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed || 'Inspect the attached image(s).',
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
  if (d.busy) {
    return;
  }
  const idx = d.messages.findIndex((m) => m.id === messageId && m.role === 'assistant');
  if (idx <= 0) {
    return;
  }
  const prefix = d.messages.slice(0, idx);
  const lastUser = [...prefix].reverse().find((m) => m.role === 'user');
  if (!lastUser) {
    return;
  }
  runHistoryTurn(d, prefix, lastUser.attachments ?? []);
}

function forkFromMessage(d: ActionDeps, messageId: string): void {
  if (d.busy) {
    return;
  }
  const idx = d.messages.findIndex((m) => m.id === messageId);
  if (idx < 0) {
    return;
  }
  d.setSessionId(`session-${Date.now()}`);
  d.setMessages(d.messages.slice(0, idx + 1));
  d.setAttachments([]);
  d.setHistoryOpen(false);
}

function resolveAttachmentKind(filePath: string): ContextAttachment['kind'] {
  if (filePath === 'diagnostics' || filePath === 'git' || filePath === 'symbols') {
    return filePath;
  }
  if (filePath === 'rules' || filePath === 'terminal') {
    return filePath;
  }
  if (filePath.startsWith('doc:')) {
    return 'doc';
  }
  return filePath.startsWith('notepad:') ? 'notepad' : 'file';
}

function createAssistantMessage(requestId: string): ChatMessage {
  return {
    id: requestId,
    role: 'assistant',
    content: '',
    streaming: true,
    tools: [],
    checkpoints: [],
  };
}

function dispatchPrompt(
  mode: SessionMode,
  sessionId: string,
  requestId: string,
  history: ChatMessage[],
  attachments: ContextAttachment[],
  useCodebaseContext: boolean,
  autoRun: boolean
): void {
  const serialized = history
    .filter((m) => !(m.role === 'assistant' && !m.content.trim() && m.error))
    .map((m) => ({ role: m.role, content: m.content, ...(m.images ? { images: m.images } : {}) }));
  if (mode === 'agent' || mode === 'plan' || mode === 'debug') {
    postToExtension('agent/run', {
      sessionId,
      requestId,
      messages: serialized,
      attachments,
      planOnly: mode === 'plan',
      debugMode: mode === 'debug',
      autoRun,
    });
  } else {
    postToExtension('chat/send', {
      sessionId,
      requestId,
      messages: serialized,
      attachments,
      useCodebaseContext,
    });
  }
}
