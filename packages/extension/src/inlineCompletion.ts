import type { InlineCompletionParams, InlineCompletionResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig, isCompletionEnabled } from './config';
import { DaemonClient } from './daemonClient';

const DEBOUNCE_MS = 350;

export function registerInlineCompletion(
  context: vscode.ExtensionContext,
  daemon: DaemonClient
): void {
  let latestTicket = 0;

  const provider: vscode.InlineCompletionItemProvider = {
    async provideInlineCompletionItems(
      document: vscode.TextDocument,
      position: vscode.Position,
      _ctx: vscode.InlineCompletionContext,
      token: vscode.CancellationToken
    ): Promise<vscode.InlineCompletionItem[]> {
      if (!isCompletionEnabled()) {
        return [];
      }

      const ticket = ++latestTicket;
      await new Promise((r) => setTimeout(r, DEBOUNCE_MS));
      if (token.isCancellationRequested || ticket !== latestTicket) {
        return [];
      }

      const prefixStartLine = Math.max(0, position.line - 30);
      const suffixEndLine = Math.min(document.lineCount - 1, position.line + 15);

      const prefix = document.getText(
        new vscode.Range(prefixStartLine, 0, position.line, position.character)
      );
      const suffix = document.getText(
        new vscode.Range(
          position.line,
          position.character,
          suffixEndLine,
          document.lineAt(suffixEndLine).text.length
        )
      );

      if (prefix.trim().length < 4) {
        return [];
      }

      const llmConfig = getLlmConfig();

      try {
        const params: InlineCompletionParams = {
          file_path: vscode.workspace.asRelativePath(document.uri),
          language_id: document.languageId,
          prefix,
          suffix,
          config: llmConfig,
        };
        const res = await daemon.request<InlineCompletionResult>('completion/inline', params);

        if (token.isCancellationRequested || !res.completion) {
          return [];
        }

        return [
          new vscode.InlineCompletionItem(res.completion, new vscode.Range(position, position)),
        ];
      } catch (err) {
        console.debug('[T-Nexus IDE] Inline completion skipped:', err);
        return [];
      }
    },
  };

  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider)
  );
}
