import type { ChatMessage } from '../types';

/**
 * Estimates the token cost of the conversation history exactly as it will be
 * serialized into the next `agent/run` request (see `serializeHistory`):
 * message content, assistant reasoning, tool-call arguments, and tool results
 * all count. Approximates ~4 chars per token; good enough for a usage meter,
 * and now consistent with what the backend compaction budget measures.
 */
const OLDER_TOOL_OUTPUT_MAX_CHARS = 4_000;

export function estimateConversationTokens(messages: ChatMessage[]): number {
  let lastToolMsgIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (
      messages[i].role === 'assistant' &&
      messages[i].tools?.some((t) => t.output !== undefined)
    ) {
      lastToolMsgIdx = i;
      break;
    }
  }
  let chars = 0;
  for (const [idx, m] of messages.entries()) {
    if (m.role === 'assistant' && !m.content.trim() && m.error) {
      continue;
    }
    chars += m.content.length;
    if (m.role === 'assistant') {
      chars += m.reasoning?.length ?? 0;
      const completed = (m.tools ?? []).filter(
        (t) => t.output !== undefined && t.success !== undefined
      );
      const traces =
        completed.length > 0 ? completed : (m.tools ?? []).filter((t) => t.output !== undefined);
      const outputCap = idx < lastToolMsgIdx ? OLDER_TOOL_OUTPUT_MAX_CHARS : Infinity;
      for (const tool of traces) {
        // tool_calls JSON: id + type + name + arguments
        chars +=
          (tool.toolCallId?.length ?? 0) +
          tool.toolName.length +
          (tool.arguments?.length ?? 0) +
          40;
        // tool result content (matching serializeHistory compaction on older turns)
        chars += Math.min(tool.output?.length ?? 0, outputCap);
      }
    }
    if (m.images) {
      for (const image of m.images) {
        chars += image.length;
      }
    }
  }
  return Math.ceil(chars / 4);
}
