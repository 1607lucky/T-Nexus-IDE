import { describe, expect, it, vi } from 'vitest';
import type { MutableRefObject } from 'react';
import { routeHostMessage } from './sessionEvents';
import type { RouterSetters } from './sessionEvents';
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
    const out = updater([streamingMessage('req-dead')]);
    expect(out[0].streaming).toBe(false);
    expect(out[0].finishedAt).toBeGreaterThan(0);
    expect(out[0].approvals).toBeUndefined();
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
});
