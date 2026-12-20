interface RecoverableMessage {
  id?: string;
  streaming?: boolean;
  error?: string;
}

interface RecoverableTab {
  busy?: boolean;
  activeRequestId?: string | null;
  messages?: RecoverableMessage[];
}

export function recoverInterruptedTabs<T extends RecoverableTab>(
  tabs: T[],
  inflight: Set<string>
): T[] {
  return tabs.map((tab) => recoverTab(tab, inflight));
}

export function recoverInterruptedTab<T extends RecoverableTab>(tab: T, inflight: Set<string>): T {
  return recoverTab(tab, inflight);
}

function recoverTab<T extends RecoverableTab>(tab: T, inflight: Set<string>): T {
  const requestId = tab.activeRequestId ?? '';
  if (tab.busy && requestId && inflight.has(requestId)) {
    return tab;
  }
  const messages = (tab.messages ?? []).map((message) => {
    if (!message.streaming) {
      return message;
    }
    return {
      ...message,
      streaming: false,
      error: message.error || '上次运行已中断，可以重新发送。',
    };
  });
  return {
    ...tab,
    busy: false,
    activeRequestId: null,
    messages,
  };
}
