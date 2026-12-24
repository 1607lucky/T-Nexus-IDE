import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApprovalDock } from './components/ApprovalCards';
import { Composer } from './components/Composer';
import { FindBar } from './components/FindBar';
import { Header } from './components/Header';
import { MessageList } from './components/MessageItem';
import { RecallConfirmModal } from './components/RecallConfirmModal';
import { ReviewBar } from './components/ReviewBar';
import { SessionDrawer } from './components/SessionDrawer';
import { useAutoScroll } from './hooks/useAutoScroll';
import { useChatActionBridge } from './hooks/useChatActionBridge';
import { useConversationFind } from './hooks/useConversationFind';
import { useDocumentTitleStatus } from './hooks/useDocumentTitleStatus';
import { useEffectiveCheckpoints } from './hooks/useEffectiveCheckpoints';
import { estimateConversationTokens } from './hooks/estimateTokens';
import { useNexusSession } from './hooks/useNexusSession';
import { postToHost, setActiveTargetPath } from './services/host';
import { I18nProvider } from './i18n';
import { ChatMessage, ChatStateSnapshot, SessionTarget } from './types';

export interface ChatAppProps {
  hideHeader?: boolean;
  emptySlot?: React.ReactNode;
  onRequestNewSession?: () => void;
  onSessionTargetChange?: (target: SessionTarget | undefined) => void;
  onStateSnapshot?: (snapshot: ChatStateSnapshot) => void;
}

function usageLabel(messages: ChatMessage[]): string | undefined {
  const u = [...messages].reverse().find((m) => m.usage)?.usage;
  return u ? `${u.promptTokens}+${u.completionTokens}` : undefined;
}

function lastPromptTokens(messages: ChatMessage[]): number | null {
  return [...messages].reverse().find((m) => m.usage)?.usage?.promptTokens ?? null;
}

