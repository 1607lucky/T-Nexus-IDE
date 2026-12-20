import { useEffect, useRef } from 'react';
import { postToExtension } from '../services/vscode';
import { CheckpointBadge, SessionMode, SessionTarget } from '../types';

export interface ChatActionDetail {
  action: string;
  id?: string;
  title?: string;
  text?: string;
  mode?: SessionMode;
  target?: SessionTarget;
}

export interface ChatActionHandlers {
  selectTab: (id: string) => void;
  closeTab: (id: string) => void;
  renameTab: (id: string, title: string) => void;
  bindTarget: (target: SessionTarget) => void;
  loadSession: (id: string) => void;
  deleteSession: (id: string) => void;
  compactSession: () => void;
  exportMarkdown: () => Promise<boolean>;
  triggerReindex: () => void;
  setMode: (mode: SessionMode) => void;
  sendPrompt: (text: string) => void;
  restoreCheckpoint: (id: string) => void;
  keepCheckpoint: (id: string) => void;
  stop?: () => void;
  reviewItems: CheckpointBadge[];
}

export function useChatActionBridge(handlers: ChatActionHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<ChatActionDetail>).detail;
      if (!detail?.action) {
        return;
      }
      const h = ref.current;
      dispatchAction(detail, h);
    };
    window.addEventListener('tnexus-chat-action', onAction);
    return () => window.removeEventListener('tnexus-chat-action', onAction);
  }, []);
}

function dispatchAction(detail: ChatActionDetail, h: ChatActionHandlers): void {
  switch (detail.action) {
    case 'selectTab':
      if (detail.id) {
        h.selectTab(detail.id);
      }
      break;
    case 'closeTab':
      if (detail.id) {
        h.closeTab(detail.id);
      }
      break;
    case 'loadSession':
      if (detail.id) {
        h.loadSession(detail.id);
      }
      break;
    case 'deleteSession':
      if (detail.id) {
        h.deleteSession(detail.id);
      }
      break;
    case 'renameSession':
      if (detail.id && detail.title) {
        h.renameTab(detail.id, detail.title);
        postToExtension('sessions/rename', { sessionId: detail.id, title: detail.title });
      }
      break;
    case 'bindTarget':
      if (detail.target) {
        h.bindTarget(detail.target);
      }
      break;
    case 'pinSession':
      if (detail.id) {
        postToExtension('sessions/pin', { sessionId: detail.id });
      }
      break;
    case 'compact':
      h.compactSession();
      break;
    case 'export':
      void h.exportMarkdown();
      break;
    case 'reindex':
      h.triggerReindex();
      break;
    case 'setMode':
      if (detail.mode) {
        h.setMode(detail.mode);
      }
      break;
    case 'sendPrompt':
      if (detail.text) {
        h.sendPrompt(detail.text);
      }
      break;
    case 'restoreCheckpoint':
      if (detail.id) {
        h.restoreCheckpoint(detail.id);
      }
      break;
    case 'keepCheckpoint':
      if (detail.id) {
        h.keepCheckpoint(detail.id);
      }
      break;
    case 'keepAllCheckpoints':
      h.reviewItems.forEach((item) => h.keepCheckpoint(item.checkpointId));
      break;
    case 'stop':
      h.stop?.();
      break;
    default:
      break;
  }
}
