import type { AgentEventKind } from '@t-nexus/shared-protocol';
import { ChatMessage, TimelineBlock, ToolTrace } from '../types';
import { finalizePendingTools } from './finalizeMessage';

const MAX_STREAMED_TOOL_OUTPUT = 65_536;
const TRUNCATED_PREFIX = '... [earlier output truncated]\n';

export function applyAgentEvent(msg: ChatMessage, ev: AgentEventKind): ChatMessage {
  return { ...applyAgentEventInner(msg, ev), lastActivityAt: Date.now() };
}

function applyAgentEventInner(msg: ChatMessage, ev: AgentEventKind): ChatMessage {
  switch (ev.kind) {
    case 'tool_call':
      return withBlocks(
        {
          ...msg,
          phase: undefined,
          tools: [
            ...(msg.tools || []),
            {
              toolName: ev.tool_name,
              toolCallId: ev.tool_call_id,
              arguments: ev.arguments,
              startedAt: Date.now(),
            },
          ],
        },
        (blocks) => {
          closeThinking(blocks);
          blocks.push({ kind: 'tool', toolCallId: ev.tool_call_id });
        }
      );
    case 'tool_result':
      return attachApprovalOutput(
        applyToolResult(msg, ev.tool_call_id, ev.output, ev.success),
        ev.tool_call_id,
        ev.output
      );
    case 'tool_output_delta':
      return attachApprovalOutput(
        appendToolDelta(msg, ev.tool_call_id, ev.delta),
        ev.tool_call_id,
        undefined,
        ev.delta
      );
    case 'question_required':
      return withBlocks(
        {
          ...msg,
          phase: undefined,
          questions: [
            ...(msg.questions || []),
            { questionId: ev.question_id, prompt: ev.prompt, options: ev.options },
          ],
        },
        (blocks) => {
          closeThinking(blocks);
          blocks.push({ kind: 'question', questionId: ev.question_id });
        }
      );
    case 'todo_updated':
      return withBlocks({ ...msg, todos: ev.items }, (blocks) => {
        closeThinking(blocks);
        if (!blocks.some((b) => b.kind === 'todos')) {
          blocks.push({ kind: 'todos' });
        }
      });
    case 'plan_ready':
      return withBlocks({ ...msg, planMarkdown: ev.markdown }, (blocks) => {
        closeThinking(blocks);
        if (!blocks.some((b) => b.kind === 'plan')) {
          blocks.push({ kind: 'plan' });
        }
      });
    case 'usage':
      return {
        ...msg,
        usage: { promptTokens: ev.prompt_tokens, completionTokens: ev.completion_tokens },
      };
    case 'step_limit':
      return { ...msg, stepLimit: ev.max_steps };
    case 'checkpoint_created':
      return withBlocks(
        {
          ...msg,
          checkpoints: [
            ...(msg.checkpoints || []),
            {
              checkpointId: ev.checkpoint_id,
              summary: ev.summary,
              filePath: ev.file_path,
              action: ev.action,
              insertions: ev.insertions,
              deletions: ev.deletions,
            },
          ],
        },
        (blocks) => {
          closeThinking(blocks);
          blocks.push({ kind: 'checkpoint', checkpointId: ev.checkpoint_id });
        }
      );
    case 'command_approval_required':
      return withBlocks(
        {
          ...msg,
          phase: undefined,
          approvals: [
            ...(msg.approvals || []),
            {
              approvalId: ev.approval_id,
              toolCallId: ev.tool_call_id,
              command: ev.command,
              dangerous: ev.dangerous,
              cwd: ev.cwd,
              summary: ev.summary,
              preview: ev.preview,
              riskReason: ev.risk_reason,
              suggestManaged: ev.suggest_managed,
            },
          ],
        },
        (blocks) => {
          closeThinking(blocks);
          blocks.push({ kind: 'approval', approvalId: ev.approval_id });
        }
      );
    case 'diagnostics_requested':
    case 'command_execute_requested':
    case 'browser_action_requested':
      return msg;
    case 'reasoning_delta':
      return applyReasoningDelta(msg, ev.delta);
    case 'text_delta':
      return applyTextDelta(msg, ev.delta);
    case 'subagent_status':
      return withBlocks(msg, (blocks) => {
        closeThinking(blocks);
        const idx = blocks.findIndex((b) => b.kind === 'subagent' && b.name === ev.name);
        if (idx >= 0) {
          const existing = blocks[idx];
          if (existing.kind === 'subagent') {
            blocks[idx] = { ...existing, detail: `${existing.detail}\n${ev.detail}`.trim() };
            return;
          }
        }
        blocks.push({ kind: 'subagent', name: ev.name, detail: ev.detail });
      });
    case 'status':
      return { ...msg, phase: ev.phase || undefined };
    case 'error':
      return finalizePendingTools({ ...msg, phase: undefined, error: ev.message }, Date.now());
    case 'done':
      return finalizePendingTools(finalizeReasoning({ ...msg, phase: undefined }), Date.now());
  }
}

