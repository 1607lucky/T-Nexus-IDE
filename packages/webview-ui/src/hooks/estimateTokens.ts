import type { ChatMessage } from '../types';

/**
 * Estimates the token cost of the conversation history exactly as it will be
 * serialized into the next `agent/run` request (see `serializeHistory`):
 * message content, assistant reasoning, tool-call arguments, and tool results
 * all count. Approximates ~4 chars per token; good enough for a usage meter,
 * and now consistent with what the backend compaction budget measures.
 */
export function estimateConversationTokens(messages: ChatMessage[]): number {
  let chars = 0;
  for (const m of messages) {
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
      for (const tool of traces) {
        // tool_calls JSON: id + type + name + arguments
        chars +=
          (tool.toolCallId?.length ?? 0) +
          tool.toolName.length +
          (tool.arguments?.length ?? 0) +
          40;
        // tool result content
        chars += tool.output?.length ?? 0;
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
