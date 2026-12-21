import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalDock } from './components/ApprovalCards';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageItem } from './components/MessageItem';
import { ReviewBar } from './components/ReviewBar';
import { SessionDrawer } from './components/SessionDrawer';
import { useAutoScroll } from './hooks/useAutoScroll';
import { useChatActionBridge } from './hooks/useChatActionBridge';
import { estimateConversationTokens } from './hooks/estimateTokens';
import { useNexusSession } from './hooks/useNexusSession';
import { postToHost } from './services/host';
import { I18nProvider } from './i18n';
import { messageMatchesFind } from './messageFind';
import { ChatMessage, ChatStateSnapshot, SessionTarget } from './types';

export interface ChatAppProps {
  hideHeader?: boolean;
  emptySlot?: React.ReactNode;
  onRequestNewSession?: () => void;
  onSessionTargetChange?: (target: SessionTarget | undefined) => void;
  onStateSnapshot?: (snapshot: ChatStateSnapshot) => void;
}

function usageLabel(messages: ChatMessage[]): string | undefined {
  const last = [...messages].reverse().find((m) => m.usage);
  if (!last?.usage) {
    return undefined;
  }
  return `${last.usage.promptTokens}+${last.usage.completionTokens}`;
}

/** Real prompt size (tokens) from the most recent LLM response, if any. */
function lastPromptTokens(messages: ChatMessage[]): number | null {
  const last = [...messages].reverse().find((m) => m.usage);
  return last?.usage?.promptTokens ?? null;
}

const MessageList: React.FC<{
  messages: ChatMessage[];
  busy: boolean;
  contentRef: React.RefObject<HTMLDivElement>;
  debugMode: boolean;
  onApprove: (id: string, approved: boolean, reason?: string, managedRetry?: boolean) => void;
  onAnswer: (id: string, answer: string) => void;
  onBuildPlan: (markdown: string) => void;
  onEdit: (id: string, next: string) => void;
  onRetry: (id: string) => void;
  onFork: (id: string) => void;
}> = (p) => (
  <main className="tnexus-messages" ref={p.contentRef}>
    {p.messages.map((m) => (
      <MessageItem
        key={m.id}
        message={m}
        busy={p.busy}
        debugMode={p.debugMode}
        onApprove={p.onApprove}
        onAnswer={p.onAnswer}
        onBuildPlan={p.onBuildPlan}
        onEdit={p.onEdit}
        onRetry={p.onRetry}
        onFork={p.onFork}
      />
    ))}
  </main>
);

function useReviewItems(messages: ChatMessage[]) {
  const items = useMemo(
    () => messages.flatMap((m) => m.checkpoints || []).filter((cp) => !cp.restored && !cp.kept),
    [messages]
  );
  const keepAll = () => {
    for (const item of items) {
      // persisted via each keep
      void item;
    }
  };
  return { items, keepAll };
}

