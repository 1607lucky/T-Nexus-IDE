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
});