export const App: React.FC<ChatAppProps> = ({
  hideHeader,
  emptySlot,
  onRequestNewSession,
  onSessionTargetChange,
  onStateSnapshot,
}) => {
  const session = useNexusSession();
  setActiveTargetPath(session.target?.path ?? '');
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const handleApprove = useCallback(
    (id: string, ok: boolean, reason?: string, retry?: boolean) =>
      sessionRef.current.resolveApproval(id, ok, reason, retry),
    []
  );
  const handleAnswer = useCallback(
    (id: string, ans: string) => sessionRef.current.answerQuestion(id, ans),
    []
  );
  const handleBuildPlan = useCallback((md: string) => {
    sessionRef.current.setMode('agent');
    sessionRef.current.sendPrompt(`Build this approved plan:\n\n${md}`);
  }, []);
  const handleEdit = useCallback(
    (id: string, next: string) => sessionRef.current.editMessage(id, next),
    []
  );
  const [pendingRecallId, setPendingRecallId] = useState<string | null>(null);
  const handleRecall = useCallback((id: string) => setPendingRecallId(id), []);
  const handleRetry = useCallback((id: string) => sessionRef.current.retryMessage(id), []);
  const handleContinue = useCallback((id: string) => sessionRef.current.continueMessage(id), []);
  const handleStop = useCallback(() => sessionRef.current.cancelActiveRequest(), []);
  const handleFork = useCallback((id: string) => sessionRef.current.forkMessage(id), []);
  const userPrompts = useMemo(
    () => session.messages.filter((m) => m.role === 'user').map((m) => m.content),
    [session.messages]
  );
  const snapshotRef = useRef<ChatStateSnapshot | null>(null);
  const snapshotTimerRef = useRef<number | null>(null);
  const rawReviewItems = useMemo(
    () =>
      session.messages.flatMap((m) => m.checkpoints || []).filter((cp) => !cp.restored && !cp.kept),
    [session.messages]
  );
  const reviewItems = useEffectiveCheckpoints(rawReviewItems, session.busy, session.target?.path);
  const pendingApprovals = useMemo(
    () => session.messages.flatMap((m) => m.approvals || []).filter((a) => !a.decision),
    [session.messages]
  );
  const pendingQuestions = useMemo(
    () => session.messages.flatMap((m) => m.questions || []).filter((q) => !q.answer),
    [session.messages]
  );

  const anyBusy = session.busy || session.tabs.some((t) => t.busy);
  useDocumentTitleStatus({
    busy: anyBusy,
    pendingApprovals: pendingApprovals.length,
    pendingQuestions: pendingQuestions.length,
    language: session.language,
  });

  const lastMsg = session.messages[session.messages.length - 1];
  const lastMessageLen =
    (lastMsg?.content.length ?? 0) +
    (lastMsg?.reasoning?.length ?? 0) +
    (lastMsg?.tools?.length ?? 0) * 100;

  const scroll = useAutoScroll({
    sessionId: session.sessionId,
    messageCount: session.messages.length,
    lastMessageLen,
    pendingApprovalCount: pendingApprovals.length + pendingQuestions.length,
  });
  const find = useConversationFind(session.sessionId, session.messages, scroll.scrollRef);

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
    if (!session.tabsReady) {
      return;
    }
    onSessionTargetChange?.(session.target);
  }, [onSessionTargetChange, session.tabsReady, session.target]);

  const latestTodos = useMemo(() => {
    let todoIdx = -1;
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      if (session.messages[i].todos && session.messages[i].todos!.length > 0) {
        todoIdx = i;
        break;
      }
    }
    if (todoIdx < 0) {
      return [];
    }
    let lastAssistantIdx = -1;
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      if (session.messages[i].role === 'assistant') {
        lastAssistantIdx = i;
        break;
      }
    }
    const lastAssistant = lastAssistantIdx >= 0 ? session.messages[lastAssistantIdx] : null;
    if (
      !session.busy &&
      lastAssistant &&
      !lastAssistant.streaming &&
      !lastAssistant.error &&
      lastAssistant.content.trim().length > 0 &&
      todoIdx < lastAssistantIdx
    ) {
      return [];
    }
    return session.messages[todoIdx].todos ?? [];
  }, [session.messages, session.busy]);

  const activeTitle = useMemo(() => {
    const tab = session.tabs.find((t) => t.id === session.sessionId);
    return tab?.title || 'New Chat';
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
      checkpoints: reviewItems,
      todos: latestTodos,
      indexing: session.indexing,
      indexLabel: session.indexLabel,
      activeModel: session.activeModel,
      tabsReady: session.tabsReady,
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
    reviewItems,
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
    reviewItems: reviewItems,
  });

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
        {find.open && (
          <FindBar
            query={find.query}
            matchCount={find.matchCount}
            activeIndex={find.activeIndex}
            language={session.language}
            onChange={find.setQuery}
            onStep={find.step}
            onClose={find.close}
          />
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
            {session.messages.length === 0 && emptySlot ? (
              emptySlot
            ) : (
              <MessageList
                messages={session.messages}
                busy={session.busy}
                debugMode={session.mode === 'debug'}
                contentRef={scroll.contentRef}
                findMatches={find.matchSet}
                activeFindId={find.activeId}
                onApprove={handleApprove}
                onAnswer={handleAnswer}
                onBuildPlan={handleBuildPlan}
                onEdit={handleEdit}
                onRecall={handleRecall}
                onRetry={handleRetry}
                onContinue={handleContinue}
                onStop={handleStop}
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
          items={reviewItems}
          onUndo={session.restoreCheckpoint}
          onKeepAll={() => rawReviewItems.forEach((i) => session.keepCheckpoint(i.checkpointId))}
          onFindIssues={() => postToHost('review/findIssues')}
        />

        <ApprovalDock approvals={pendingApprovals} onApprove={session.resolveApproval} />

        <Composer
          key={session.sessionId}
          sessionId={session.sessionId}
          targetPath={session.target?.path}
          userPrompts={userPrompts}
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
          pendingReview={reviewItems.length > 0}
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
          onAutoCompact={session.compactSession}
        />
        <RecallConfirmModal
          messageId={pendingRecallId}
          messages={session.messages}
          onCancel={() => setPendingRecallId(null)}
          onConfirm={(id) => {
            setPendingRecallId(null);
            session.recallMessage(id);
          }}
        />
      </div>
    </I18nProvider>
  );
};
