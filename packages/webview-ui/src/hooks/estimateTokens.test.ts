import { describe, expect, it } from 'vitest';
import { estimateConversationTokens } from './estimateTokens';
import type { ChatMessage } from '../types';

function userMsg(content: string): ChatMessage {
  return { id: 'u1', role: 'user', content, streaming: false };
}

describe('estimateConversationTokens', () => {
  it('counts tool outputs and tool call arguments, which dominate real usage', () => {
    const messages: ChatMessage[] = [
      userMsg('fix the bug'),
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        reasoning: 'abcd',
        streaming: false,
        tools: [
          {
            toolCallId: 'call-1',
            toolName: 'read_file',
            arguments: '{"path":"big.txt"}',
            output: 'x'.repeat(16_000),
            success: true,
          },
        ],
      },
    ];
    const tokens = estimateConversationTokens(messages);
    // 16k chars of tool output alone ≈ 4000 tokens; old estimator (content+reasoning only) said ~1
    expect(tokens).toBeGreaterThan(3900);
  });

  it('counts image payload length', () => {
    const messages: ChatMessage[] = [
      { ...userMsg('see screenshot'), images: ['data:image/png;base64,' + 'y'.repeat(4000)] },
    ];
    expect(estimateConversationTokens(messages)).toBeGreaterThan(1000);
  });

  it('skips errored empty assistant messages like serializeHistory does', () => {
    const messages: ChatMessage[] = [
      { id: 'a2', role: 'assistant', content: '', error: 'boom', streaming: false },
    ];
    expect(estimateConversationTokens(messages)).toBe(0);
  });
});
