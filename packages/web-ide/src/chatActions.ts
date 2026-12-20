import type { SessionMode, SessionTarget } from '@chat/types';

export function dispatchChatAction(detail: {
  action: string;
  id?: string;
  title?: string;
  text?: string;
  mode?: SessionMode;
  target?: SessionTarget;
}): void {
  window.dispatchEvent(new CustomEvent('tnexus-chat-action', { detail }));
}

export function dispatchNewChatSession(payload: { title?: string; target?: SessionTarget }): void {
  window.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'ui/newChat', payload },
    })
  );
}
