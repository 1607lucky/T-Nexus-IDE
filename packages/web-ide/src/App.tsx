import React from 'react';
import { App as ChatApp } from '@chat/App';
import { I18nProvider } from '@chat/i18n';
import { postToExtension } from '@chat/services/vscode';
import { dispatchChatAction } from './chatActions';
import { CommandPalette } from './CommandPalette';
import { ContextHeader } from './ContextHeader';
import { DiffModal } from './DiffModal';
import { EmptyStage } from './EmptyStage';
import { InspectorDrawer } from './InspectorDrawer';
import { NewSessionModal } from './NewSessionModal';
import { SettingsModal } from './SettingsModal';
import { Sidebar } from './Sidebar';
import { ToastStack } from './Toast';
import { useWorkbench } from './useWorkbench';

export const WebIdeApp: React.FC = () => {
  const wb = useWorkbench();
  const activeTargetPath = wb.workspace?.workspace_file ?? wb.workspace?.primary ?? '';

  return (
    <div className="tn-workbench">
      <Sidebar
        collapsed={wb.sidebarCollapsed}
        targets={wb.targets}
        tabs={wb.snapshot?.tabs ?? []}
        sessions={wb.snapshot?.sessions ?? []}
        activeSessionId={wb.snapshot?.sessionId ?? ''}
        activeTargetPath={activeTargetPath}
        indexing={wb.snapshot?.indexing ?? false}
        indexLabel={wb.snapshot?.indexLabel ?? ''}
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
        onOpenSettings={() => wb.setSettingsOpen(true)}
        onToggleTheme={wb.toggleTheme}
        onReindex={() => dispatchChatAction({ action: 'reindex' })}
      />

      <main className="tn-main">
        <ContextHeader
          title={wb.snapshot?.title ?? '新对话'}
          workspace={wb.workspace}
          editorName={wb.settings?.external_editor ?? 'cursor'}
          sidebarCollapsed={wb.sidebarCollapsed}
          inspectorOpen={wb.inspectorOpen}
          changeCount={wb.snapshot?.checkpoints.length ?? 0}
          canExport={(wb.snapshot?.messageCount ?? 0) > 0}
          canCompact={!wb.snapshot?.busy && (wb.snapshot?.messageCount ?? 0) >= 4}
          onExpandSidebar={() => wb.setSidebarCollapsed(false)}
          onRenameTitle={(title) => {
            if (wb.snapshot?.sessionId) {
              dispatchChatAction({ action: 'renameSession', id: wb.snapshot.sessionId, title });
            }
          }}
          onSwitchTarget={wb.openBindTarget}
          onOpenInEditor={() => wb.openEditor()}
          onExport={() => {
            dispatchChatAction({ action: 'export' });
            wb.toast.push('已复制 Markdown 到剪贴板', 'success');
          }}
          onCompact={() => dispatchChatAction({ action: 'compact' })}
          onOpenPalette={() => wb.setPaletteOpen(true)}
          onToggleInspector={() => wb.setInspectorOpen((prev) => !prev)}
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
                      onOpenSettings={() => wb.setSettingsOpen(true)}
                      onQuickPrompt={(text) => dispatchChatAction({ action: 'sendPrompt', text })}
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

      <SettingsModal
        open={wb.settingsOpen}
        onClose={() => wb.setSettingsOpen(false)}
        onSaved={wb.setSettings}
        onNotify={wb.toast.push}
      />

      <CommandPalette
        open={wb.paletteOpen}
        targets={wb.targets}
        sessions={wb.snapshot?.sessions ?? []}
        onClose={() => wb.setPaletteOpen(false)}
        onNewSession={() => wb.openNewSession()}
        onOpenSettings={() => wb.setSettingsOpen(true)}
        onOpenEditor={() => wb.openEditor()}
        onToggleTheme={wb.toggleTheme}
        onToggleInspector={() => wb.setInspectorOpen((prev) => !prev)}
        onReindex={() => dispatchChatAction({ action: 'reindex' })}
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
            postToExtension('checkpoint/diff', {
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
