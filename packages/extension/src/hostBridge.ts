import * as vscode from 'vscode';
import { DaemonClient } from './daemonClient';
import { ChatViewProvider } from './chatViewProvider';
import { runHostBrowser } from './hostBrowser';
import { runHostCommand } from './hostTerminal';

export function registerHostBridge(
  context: vscode.ExtensionContext,
  daemon: DaemonClient,
  chat: ChatViewProvider
): void {
  const listener = (method: string, params: unknown) => {
    if (method !== 'agent/event') {
      return;
    }
    const payload = params as {
      session_id?: string;
      request_id?: string;
      event?: { kind?: string; command_id?: string };
    };
    const ev = payload.event;
    if (!ev?.kind) {
      return;
    }
    if (ev.kind === 'command_execute_requested') {
      void runHostCommand(daemon, ev as never, (delta) => {
        chat.postUi('agent/event', {
          session_id: payload.session_id,
          request_id: payload.request_id,
          event: { kind: 'tool_output_delta', tool_call_id: ev.command_id, delta },
        });
      });
    }
    if (ev.kind === 'browser_action_requested') {
      void runHostBrowser(daemon, ev as never);
    }
  };
  daemon.on('notification', listener);
  context.subscriptions.push({
    dispose: () => {
      daemon.off('notification', listener);
    },
  });
}