function applyReasoningDelta(msg: ChatMessage, delta: string): ChatMessage {
  const startedAt = Date.now();
  return withBlocks(
    {
      ...msg,
      phase: undefined,
      reasoning: (msg.reasoning || '') + delta,
      reasoningStartedAt: msg.reasoningStartedAt ?? startedAt,
      reasoningEndedAt: undefined,
    },
    (blocks) => {
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'thinking' && !last.endedAt) {
        blocks[blocks.length - 1] = { ...last, text: last.text + delta };
        return;
      }
      blocks.push({ kind: 'thinking', text: delta, startedAt, endedAt: undefined });
    }
  );
}

function applyTextDelta(msg: ChatMessage, delta: string): ChatMessage {
  return withBlocks(
    {
      ...msg,
      phase: undefined,
      content: msg.content + delta,
      reasoningEndedAt: endReasoningAt(msg),
    },
    (blocks) => {
      closeThinking(blocks);
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'text') {
        blocks[blocks.length - 1] = { ...last, text: last.text + delta };
        return;
      }
      blocks.push({ kind: 'text', text: delta });
    }
  );
}

function finalizeReasoning(msg: ChatMessage): ChatMessage {
  const finishedAt = Date.now();
  const startedAt = msg.startedAt ?? msg.reasoningStartedAt;
  return withBlocks(
    {
      ...msg,
      streaming: false,
      finishedAt,
      durationMs: msg.durationMs ?? (startedAt ? Math.max(0, finishedAt - startedAt) : undefined),
      reasoningEndedAt: endReasoningAt(msg),
    },
    (blocks) => {
      closeThinking(blocks);
    }
  );
}

function endReasoningAt(msg: ChatMessage): number | undefined {
  if (msg.reasoning && !msg.reasoningEndedAt) {
    return Date.now();
  }
  return msg.reasoningEndedAt;
}

function appendToolDelta(
  msg: ChatMessage,
  toolCallId: string | undefined,
  delta: string
): ChatMessage {
  const list = [...(msg.tools || [])];
  const idx = findToolIndex(list, toolCallId);
  if (idx >= 0) {
    let next = `${list[idx].output || ''}${delta}`;
    if (next.length > MAX_STREAMED_TOOL_OUTPUT) {
      next = `${TRUNCATED_PREFIX}${next.slice(-(MAX_STREAMED_TOOL_OUTPUT - TRUNCATED_PREFIX.length))}`;
    }
    list[idx] = { ...list[idx], output: next };
  }
  return { ...msg, tools: list };
}

function applyToolResult(
  msg: ChatMessage,
  toolCallId: string | undefined,
  output: string,
  success: boolean
): ChatMessage {
  const list = [...(msg.tools || [])];
  const idx = findToolIndex(list, toolCallId);
  if (idx >= 0) {
    list[idx] = { ...list[idx], output, success, endedAt: Date.now() };
  }
  return { ...msg, tools: list };
}

function findToolIndex(list: ToolTrace[], toolCallId: string | undefined): number {
  if (list.length === 0) {
    return -1;
  }
  if (toolCallId) {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].toolCallId === toolCallId) {
        return i;
      }
    }
  }
  const pending = list.findIndex((t) => t.output === undefined && t.success === undefined);
  return pending >= 0 ? pending : list.length - 1;
}

function attachApprovalOutput(
  msg: ChatMessage,
  toolCallId: string | undefined,
  output?: string,
  delta?: string
): ChatMessage {
  const approvals = [...(msg.approvals || [])];
  if (approvals.length === 0) {
    return msg;
  }
  let idx = toolCallId
    ? approvals.findIndex((a) => a.toolCallId === toolCallId)
    : approvals.length - 1;
  if (idx < 0 && toolCallId === undefined) {
    idx = approvals.map((a) => a.decision === 'approved').lastIndexOf(true);
  }
  if (idx < 0) {
    return msg;
  }
  const target = approvals[idx];
  if (target.decision === 'rejected') {
    return msg;
  }
  const next = delta ? `${target.output || ''}${delta}` : (output ?? target.output);
  approvals[idx] = { ...target, output: next };
  return { ...msg, approvals };
}

function withBlocks(msg: ChatMessage, mutate: (blocks: TimelineBlock[]) => void): ChatMessage {
  const blocks = [...(msg.blocks || [])];
  mutate(blocks);
  return { ...msg, blocks };
}

function closeThinking(blocks: TimelineBlock[]): void {
  const last = blocks[blocks.length - 1];
  if (last?.kind === 'thinking' && !last.endedAt) {
    blocks[blocks.length - 1] = { ...last, endedAt: Date.now() };
  }
}
