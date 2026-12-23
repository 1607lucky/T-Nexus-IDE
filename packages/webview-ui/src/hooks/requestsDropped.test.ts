import { describe, expect, it, vi } from 'vitest';
import type { MutableRefObject } from 'react';
import { routeHostMessage } from './sessionEvents';
import type { RouterSetters } from './sessionEvents';
import { finalizeStreamingMessages } from './finalizeMessage';
import type { ChatMessage, OpenChatTab } from '../types';

function streamingMessage(id: string): ChatMessage {
  return {
    id,
    role: 'assistant',
    content: 'partial',
    streaming: true,
    startedAt: 1_000,
    tools: [],
    blocks: [],
  };
}

function makeSetters(activeReqId: string | null) {
  const activeReqIdRef = { current: activeReqId } as MutableRefObject<string | null>;
  const setters: RouterSetters = {
    activeReqIdRef,
    setBusy: vi.fn(),
    setMessages: vi.fn(),
    setTabs: vi.fn(),
    setIndexing: vi.fn(),
    setIndexLabel: vi.fn(),
    setAttachments: vi.fn(),
    setFileSuggestions: vi.fn(),
    setSessions: vi.fn(),
    setSessionId: vi.fn(),
    setMode: vi.fn(),
    setHistoryOpen: vi.fn(),
    setActiveModel: vi.fn(),
    setModels: vi.fn(),
    setLanguage: vi.fn(),
    setSlashCommands: vi.fn(),
    setTabsRef: undefined as never,
    setTabsFn: undefined as never,
  } as unknown as RouterSetters;
  return setters;
}

describe('agent/requestsDropped reconciliation', () => {
  it('finalizes the active request and clears busy', () => {
    const s = makeSetters('req-dead');
    routeHostMessage(
      { type: 'agent/requestsDropped', payload: { request_ids: ['req-dead'], reason: 'test' } },
      s
    );
    expect(s.activeReqIdRef.current).toBeNull();
    expect(s.setBusy).toHaveBeenCalledWith(false);
    expect(s.setMessages).toHaveBeenCalledTimes(1);
    const updater = (s.setMessages as ReturnType<typeof vi.fn>).mock.calls[0][0] as (
      prev: ChatMessage[]
    ) => ChatMessage[];
    const userMsg: ChatMessage = { id: 'u1', role: 'user', content: 'hello' };
    const out = updater([userMsg, streamingMessage('req-dead')]);
    expect(out[0]).toBe(userMsg);
    expect(out[0].finishedAt).toBeUndefined();
    expect(out[1].streaming).toBe(false);
    expect(out[1].finishedAt).toBeGreaterThan(0);
    expect(out[1].error).toBeTruthy();
    expect(out[1].approvals).toBeUndefined();
  });

  it('finalizes only tabs whose dropped request matches', () => {
    const s = makeSetters(null);
    const dead: OpenChatTab = {
      id: 'tab-dead',
      title: 'dead',
      mode: 'agent',
      busy: true,
      activeRequestId: 'req-dead',
      messages: [streamingMessage('req-dead')],
      attachments: [],
    };
    const alive: OpenChatTab = {
      id: 'tab-alive',
      title: 'alive',
      mode: 'agent',
      busy: true,
      activeRequestId: 'req-live',
      messages: [streamingMessage('req-live')],
      attachments: [],
    };
    routeHostMessage(
      { type: 'agent/requestsDropped', payload: { request_ids: ['req-dead'], reason: 'test' } },
      s
    );
    expect(s.setTabs).toHaveBeenCalledTimes(1);
    const updater = (s.setTabs as ReturnType<typeof vi.fn>).mock.calls[0][0] as (
      prev: OpenChatTab[]
    ) => OpenChatTab[];
    const [outDead, outAlive] = updater([dead, alive]);
    expect(outDead.busy).toBe(false);
    expect(outDead.activeRequestId).toBeNull();
    expect(outDead.messages[0].streaming).toBe(false);
    expect(outAlive.messages[0].streaming).toBe(true);
  });

  it('ignores empty dropped lists', () => {
    const s = makeSetters('req-live');
    routeHostMessage({ type: 'agent/requestsDropped', payload: { request_ids: [] } }, s);
    expect(s.setBusy).not.toHaveBeenCalled();
    expect(s.setMessages).not.toHaveBeenCalled();
    expect(s.setTabs).not.toHaveBeenCalled();
  });

  it('finalizeStreamingMessages sets error, closes thinking blocks, and leaves user messages untouched', () => {
    const userMsg: ChatMessage = { id: 'u1', role: 'user', content: '完成了吗' };
    const stalled: ChatMessage = {
      id: 'req-stalled',
      role: 'assistant',
      content: '',
      reasoning: 'partial reasoning',
      reasoningStartedAt: 1_000,
      streaming: true,
      startedAt: 1_000,
      blocks: [{ kind: 'thinking', text: 'partial reasoning', startedAt: 1_000 }],
    };
    const out = finalizeStreamingMessages([userMsg, stalled], 121_000, '响应超时，已自动中断');
    expect(out[0]).toBe(userMsg);
    expect(out[0].finishedAt).toBeUndefined();
    expect(out[1].streaming).toBe(false);
    expect(out[1].error).toBe('响应超时，已自动中断');
    expect(out[1].finishedAt).toBe(121_000);
    expect(out[1].reasoningEndedAt).toBe(121_000);
    expect(out[1].blocks?.[0]).toMatchObject({ kind: 'thinking', endedAt: 121_000 });
  });
});
