import { ChatMessage, ToolTrace } from '../types';

const MAX_TOOL_CALLS_PER_MSG = 16;
const OLDER_TOOL_OUTPUT_MAX_CHARS = 4_000;

export function serializeHistory(history: ChatMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const lastToolMsgIdx = findLastAssistantWithTools(history);

  for (const [msgIdx, m] of history.entries()) {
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
      const maxOutputChars = msgIdx < lastToolMsgIdx ? OLDER_TOOL_OUTPUT_MAX_CHARS : Infinity;
      serializeAssistantWithTools(out, m, traces, msgIdx, maxOutputChars);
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

function findLastAssistantWithTools(history: ChatMessage[]): number {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i];
    if (m.role === 'assistant' && m.tools?.some((t) => t.output !== undefined)) {
      return i;
    }
  }
  return -1;
}

function serializeAssistantWithTools(
  out: Array<Record<string, unknown>>,
  m: ChatMessage,
  traces: ToolTrace[],
  msgIdx: number,
  maxOutputChars: number
): void {
  const toolBlocks = m.blocks?.filter((b) => b.kind === 'tool') ?? [];
  if (toolBlocks.length > 0 && m.blocks) {
    serializeFromBlocks(out, m, traces, msgIdx, maxOutputChars);
    return;
  }
  emitToolBatches(out, traces, msgIdx, m.reasoning, maxOutputChars);
  if (m.content.trim()) {
    out.push({ role: 'assistant', content: m.content });
  }
}

function serializeFromBlocks(
  out: Array<Record<string, unknown>>,
  m: ChatMessage,
  traces: ToolTrace[],
  msgIdx: number,
  maxOutputChars: number
): void {
  const byId = new Map<string, ToolTrace>();
  for (const t of traces) {
    if (t.toolCallId) {
      byId.set(t.toolCallId, t);
    }
  }
  let pendingTools: ToolTrace[] = [];
  let pendingThinking = '';
  let pendingText = '';
  let emittedText = false;
  let seq = 0;

  const flushTools = () => {
    if (pendingTools.length === 0) {
      return;
    }
    emitToolBatches(
      out,
      pendingTools,
      msgIdx,
      pendingThinking || undefined,
      maxOutputChars,
      seq,
      pendingText
    );
    seq += pendingTools.length;
    pendingTools = [];
    pendingThinking = '';
    pendingText = '';
  };

  for (const block of m.blocks || []) {
    if (block.kind === 'thinking') {
      pendingThinking = pendingThinking ? `${pendingThinking}\n${block.text}` : block.text;
    } else if (block.kind === 'tool') {
      const trace = byId.get(block.toolCallId);
      if (trace) {
        pendingTools.push(trace);
      }
    } else if (block.kind === 'text' && block.text.trim()) {
      flushTools();
      pendingText = pendingText ? `${pendingText}\n${block.text}` : block.text;
    }
  }
  flushTools();
  if (pendingText.trim()) {
    out.push({
      role: 'assistant',
      content: pendingText,
      ...(pendingThinking ? { reasoning_content: pendingThinking } : {}),
    });
    emittedText = true;
  }
  if (!emittedText && m.content.trim()) {
    out.push({ role: 'assistant', content: m.content });
  }
}

function emitToolBatches(
  out: Array<Record<string, unknown>>,
  traces: ToolTrace[],
  msgIdx: number,
  reasoning: string | undefined,
  maxOutputChars: number,
  startOffset = 0,
  leadText = ''
): void {
  for (let start = 0; start < traces.length; start += MAX_TOOL_CALLS_PER_MSG) {
    const slice = traces.slice(start, start + MAX_TOOL_CALLS_PER_MSG);
    out.push({
      role: 'assistant',
      content: start === 0 ? leadText : '',
      ...(start === 0 && reasoning ? { reasoning_content: reasoning } : {}),
      tool_calls: slice.map((t, idx) => toolCallFromTrace(t, msgIdx, startOffset + start + idx)),
    });
    for (const [idx, tool] of slice.entries()) {
      out.push({
        role: 'tool',
        content: compactToolOutput(tool.output ?? '', maxOutputChars),
        tool_call_id: tool.toolCallId || `call-${msgIdx}-${startOffset + start + idx}`,
      });
    }
  }
}

function compactToolOutput(output: string, limit: number): string {
  if (!Number.isFinite(limit) || output.length <= limit) {
    return output;
  }
  const headLen = Math.floor((limit * 2) / 3);
  const tailLen = limit - headLen;
  const omitted = output.length - headLen - tailLen;
  return `${output.slice(0, headLen)}\n... [${omitted} chars compacted from earlier turn] ...\n${output.slice(-tailLen)}`;
}

function toolCallFromTrace(tool: ToolTrace, msgIdx: number, idx: number): Record<string, unknown> {
  return {
    id: tool.toolCallId || `call-${msgIdx}-${idx}`,
    type: 'function',
    function: { name: tool.toolName, arguments: tool.arguments || '{}' },
  };
}
