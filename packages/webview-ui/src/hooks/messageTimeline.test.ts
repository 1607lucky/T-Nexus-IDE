import { describe, expect, it } from 'vitest';
import type { AgentEventKind } from '@t-nexus/shared-protocol';
import type { ChatMessage } from '../types';
import { applyAgentEvent } from './messageTimeline';

function emptyMessage(): ChatMessage {
  return {
    id: 'req-1',
    role: 'assistant',
    content: '',
    streaming: true,
    tools: [],
    blocks: [],
  };
}

function toolCall(id: string, name: string): AgentEventKind {
  return {
    kind: 'tool_call',
    tool_call_id: id,
    tool_name: name,
    arguments: '{}',
  } as AgentEventKind;
}

function toolResult(id: string, output: string): AgentEventKind {
  return {
    kind: 'tool_result',
    tool_call_id: id,
    tool_name: 'read_file',
    success: true,
    output,
  } as AgentEventKind;
}

describe('applyAgentEvent tool result pairing', () => {
  it('attaches results to the matching tool call id, not the last tool', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, toolCall('call-a', 'read_file'));
    msg = applyAgentEvent(msg, toolCall('call-b', 'grep_search'));
    msg = applyAgentEvent(msg, toolResult('call-a', 'A output'));
    expect(msg.tools?.[0].output).toBe('A output');
    expect(msg.tools?.[1].output).toBeUndefined();

    msg = applyAgentEvent(msg, toolResult('call-b', 'B output'));
    expect(msg.tools?.[1].output).toBe('B output');
    expect(msg.tools?.[1].success).toBe(true);
  });

  it('matches out-of-order parallel results correctly', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, toolCall('call-a', 'read_file'));
    msg = applyAgentEvent(msg, toolCall('call-b', 'read_file'));
    msg = applyAgentEvent(msg, toolCall('call-c', 'grep_search'));
    msg = applyAgentEvent(msg, toolResult('call-c', 'C output'));
    msg = applyAgentEvent(msg, toolResult('call-a', 'A output'));
    msg = applyAgentEvent(msg, toolResult('call-b', 'B output'));

    expect(msg.tools?.map((t) => t.output)).toEqual(['A output', 'B output', 'C output']);
  });

  it('appends tool_output_delta to the matching tool call', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, toolCall('call-a', 'run_background'));
    msg = applyAgentEvent(msg, toolCall('call-b', 'await_job'));
    msg = applyAgentEvent(msg, {
      kind: 'tool_output_delta',
      tool_call_id: 'call-b',
      delta: 'chunk-1',
    } as AgentEventKind);
    msg = applyAgentEvent(msg, {
      kind: 'tool_output_delta',
      tool_call_id: 'call-b',
      delta: 'chunk-2',
    } as AgentEventKind);

    expect(msg.tools?.[0].output).toBeUndefined();
    expect(msg.tools?.[1].output).toBe('chunk-1chunk-2');
  });

  it('falls back to the first pending tool when the call id is missing', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, toolCall('call-a', 'read_file'));
    msg = applyAgentEvent(msg, toolCall('call-b', 'grep_search'));
    msg = applyAgentEvent(msg, toolResult('', 'legacy output'));

    expect(msg.tools?.[0].output).toBe('legacy output');
    expect(msg.tools?.[1].output).toBeUndefined();
  });

  it('stores toolCallId on command approval events and never overwrites it with another tool result', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, toolCall('call-1', 'run_command'));
    msg = applyAgentEvent(msg, {
      kind: 'command_approval_required',
      approval_id: 'apr-1',
      tool_call_id: 'call-1',
      command: 'rm -rf /tmp/demo',
      dangerous: true,
    } as AgentEventKind);
    expect(msg.approvals?.[0].toolCallId).toBe('call-1');

    msg = {
      ...msg,
      approvals: [
        {
          ...msg.approvals![0],
          decision: 'approved',
          output: undefined,
        },
        {
          approvalId: 'apr-2',
          toolCallId: 'call-2',
          command: 'ls',
          dangerous: false,
          decision: 'rejected',
        },
      ],
    };
    msg = applyAgentEvent(msg, toolResult('call-1', 'approval test ignored'));
    expect(msg.approvals?.[0].output).toBe('approval test ignored');

    msg = applyAgentEvent(msg, toolResult('call-2', 'Tool error: Command rejected by user.'));
    expect(msg.approvals?.[0].output).toBe('approval test ignored');
    expect(msg.approvals?.[1].output).toBeUndefined();
  });

  it('does not attach a result to an unrelated approval with a different toolCallId', () => {
    const msg: ChatMessage = {
      ...emptyMessage(),
      tools: [{ toolName: 'run_command', toolCallId: 'call-9', arguments: '{}' }],
      approvals: [
        {
          approvalId: 'apr-9',
          toolCallId: 'call-1',
          command: 'echo hi',
          dangerous: false,
          decision: 'approved',
        },
      ],
    };
    const next = applyAgentEvent(msg, toolResult('call-9', 'unrelated output'));
    expect(next.approvals?.[0].output).toBeUndefined();
  });

  it('records tool timestamps and finalizes task duration on done', () => {
    let msg: ChatMessage = { ...emptyMessage(), startedAt: Date.now() - 1500 };
    msg = applyAgentEvent(msg, toolCall('call-a', 'read_file'));
    expect(msg.tools?.[0].startedAt).toBeTypeOf('number');
    msg = applyAgentEvent(msg, toolResult('call-a', 'ok'));
    expect(msg.tools?.[0].endedAt).toBeTypeOf('number');

    msg = applyAgentEvent(msg, { kind: 'done' } as AgentEventKind);
    expect(msg.streaming).toBe(false);
    expect(msg.finishedAt).toBeTypeOf('number');
    expect(msg.durationMs).toBeGreaterThanOrEqual(1500);
  });

  it('records file change checkpoints with stats as timeline blocks', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, {
      kind: 'checkpoint_created',
      checkpoint_id: 'cp-1',
      summary: 'Edit src/app.ts',
      file_path: 'src/app.ts',
      action: 'modify',
      insertions: 12,
      deletions: 3,
    } as AgentEventKind);
    expect(msg.checkpoints?.[0]).toMatchObject({
      checkpointId: 'cp-1',
      filePath: 'src/app.ts',
      action: 'modify',
      insertions: 12,
      deletions: 3,
    });
    expect(msg.blocks?.some((b) => b.kind === 'checkpoint')).toBe(true);
  });

  it('keeps parallel subagent blocks separate while updating the matching worker', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, {
      kind: 'subagent_status',
      name: 'worker-a',
      detail: 'started',
    } as AgentEventKind);
    msg = applyAgentEvent(msg, {
      kind: 'subagent_status',
      name: 'worker-b',
      detail: 'started',
    } as AgentEventKind);
    msg = applyAgentEvent(msg, {
      kind: 'subagent_status',
      name: 'worker-a',
      detail: 'step 1/20',
    } as AgentEventKind);

    const subagents = (msg.blocks || []).filter((b) => b.kind === 'subagent');
    expect(subagents).toHaveLength(2);
    expect(subagents[0].detail).toContain('started');
    expect(subagents[0].detail).toContain('step 1/20');
    expect(subagents[1].detail).toBe('started');
  });

  it('caps runaway streamed tool output and preserves earlier block references', () => {
    let msg = emptyMessage();
    msg = applyAgentEvent(msg, {
      kind: 'tool_call',
      tool_call_id: 'tc-big',
      tool_name: 'run_command',
      arguments: '{"command":"yes"}',
    } as AgentEventKind);
    const firstBlock = msg.blocks?.[0];
    const chunk = 'x'.repeat(20_000);
    for (let i = 0; i < 6; i += 1) {
      msg = applyAgentEvent(msg, {
        kind: 'tool_output_delta',
        tool_call_id: 'tc-big',
        delta: chunk,
      } as AgentEventKind);
    }
    expect(msg.tools?.[0].output?.length).toBeLessThanOrEqual(65_536);
    expect(msg.tools?.[0].output?.startsWith('... [earlier output truncated]')).toBe(true);

    for (let i = 0; i < 500; i += 1) {
      msg = applyAgentEvent(msg, { kind: 'text_delta', delta: 'a' } as AgentEventKind);
    }
    expect(msg.blocks?.[0]).toBe(firstBlock);
    expect(msg.content.length).toBe(500);
  });
});
