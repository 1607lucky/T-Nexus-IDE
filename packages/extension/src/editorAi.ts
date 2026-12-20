import * as vscode from 'vscode';
import { getModelPresets, setActiveModel } from './config';
import { ChatViewProvider } from './chatViewProvider';

export let tabSnoozeUntil = 0;

export function isTabSnoozed(): boolean {
  return Date.now() < tabSnoozeUntil;
}

export function registerEditorAi(
  context: vscode.ExtensionContext,
  chatProvider: ChatViewProvider
): void {
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 't-nexus.tabStatusMenu';
  status.text = '$(sparkle) T-Nexus';
  status.tooltip = 'T-Nexus IDE · Tab / Index / Model';
  status.show();
  tabSnoozeUntil = 0;

  const codeActions: vscode.CodeActionProvider = {
    provideCodeActions(document, _range, ctx) {
      return ctx.diagnostics.slice(0, 3).map((d) => {
        const action = new vscode.CodeAction(
          `Fix with T-Nexus: ${d.message}`,
          vscode.CodeActionKind.QuickFix
        );
        action.command = {
          command: 't-nexus.fixWithAi',
          title: 'Fix with AI',
          arguments: [document.uri, d],
        };
        action.diagnostics = [d];
        return action;
      });
    },
  };

  context.subscriptions.push(
    status,
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, codeActions),
    vscode.commands.registerCommand('t-nexus.addToChat', () => {
      const terminal = vscode.window.activeTerminal as
        (vscode.Terminal & { selection?: string }) | undefined;
      const selected = terminal?.selection?.trim();
      if (selected) {
        return chatProvider.focusChatView({
          id: `term-sel-${Date.now()}`,
          kind: 'terminal',
          filePath: 'terminal',
          content: selected,
        });
      }
      return chatProvider.focusChatView();
    }),
    vscode.commands.registerCommand('t-nexus.explainSelection', () =>
      chatProvider.focusChatView({
        id: `explain-${Date.now()}`,
        kind: 'snippet',
        filePath: 'selection',
        content: vscode.window.activeTextEditor?.document.getText(
          vscode.window.activeTextEditor.selection
        ),
      })
    ),
    vscode.commands.registerCommand(
      't-nexus.fixWithAi',
      (_uri?: vscode.Uri, diag?: vscode.Diagnostic) => {
        const editor = vscode.window.activeTextEditor;
        const message = diag?.message ?? 'Fix the diagnostics in the current file.';
        return chatProvider.focusChatView({
          id: `fix-${Date.now()}`,
          kind: 'diagnostics',
          filePath: 'diagnostics',
          content: `${editor ? vscode.workspace.asRelativePath(editor.document.uri) : ''}: ${message}`,
        });
      }
    ),
    vscode.commands.registerCommand('t-nexus.newChat', async () => {
      await chatProvider.focusChatView();
      chatProvider.postUi('ui/newChat');
    }),
    vscode.commands.registerCommand('t-nexus.cycleMode', async () => {
      await chatProvider.focusChatView();
      chatProvider.postUi('ui/cycleMode');
    }),
    vscode.commands.registerCommand('t-nexus.tabStatusMenu', async () => {
      const picked = await vscode.window.showQuickPick(
        ['Toggle Tab completion', 'Snooze Tab for 1 hour', 'Open settings'],
        { placeHolder: 'Tab / T-Nexus status' }
      );
      const cfg = vscode.workspace.getConfiguration('tnexus');
      if (picked === 'Toggle Tab completion') {
        const enabled = cfg.get<boolean>('completion.enabled', true);
        await cfg.update('completion.enabled', !enabled, vscode.ConfigurationTarget.Global);
        status.text = !enabled ? '$(sparkle) Tab on' : '$(sparkle) Tab off';
      } else if (picked === 'Snooze Tab for 1 hour') {
        tabSnoozeUntil = Date.now() + 3_600_000;
        status.text = '$(sparkle) Tab snoozed';
      } else if (picked === 'Open settings') {
        await vscode.commands.executeCommand('t-nexus.openSettingsMenu');
      }
    }),
    vscode.languages.registerHoverProvider(
      { scheme: 'file' },
      {
        provideHover(document, position) {
          const range = document.getWordRangeAtPosition(position);
          if (!range) {
            return undefined;
          }
          const word = document.getText(range);
          return new vscode.Hover(
            new vscode.MarkdownString(
              `[Explain \`${word}\` with T-Nexus](command:t-nexus.explainSelection)`
            )
          );
        },
      }
    ),
    vscode.commands.registerCommand('t-nexus.cycleModel', async () => {
      const { models, activeModel } = getModelPresets();
      const idx = Math.max(0, models.indexOf(activeModel));
      const next = models[(idx + 1) % models.length];
      if (next) {
        await setActiveModel(next);
        status.text = `$(sparkle) ${next}`;
      }
    }),
    vscode.commands.registerCommand('t-nexus.toggleAgentLayout', async () => {
      await chatProvider.focusChatView();
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
      await vscode.commands.executeCommand('workbench.action.closePanel');
      await vscode.commands.executeCommand('workbench.action.toggleAuxiliaryBar');
    }),
    vscode.commands.registerCommand('t-nexus.openBrowser', async () => {
      const url = await vscode.window.showInputBox({ prompt: 'URL to open' });
      if (url) {
        await vscode.commands.executeCommand('simpleBrowser.show', url);
      }
    }),
    vscode.commands.registerCommand('t-nexus.acceptTabWord', async () => {
      await vscode.commands.executeCommand('editor.action.inlineSuggest.acceptNextWord');
    })
  );
}

export function registerIndexWatchers(
  context: vscode.ExtensionContext,
  rebuild: (root: string) => void
): void {
  const bump = (uri: vscode.Uri) => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder) {
      rebuild(folder.uri.fsPath);
    }
  };
  context.subscriptions.push(
    vscode.workspace.onDidCreateFiles((e) => e.files.forEach(bump)),
    vscode.workspace.onDidDeleteFiles((e) => e.files.forEach(bump)),
    vscode.workspace.onDidRenameFiles((e) => e.files.forEach((f) => bump(f.newUri)))
  );
}
