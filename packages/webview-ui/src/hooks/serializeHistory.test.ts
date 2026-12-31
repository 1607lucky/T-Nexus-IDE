import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../types';
import { serializeHistory } from './serializeHistory';

describe('serializeHistory', () => {
  it('places assistant final text after tool results in chronological order', () => {
    const history: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Fix bug' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Done! Fixed the bug.',
        reasoning: 'Checked file first.',
        tools: [
          {
            toolCallId: 'tc-1',
            toolName: 'read_file',
            arguments: '{"path":"a.ts"}',
            success: true,
            output: '1: const x = 1;',
          },
        ],
      },
      { id: 'u2', role: 'user', content: 'Now add a test' },
    ];

    const out = serializeHistory(history);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']);
    expect(out[1].content).toBe('');
    expect(out[1].reasoning_content).toBe('Checked file first.');
    expect(out[1].tool_calls).toHaveLength(1);
    expect(out[2].tool_call_id).toBe('tc-1');
    expect(out[3].content).toBe('Done! Fixed the bug.');
    expect(out[4].content).toBe('Now add a test');
  });

  it('generates non-colliding fallback tool_call_ids across turns', () => {
    const history: ChatMessage[] = [
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        tools: [
          { toolCallId: '', toolName: 'list_dir', arguments: '{}', success: true, output: 'a' },
        ],
      },
      {
        id: 'a2',
        role: 'assistant',
        content: '',
        tools: [
          { toolCallId: '', toolName: 'list_dir', arguments: '{}', success: true, output: 'b' },
        ],
      },
    ];

    const out = serializeHistory(history);
    expect(out[1].tool_call_id).toBe('call-0-0');
    expect(out[3].tool_call_id).toBe('call-1-0');
  });

  it('reconstructs chronological multi-step tool turns from blocks', () => {
    const history: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Analyze repo' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Step 1 note. Final summary.',
        tools: [
          {
            toolCallId: 't1',
            toolName: 'list_dir',
            arguments: '{}',
            success: true,
            output: 'src/',
          },
          {
            toolCallId: 't2',
            toolName: 'read_file',
            arguments: '{}',
            success: true,
            output: 'code',
          },
        ],
        blocks: [
          { kind: 'thinking', text: 'Plan 1', startedAt: 1 },
          { kind: 'tool', toolCallId: 't1' },
          { kind: 'text', text: 'Step 1 note.' },
          { kind: 'tool', toolCallId: 't2' },
          { kind: 'text', text: 'Final summary.' },
        ],
      },
    ];

    const out = serializeHistory(history);
    expect(out.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'assistant',
    ]);
    expect(out[1].reasoning_content).toBe('Plan 1');
    expect(out[3].content).toBe('Step 1 note.');
    expect(out[3].tool_calls).toHaveLength(1);
    expect(out[4].tool_call_id).toBe('t2');
    expect(out[5].content).toBe('Final summary.');
  });

  it('chunks large tool batches and compacts older-turn tool outputs', () => {
    const manyTools = Array.from({ length: 20 }, (_, i) => ({
      toolCallId: `old-${i}`,
      toolName: 'read_file',
      arguments: '{}',
      success: true,
      output: 'x'.repeat(8_000),
    }));
    const history: ChatMessage[] = [
      { id: 'a1', role: 'assistant', content: 'Done 1', tools: manyTools },
      {
        id: 'a2',
        role: 'assistant',
        content: 'Done 2',
        tools: [
          {
            toolCallId: 'latest-0',
            toolName: 'read_file',
            arguments: '{}',
            success: true,
            output: 'y'.repeat(8_000),
          },
        ],
      },
    ];

    const out = serializeHistory(history);
    const assistantToolMsgs = out.filter((m) => m.role === 'assistant' && m.tool_calls);
    expect(assistantToolMsgs).toHaveLength(3);
    expect(assistantToolMsgs[0].tool_calls).toHaveLength(16);
    expect(assistantToolMsgs[1].tool_calls).toHaveLength(4);
    const oldToolMsg = out.find((m) => m.tool_call_id === 'old-0');
    const latestToolMsg = out.find((m) => m.tool_call_id === 'latest-0');
    expect(String(oldToolMsg?.content)).toContain('compacted from earlier turn');
    expect(String(latestToolMsg?.content)).toHaveLength(8_000);
  });
});
