import React, { useEffect, useRef, useState } from 'react';
import { App as ChatApp } from '@chat/App';
import { I18nProvider } from '@chat/i18n';
import { postToHost } from '@chat/services/host';
import { dispatchChatAction } from './chatActions';
import { CommandPalette } from './CommandPalette';
import { ContextHeader } from './ContextHeader';
import { DiffModal } from './DiffModal';
import { EmptyStage } from './EmptyStage';
import { InspectorDrawer } from './InspectorDrawer';
import { NewSessionModal } from './NewSessionModal';
import { AppRoute, initialSessionId, readRoute, writeRoute } from './sessionUrl';
import { SettingsPage } from './SettingsPage';
import { ProjectPage } from './ProjectPage';
import { Sidebar } from './Sidebar';
import { ToastStack } from './Toast';
import { useWorkbench } from './useWorkbench';

export const WebIdeApp: React.FC = () => {
  const wb = useWorkbench();
  const activeTargetPath = wb.workspace?.workspace_file ?? wb.workspace?.primary ?? '';
  const [route, setRoute] = useState<AppRoute>(() => readRoute());
  const initialSessionRef = useRef<string | null>(initialSessionId());
  const restoredSessionRef = useRef(false);
  const settingsOpen = route.kind === 'settings';

  const openSettings = () => {
    setRoute({ kind: 'settings' });
    writeRoute({ kind: 'settings' }, 'push');
  };

  const closeSettings = () => {
    if (wb.snapshot?.sessionId) {
      setRoute({ kind: 'session', id: wb.snapshot.sessionId });
      writeRoute({ kind: 'session', id: wb.snapshot.sessionId }, 'push');
    } else {
      setRoute({ kind: 'home' });
      writeRoute({ kind: 'home' }, 'push');
    }
  };

  useEffect(() => {
    const sessionId = wb.snapshot?.sessionId;
    if (!sessionId) {
      return;
    }
    if (!restoredSessionRef.current) {
      restoredSessionRef.current = true;
      const urlId = initialSessionRef.current;
      if (urlId && urlId !== sessionId) {
        dispatchChatAction({ action: 'loadSession', id: urlId });
        return;
      }
      if (!settingsOpen) {
        setRoute({ kind: 'session', id: sessionId });
        writeRoute({ kind: 'session', id: sessionId }, 'replace');
      }
      return;
    }
    if (settingsOpen) {
      return;
    }
    setRoute({ kind: 'session', id: sessionId });
    writeRoute({ kind: 'session', id: sessionId }, 'push');
  }, [wb.snapshot?.sessionId, settingsOpen]);

  useEffect(() => {
    const onOpen = () => openSettings();
    window.addEventListener('tnexus-open-settings', onOpen);
    return () => window.removeEventListener('tnexus-open-settings', onOpen);
  });

  useEffect(() => {
    const onPopState = () => {
      const next = readRoute();
      setRoute(next);
      if (next.kind === 'session' && next.id !== wb.snapshot?.sessionId) {
        dispatchChatAction({ action: 'loadSession', id: next.id });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [wb.snapshot?.sessionId]);

  if (settingsOpen) {
    return (
      <div className="tn-workbench">
        <SettingsPage onClose={closeSettings} onSaved={wb.setSettings} onNotify={wb.toast.push} />
        <ToastStack items={wb.toast.toasts} onDismiss={wb.toast.dismiss} />
      </div>
    );
  }

  return (
    <div className="tn-workbench">
      <Sidebar
        collapsed={wb.sidebarCollapsed}
        targets={wb.targets}
        tabs={wb.snapshot?.tabs ?? []}
        sessions={wb.snapshot?.sessions ?? []}
        activeSessionId={wb.snapshot?.sessionId ?? ''}
        activeTargetPath={activeTargetPath}
        resolvedTheme={wb.resolvedTheme}
        onToggleCollapse={() => wb.setSidebarCollapsed((prev) => !prev)}
        onNewSession={wb.openNewSession}
        onQuickNewSession={(target) => void wb.confirmNewSession(target, '', 'agent')}
        onRemoveTarget={wb.handleRemoveTarget}
        onSelectSession={wb.selectUnifiedSession}
        onDeleteSession={(id) => {
          dispatchChatAction({ action: 'deleteSession', id });
          dispatchChatAction({ action: 'closeTab', id });
        }}
        onRenameSession={(id, title) => dispatchChatAction({ action: 'renameSession', id, title })}
        onPinSession={(id) => dispatchChatAction({ action: 'pinSession', id })}
        onOpenSettings={() => openSettings()}
        onToggleTheme={wb.toggleTheme}
        onOpenProject={(path) => {
          setRoute({ kind: 'project', path });
          writeRoute({ kind: 'project', path }, 'push');
        }}
      />

      <main className="tn-main">
        {route.kind === 'project' ? (
          <ProjectPage
            path={route.path}
            workspace={wb.workspace}
            targets={wb.targets}
            tabs={wb.snapshot?.tabs ?? []}
            sessions={wb.snapshot?.sessions ?? []}
            activeSessionId={wb.snapshot?.sessionId ?? ''}
            onBack={() => {
              const next = wb.snapshot?.sessionId
                ? ({ kind: 'session', id: wb.snapshot.sessionId } as AppRoute)
                : ({ kind: 'home' } as AppRoute);
              setRoute(next);
              writeRoute(next, 'push');
            }}
            onNewSession={(target) => wb.openNewSession(target)}
            onSelectSession={(item) => {
              wb.selectUnifiedSession(item);
              const next = item.isOpenTab
                ? ({ kind: 'session', id: item.id } as AppRoute)
                : ({ kind: 'home' } as AppRoute);
              setRoute(next);
              writeRoute(next, 'push');
            }}
            onDeleteSession={(id) => {
              dispatchChatAction({ action: 'deleteSession', id });
              dispatchChatAction({ action: 'closeTab', id });
            }}
            onRenameSession={(id, title) =>
              dispatchChatAction({ action: 'renameSession', id, title })
            }
            onPinSession={(id) => dispatchChatAction({ action: 'pinSession', id })}
            onOpenInEditor={() =>
              wb.openEditor(route.path === '__unbound__' ? undefined : route.path)
            }
            onAddFolder={() => void wb.addFolderToWorkspace()}
          />
        ) : (
          <>
            <ContextHeader
              title={wb.snapshot?.title ?? '新对话'}
              workspace={wb.workspace}
              editorName={wb.settings?.external_editor ?? 'cursor'}
              sidebarCollapsed={wb.sidebarCollapsed}
              inspectorOpen={wb.inspectorOpen}
              changeCount={wb.snapshot?.checkpoints.length ?? 0}
              canExport={(wb.snapshot?.messageCount ?? 0) > 0}
              onExpandSidebar={() => wb.setSidebarCollapsed(false)}
              onRenameTitle={(title) => {
                if (wb.snapshot?.sessionId) {
                  dispatchChatAction({ action: 'renameSession', id: wb.snapshot.sessionId, title });
                }
              }}
              onSwitchTarget={wb.openBindTarget}
              onAddFolder={() => void wb.addFolderToWorkspace()}
              onOpenInEditor={() => wb.openEditor()}
              onExport={() => {
                dispatchChatAction({ action: 'export' });
                wb.toast.push('已复制 Markdown 到剪贴板', 'success');
              }}
              onOpenPalette={() => wb.setPaletteOpen(true)}
              onToggleInspector={() => wb.setInspectorOpen((prev) => !prev)}
              runningSessions={(wb.snapshot?.tabs ?? [])
                .filter((tab) => tab.busy)
                .map((tab) => ({ id: tab.id, title: tab.title }))}
              onSelectSession={(id) => dispatchChatAction({ action: 'selectTab', id })}
              indexing={wb.snapshot?.indexing ?? false}
              indexLabel={wb.snapshot?.indexLabel ?? ''}
              onReindex={() => dispatchChatAction({ action: 'reindex' })}
            />

            <div className="tn-stage">
              {!wb.hydrated ? (
                <div className="tn-stage-loading" />
              ) : (
                <div className="tn-chat-host">
                  <I18nProvider language={wb.settings?.language ?? 'zh-CN'}>
                    <ChatApp
                      hideHeader
                      emptySlot={
                        <EmptyStage
                          workspace={wb.workspace}
                          onNewSession={() => wb.openNewSession()}
                          onQuickUnbound={wb.startUnboundSession}
                          onOpenSettings={() => openSettings()}
                          onQuickPrompt={(text) =>
                            dispatchChatAction({ action: 'sendPrompt', text })
                          }
                        />
                      }
                      onRequestNewSession={() => wb.openNewSession()}
                      onSessionTargetChange={wb.handleSessionTargetChange}
                      onStateSnapshot={wb.setSnapshot}
                    />
                  </I18nProvider>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      <InspectorDrawer
        open={wb.inspectorOpen}
        workspace={wb.workspace}
        checkpoints={wb.snapshot?.checkpoints ?? []}
        todos={wb.snapshot?.todos ?? []}
        indexing={wb.snapshot?.indexing ?? false}
        indexLabel={wb.snapshot?.indexLabel ?? ''}
        activeTab={wb.snapshot?.tabs.find((t) => t.id === wb.snapshot?.sessionId)}
        onClose={() => wb.setInspectorOpen(false)}
        onOpenPath={wb.openEditor}
        onUndoCheckpoint={(id) => dispatchChatAction({ action: 'restoreCheckpoint', id })}
        onKeepCheckpoint={(id) => dispatchChatAction({ action: 'keepCheckpoint', id })}
        onKeepAll={() => dispatchChatAction({ action: 'keepAllCheckpoints' })}
        onReindex={() => dispatchChatAction({ action: 'reindex' })}
        onOpenDiff={wb.setActiveDiff}
        onNotify={wb.toast.push}
      />

      <NewSessionModal
        open={wb.newSessionOpen}
        intent={wb.modalIntent}
        currentWorkspace={wb.workspace}
        presetTarget={wb.presetTarget}
        onClose={() => wb.setNewSessionOpen(false)}
        onConfirm={wb.confirmNewSession}
        onNotify={wb.toast.push}
      />

      <CommandPalette
        open={wb.paletteOpen}
        targets={wb.targets}
        sessions={wb.snapshot?.sessions ?? []}
        onClose={() => wb.setPaletteOpen(false)}
        onNewSession={() => wb.openNewSession()}
        onOpenSettings={() => openSettings()}
        onOpenEditor={() => wb.openEditor()}
        onToggleTheme={wb.toggleTheme}
        onToggleInspector={() => wb.setInspectorOpen((prev) => !prev)}
        onSwitchTarget={(target) => void wb.confirmNewSession(target, '', 'agent')}
        onSelectSession={(id) => dispatchChatAction({ action: 'loadSession', id })}
      />

      <DiffModal
        diff={wb.activeDiff}
        checkpoints={wb.snapshot?.checkpoints ?? []}
        theme={wb.resolvedTheme}
        onClose={() => wb.setActiveDiff(null)}
        onSelectCheckpoint={(cp) => {
          if (cp.filePath) {
            postToHost('checkpoint/diff', {
              checkpointId: cp.checkpointId,
              filePath: cp.filePath,
            });
          }
        }}
        onOpenInEditor={(filePath) => wb.openEditor(filePath)}
        onUndo={(id) => dispatchChatAction({ action: 'restoreCheckpoint', id })}
        onKeep={(id) => dispatchChatAction({ action: 'keepCheckpoint', id })}
      />

      <ToastStack items={wb.toast.toasts} onDismiss={wb.toast.dismiss} />
    </div>
  );
};
