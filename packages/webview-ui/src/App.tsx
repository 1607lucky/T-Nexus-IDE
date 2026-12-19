import React, { useEffect, useRef } from 'react';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageItem } from './components/MessageItem';
import { SessionDrawer } from './components/SessionDrawer';
import { useNexusSession } from './hooks/useNexusSession';

export const App: React.FC = () => {
  const session = useNexusSession();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages]);

  return (
    <div className="tnexus-root">
      <Header
        indexing={session.indexing}
        indexLabel={session.indexLabel}
        onReindex={session.triggerReindex}
        onNewSession={session.startNewSession}
        onToggleHistory={() => session.setHistoryOpen((prev) => !prev)}
      />

      <SessionDrawer
        open={session.historyOpen}
        activeSessionId={session.sessionId}
        sessions={session.sessions}
        onSelect={session.loadSession}
        onDelete={session.deleteSession}
        onClose={() => session.setHistoryOpen(false)}
      />

      <main className="tnexus-messages">
        {session.messages.length === 0 && (
          <div className="tnexus-empty">
            Ask T-Nexus IDE anything about your codebase. Select code and press <code>Cmd+L</code>{' '}
            to attach it, type <code>@</code> to reference files, or switch between{' '}
            <strong>Agent</strong> and <strong>Chat</strong>.
          </div>
        )}
        {session.messages.map((m) => (
          <MessageItem key={m.id} message={m} onRollback={session.restoreCheckpoint} />
        ))}
        <div ref={bottomRef} />
      </main>

      <Composer
        busy={session.busy}
        mode={session.mode}
        useCodebase={session.useCodebase}
        attachments={session.attachments}
        fileSuggestions={session.fileSuggestions}
        onModeChange={session.setMode}
        onUseCodebaseChange={session.setUseCodebase}
        onAddFile={session.addFileAttachment}
        onRemoveAttachment={session.removeAttachment}
        onSend={session.sendPrompt}
        onStop={session.cancelActiveRequest}
      />
    </div>
  );
};
