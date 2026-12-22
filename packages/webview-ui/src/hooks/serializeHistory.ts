import { ChatMessage, ToolTrace } from '../types';

export function serializeHistory(history: ChatMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const m of history) {
    const hasToolOutput = Boolean(m.tools?.some((t) => t.output !== undefined));
    if (m.role === 'assistant' && !m.content.trim() && m.error && !hasToolOutput) {
      continue;
    }
    if (m.role === 'assistant' && m.tools && m.tools.length > 0) {
      const completed = m.tools.filter((t) => t.output !== undefined && t.success !== undefined);
      const traces =
        completed.length > 0 ? completed : m.tools.filter((t) => t.output !== undefined);
      if (traces.length === 0) {
        out.push({ role: 'assistant', content: m.content });
        continue;
      }
      out.push({
        role: 'assistant',
        content: m.content,
        ...(m.reasoning ? { reasoning_content: m.reasoning } : {}),
        tool_calls: traces.map((t, idx) => toolCallFromTrace(t, idx)),
      });
      for (const [idx, tool] of traces.entries()) {
        out.push({
          role: 'tool',
          content: tool.output ?? '',
          tool_call_id: tool.toolCallId || `call-${idx}`,
        });
      }
      continue;
    }
    out.push({
      role: m.role,
      content: m.content,
      ...(m.role === 'assistant' && m.reasoning ? { reasoning_content: m.reasoning } : {}),
      ...(m.images ? { images: m.images } : {}),
    });
  }
  return out;
}

function toolCallFromTrace(tool: ToolTrace, idx: number): Record<string, unknown> {
  return {
    id: tool.toolCallId || `call-${idx}`,
    type: 'function',
    function: { name: tool.toolName, arguments: tool.arguments || '{}' },
  };
}
