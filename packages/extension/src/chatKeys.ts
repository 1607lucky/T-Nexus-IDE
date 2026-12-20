import * as vscode from 'vscode';
import { captureActiveSelection, SelectionSnippet } from './contextBridge';
import { ChatViewProvider } from './chatViewProvider';

export function registerChatKeys(context: vscode.ExtensionContext, chat: ChatViewProvider): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('t-nexus.addSelectionToAgent', () =>
      addSelectionToAgent(chat, true)
    ),
    vscode.commands.registerCommand('t-nexus.addSelectionToChat', () =>
      addSelectionToAgent(chat, false)
    ),
    vscode.commands.registerCommand('t-nexus.toggleChat', () => toggleChat(chat)),
    vscode.commands.registerCommand('t-nexus.openModeMenu', async () => {
      await chat.focusChatView();
      chat.postUi('ui/openModeMenu');
    }),
    vscode.commands.registerCommand('t-nexus.prevChat', async () => {
      await chat.focusChatView();
      chat.postUi('ui/prevTab');
    }),
    vscode.commands.registerCommand('t-nexus.nextChat', async () => {
      await chat.focusChatView();
      chat.postUi('ui/nextTab');
    }),
    vscode.commands.registerCommand('t-nexus.closeChat', async () => {
      await chat.focusChatView();
      chat.postUi('ui/closeTab');
    }),
    vscode.commands.registerCommand('t-nexus.cancelChat', () => {
      chat.postUi('ui/cancel');
    })
  );
}

async function toggleChat(chat: ChatViewProvider): Promise<void> {
  const snippet = captureSelectionOrTerminal();
  if (snippet) {
    chat.postUi('ui/newChat');
    await chat.focusChatView(snippet);
    return;
  }
  await vscode.commands.executeCommand('workbench.action.toggleAuxiliaryBar');
}

async function addSelectionToAgent(chat: ChatViewProvider, newChat: boolean): Promise<void> {
  const snippet = captureSelectionOrTerminal();
  if (newChat && snippet) {
    chat.postUi('ui/newChat');
  }
  await chat.focusChatView(snippet ?? undefined);
}

function captureSelectionOrTerminal(): SelectionSnippet | null {
  const editor = vscode.window.activeTextEditor;
  if (editor && !editor.selection.isEmpty) {
    return captureActiveSelection();
  }
  const terminal = vscode.window.activeTerminal as
    (vscode.Terminal & { selection?: string }) | undefined;
  const selected = terminal?.selection?.trim();
  if (!selected) {
    return captureActiveSelection();
  }
  return {
    id: `term-sel-${Date.now()}`,
    kind: 'terminal',
    filePath: 'terminal',
    content: selected,
  };
}
