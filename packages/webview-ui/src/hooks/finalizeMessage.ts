import type { ChatMessage } from '../types';

/**
 * A terminal event (`done`/`error`/interrupt) means the run is over: any tool
 * still missing a result must be marked finished, otherwise its card spins
 * forever (e.g. when a `tool_result` frame was dropped by a lagged stream).
 */
export function finalizePendingTools(msg: ChatMessage, at: number): ChatMessage {
  if (!msg.tools || msg.tools.length === 0) {
    return msg;
  }
  let changed = false;
  const tools = msg.tools.map((tool) => {
    if (tool.output !== undefined || tool.success !== undefined) {
      return tool;
    }
    changed = true;
    return {
      ...tool,
      success: false,
      output:
        tool.output ??
        '[Interrupted] Tool result was not received; the run ended before this tool finished.',
      endedAt: tool.endedAt ?? at,
    };
  });
  return changed ? { ...msg, tools } : msg;
}

/** Finalize an assistant message that was interrupted mid-stream. */
export function finalizeInterruptedMessage(msg: ChatMessage, finishedAt: number): ChatMessage {
  const startedAt = msg.startedAt ?? msg.reasoningStartedAt;
  return {
    ...finalizePendingTools(msg, finishedAt),
    streaming: false,
    finishedAt: msg.finishedAt ?? finishedAt,
    durationMs: msg.durationMs ?? (startedAt ? Math.max(0, finishedAt - startedAt) : undefined),
    approvals: msg.approvals?.map((a) => (a.decision ? a : { ...a, decision: 'rejected' })),
  };
}

/**
 * Finalize a whole message list after the host connection died (daemon
 * restart, dropped requests): every streaming message is interrupted, and a
 * message whose id is `interruptedId` is finalized even if it never streamed.
 */
export function finalizeAllInterrupted(
  messages: ChatMessage[],
  interruptedId: string | null,
  finishedAt: number,
  errorText = '服务已重启，该轮对话已中断，可点击重试。'
): ChatMessage[] {
  return messages.map((m) => {
    const interrupted = Boolean(m.streaming || m.id === interruptedId);
    const finalized = finalizeInterruptedMessage(m, finishedAt);
    return {
      ...finalized,
      finishedAt: interrupted ? finalized.finishedAt : m.finishedAt,
      durationMs: interrupted ? finalized.durationMs : m.durationMs,
      error: interrupted ? m.error || errorText : m.error,
    };
  });
}