export const App: React.FC<ChatAppProps> = ({
  hideHeader,
  emptySlot,
  onRequestNewSession,
  onSessionTargetChange,
  onStateSnapshot,
}) => {
  const session = useNexusSession();
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const handleApprove = useCallback(
    (id: string, approved: boolean, reason?: string, managedRetry?: boolean) =>
      sessionRef.current.resolveApproval(id, approved, reason, managedRetry),
    []
  );
  const handleAnswer = useCallback(
    (id: string, answer: string) => sessionRef.current.answerQuestion(id, answer),
    []
  );
  const handleBuildPlan = useCallback((markdown: string) => {
    sessionRef.current.setMode('agent');
    sessionRef.current.sendPrompt(`Build this approved plan:\n\n${markdown}`);
  }, []);
  const handleEdit = useCallback(
    (id: string, next: string) => sessionRef.current.editMessage(id, next),
    []
  );
  const handleRetry = useCallback((id: string) => sessionRef.current.retryMessage(id), []);
  const handleFork = useCallback((id: string) => sessionRef.current.forkMessage(id), []);
  const snapshotRef = useRef<ChatStateSnapshot | null>(null);
  const snapshotTimerRef = useRef<number | null>(null);
  const review = useReviewItems(session.messages);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');

  const pendingApprovals = useMemo(
    () => session.messages.flatMap((m) => m.approvals || []).filter((a) => !a.decision),
    [session.messages]
  );

  const lastMsg = session.messages[session.messages.length - 1];
  const lastMessageLen =
    (lastMsg?.content.length ?? 0) +
    (lastMsg?.reasoning?.length ?? 0) +
    (lastMsg?.tools?.length ?? 0) * 100;

  const scroll = useAutoScroll({
    sessionId: session.sessionId,
    messageCount: session.messages.length,
    lastMessageLen,
    pendingApprovalCount: pendingApprovals.length,
  });

  useEffect(() => {
    const onResume = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (text) {
        sessionRef.current.sendPrompt(text);
      }
    };
    window.addEventListener('tnexus-resume', onResume);
    return () => window.removeEventListener('tnexus-resume', onResume);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setFindOpen(false);
    setFindQuery('');
  }, [session.sessionId]);

  useEffect(() => {
    onSessionTargetChange?.(session.target);
  }, [onSessionTargetChange, session.target]);

  const latestTodos = useMemo(() => {
    const rev = [...session.messages].reverse();
    return rev.find((m) => m.todos && m.todos.length > 0)?.todos ?? [];
  }, [session.messages]);

  const activeTitle = useMemo(() => {
    const tab = session.tabs.find((t) => t.id === session.sessionId);
    return tab?.title || session.target?.name || 'New Chat';
  }, [session.tabs, session.sessionId, session.target?.name]);

  useEffect(() => {
    if (!onStateSnapshot) {
      return;
    }
    snapshotRef.current = {
      sessionId: session.sessionId,
      title: activeTitle,
      mode: session.mode,
      busy: session.busy,
      messageCount: session.messages.length,
      tabs: session.tabs,
      sessions: session.sessions,
      target: session.target,
      checkpoints: review.items,
      todos: latestTodos,
      indexing: session.indexing,
      indexLabel: session.indexLabel,
      activeModel: session.activeModel,
    };
    if (snapshotTimerRef.current !== null) {
      return;
    }
    const flush = () => {
      snapshotTimerRef.current = null;
      if (snapshotRef.current) {
        onStateSnapshot(snapshotRef.current);
      }
    };
    if (session.busy) {
      snapshotTimerRef.current = window.setTimeout(flush, 150);
    } else {
      flush();
    }
  }, [
    onStateSnapshot,
    session.sessionId,
    activeTitle,
    session.mode,
    session.busy,
    session.messages.length,
    session.tabs,
    session.sessions,
    session.target,
    review.items,
    latestTodos,
    session.indexing,
    session.indexLabel,
    session.activeModel,
  ]);

  useEffect(
    () => () => {
      if (snapshotTimerRef.current !== null) {
        window.clearTimeout(snapshotTimerRef.current);
        snapshotTimerRef.current = null;
      }
    },
    []
  );

  useChatActionBridge({
    selectTab: session.selectTab,
    closeTab: session.closeTab,
    renameTab: session.renameTab,
    bindTarget: session.bindTarget,
    loadSession: session.loadSession,
    deleteSession: session.deleteSession,
    compactSession: session.compactSession,
    exportMarkdown: session.exportMarkdown,
    triggerReindex: session.triggerReindex,
    setMode: session.setMode,
    sendPrompt: session.sendPrompt,
    restoreCheckpoint: session.restoreCheckpoint,
    keepCheckpoint: session.keepCheckpoint,
    stop: session.cancelActiveRequest,
    reviewItems: review.items,
  });

  const visible = findQuery
    ? session.messages.filter((m) => messageMatchesFind(m, findQuery))
    : session.messages;

  const toggleHistory = () => session.setHistoryOpen((prev) => !prev);
  const closeHistory = () => session.setHistoryOpen(false);

  return (
    <I18nProvider language={session.language}>
      <div className="tnexus-root">
        {!hideHeader && (
          <Header
            tabs={session.tabs}
            activeTabId={session.sessionId}
            historyOpen={session.historyOpen}
            canExport={session.messages.length > 0}
            onSelectTab={session.selectTab}
            onCloseTab={session.closeTab}
            onExport={session.exportMarkdown}
            onNewSession={onRequestNewSession ?? session.startNewSession}
            onToggleHistory={toggleHistory}
            onMoveTab={session.moveTab}
          />
        )}
        {session.indexing && (
          <div className="tnexus-index-label">{session.indexLabel || 'Indexing workspace…'}</div>
        )}
        {findOpen && (
          <div className="tnexus-find-wrap">
            <input
              className="tnexus-history-search"
              value={findQuery}
              placeholder={session.language === 'en' ? 'Find in conversation' : '在对话中查找'}
              onChange={(e) => setFindQuery(e.target.value)}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setFindOpen(false);
                  setFindQuery('');
                }
              }}
            />
          </div>
        )}
        <SessionDrawer
          open={session.historyOpen}
          activeSessionId={session.sessionId}
          sessions={session.sessions}
          onSelect={session.loadSession}
          onDelete={session.deleteSession}
          onRename={(id, title) => postToHost('sessions/rename', { sessionId: id, title })}
          onPin={(id) => postToHost('sessions/pin', { sessionId: id })}
          onClose={closeHistory}
        />
        <div className="tnexus-scroll-wrap">
          <div className="tnexus-scroll" ref={scroll.scrollRef} onScroll={scroll.onScroll}>
            {visible.length === 0 && emptySlot ? (
              emptySlot
            ) : (
              <MessageList
                messages={visible}
                busy={session.busy}
                debugMode={session.mode === 'debug'}
                contentRef={scroll.contentRef}
                onApprove={handleApprove}
                onAnswer={handleAnswer}
                onBuildPlan={handleBuildPlan}
                onEdit={handleEdit}
                onRetry={handleRetry}
                onFork={handleFork}
              />
            )}
          </div>
          {scroll.showJump && (
            <button
              type="button"
              className="tnexus-jump-bottom"
              onClick={scroll.jumpToBottom}
              aria-label="回到底部"
            >
              ↓ 回到底部
            </button>
          )}
        </div>

        <ReviewBar
          items={review.items}
          onUndo={session.restoreCheckpoint}
          onKeepAll={() => review.items.forEach((i) => session.keepCheckpoint(i.checkpointId))}
          onFindIssues={() => postToHost('review/findIssues')}
        />

        <ApprovalDock approvals={pendingApprovals} onApprove={session.resolveApproval} />

        <Composer
          key={session.sessionId}
          busy={session.busy}
          mode={session.mode}
          activeModel={session.activeModel}
          models={session.models}
          useCodebase={session.useCodebase}
          autoRun={session.autoRun}
          permissionMode={session.permissionMode}
          maxMode={session.maxMode}
          reasoning={session.reasoning}
          attachments={session.attachments}
          fileSuggestions={session.fileSuggestions}
          slashCommands={session.slashCommands}
          queuedPrompts={session.queuedPrompts}
          estimatedTokens={estimateConversationTokens(session.messages)}
          realPromptTokens={lastPromptTokens(session.messages)}
          contextWindow={session.contextWindow}
          usageLabel={usageLabel(session.messages)}
          customPrompt={session.customPrompt}
          pinnedSkill={session.pinnedSkill}
          hasHistory={session.messages.length > 0}
          pendingReview={review.items.length > 0}
          onModeChange={session.setMode}
          onModelChange={session.selectModel}
          onUseCodebaseChange={session.setUseCodebase}
          onAutoRunChange={session.setAutoRun}
          onPermissionModeChange={session.selectPermissionMode}
          onMaxModeChange={session.setMaxMode}
          onReasoningChange={session.setReasoning}
          onCustomPromptChange={session.setCustomPrompt}
          onPinnedSkillChange={session.setPinnedSkill}
          onAddFile={session.addFileAttachment}
          onAddImage={session.addImageAttachment}
          onAddPaste={session.addPasteAttachment}
          onRemoveAttachment={session.removeAttachment}
          onRemoveQueued={session.removeQueuedPrompt}
          onEditQueued={session.editQueuedPrompt}
          onMoveQueued={session.moveQueuedPrompt}
          onSend={(text, extra) => {
            scroll.jumpToBottom();
            session.sendPrompt(text, extra);
          }}
          onStop={session.cancelActiveRequest}
        />
      </div>
    </I18nProvider>
  );
};
