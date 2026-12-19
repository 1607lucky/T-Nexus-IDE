import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageItem } from './components/MessageItem';
import { ReviewBar } from './components/ReviewBar';
import { SessionDrawer } from './components/SessionDrawer';
import { useNexusSession } from './hooks/useNexusSession';
import { I18nProvider, useT } from './i18n';
import { ChatMessage } from './types';

function estimateTokens(messages: ChatMessage[]): number {
  const chars = messages.reduce((sum, m) => sum + m.content.length + (m.reasoning?.length || 0), 0);
  return Math.ceil(chars / 4);
}

const EmptyState: React.FC = () => {
  const t = useT();
  return <div className="tnexus-empty">{t('emptyHint')}</div>;
};

const MessageList: React.FC<{
  messages: ChatMessage[];
  busy: boolean;
  bottomRef: React.RefObject<HTMLDivElement>;
  onRollback: (id: string) => void;
  onApprove: (id: string, approved: boolean) => void;
  onEdit: (id: string, next: string) => void;
  onRetry: (id: string) => void;
  onFork: (id: string) => void;
}> = (p) => (
  <main className="tnexus-messages">
    {p.messages.length === 0 && <EmptyState />}
    {p.messages.map((m) => (
      <MessageItem
        key={m.id}
        message={m}
        busy={p.busy}
        onRollback={p.onRollback}
        onApprove={p.onApprove}
        onEdit={p.onEdit}
        onRetry={p.onRetry}
        onFork={p.onFork}
      />
    ))}
    <div ref={p.bottomRef} />
  </main>
);

function useReviewItems(messages: ChatMessage[]) {
  const [keptIds, setKeptIds] = useState<Set<string>>(() => new Set());
  const items = useMemo(
    () =>
      messages
        .flatMap((m) => m.checkpoints || [])
        .filter((cp) => !cp.restored && !keptIds.has(cp.checkpointId)),
    [messages, keptIds]
  );
  const keepAll = () =>
    setKeptIds((prev) => new Set([...prev, ...items.map((i) => i.checkpointId)]));
  return { items, keepAll };
}

export const App: React.FC = () => {
  const session = useNexusSession();
  const bottomRef = useRef<HTMLDivElement>(null);
  const review = useReviewItems(session.messages);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages]);

  const toggleHistory = () => session.setHistoryOpen((prev) => !prev);
  const closeHistory = () => session.setHistoryOpen(false);

  return (
    <I18nProvider language={session.language}>
      <div className="tnexus-root">
        <Header
          tabs={session.tabs}
          activeTabId={session.sessionId}
          historyOpen={session.historyOpen}
          canCompact={!session.busy && session.messages.length >= 4}
          canExport={session.messages.length > 0}
          onSelectTab={session.selectTab}
          onCloseTab={session.closeTab}
          onCompact={session.compactSession}
          onExport={session.exportMarkdown}
          onNewSession={session.startNewSession}
          onToggleHistory={toggleHistory}
        />
        <SessionDrawer
          open={session.historyOpen}
          activeSessionId={session.sessionId}
          sessions={session.sessions}
          onSelect={session.loadSession}
          onDelete={session.deleteSession}
          onClose={closeHistory}
        />
        <MessageList
          messages={session.messages}
          busy={session.busy}
          bottomRef={bottomRef}
          onRollback={session.restoreCheckpoint}
          onApprove={session.resolveApproval}
          onEdit={session.editMessage}
          onRetry={session.retryMessage}
          onFork={session.forkMessage}
        />

        <ReviewBar
          items={review.items}
          onUndo={session.restoreCheckpoint}
          onKeepAll={review.keepAll}
        />

        <Composer
          busy={session.busy}
          mode={session.mode}
          activeModel={session.activeModel}
          models={session.models}
          useCodebase={session.useCodebase}
          autoRun={session.autoRun}
          attachments={session.attachments}
          fileSuggestions={session.fileSuggestions}
          slashCommands={session.slashCommands}
          queuedPrompts={session.queuedPrompts}
          estimatedTokens={estimateTokens(session.messages)}
          onModeChange={session.setMode}
          onModelChange={session.selectModel}
          onUseCodebaseChange={session.setUseCodebase}
          onAutoRunChange={session.setAutoRun}
          onAddFile={session.addFileAttachment}
          onAddImage={session.addImageAttachment}
          onRemoveAttachment={session.removeAttachment}
          onRemoveQueued={session.removeQueuedPrompt}
          onSend={session.sendPrompt}
          onStop={session.cancelActiveRequest}
        />
      </div>
    </I18nProvider>
  );
};
