import React, { useEffect, useRef } from 'react';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageItem } from './components/MessageItem';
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
      />

      <main className="tnexus-messages">
        {session.messages.length === 0 && (
          <div className="tnexus-empty">
            Ask T-Nexus IDE anything about your codebase. Switch between <strong>Agent</strong>{' '}
            (autonomous tools + rollback checkpoints) and <strong>Chat</strong> (
            <code>@Codebase</code>
            ).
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
        onModeChange={session.setMode}
        onUseCodebaseChange={session.setUseCodebase}
        onSend={session.sendPrompt}
        onStop={session.cancelActiveRequest}
      />
    </div>
  );
};
