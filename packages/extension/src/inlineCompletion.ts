import type { InlineCompletionParams, InlineCompletionResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getCompletionLlmConfig, isCompletionEnabled } from './config';
import { DaemonClient } from './daemonClient';
import { formatRecentEdits } from './nextEdit';

const DEBOUNCE_MS = 250;
const MAX_CACHE_ENTRIES = 64;

function makeCacheKey(filePath: string, prefix: string, suffix: string): string {
  return `${filePath}\0${prefix.slice(-240)}\0${suffix.slice(0, 80)}`;
}

function putCache(cache: Map<string, string>, key: string, value: string): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
}

export function registerInlineCompletion(
  context: vscode.ExtensionContext,
  daemon: DaemonClient
): void {
  let latestTicket = 0;
  const cache = new Map<string, string>();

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

      const filePath = vscode.workspace.asRelativePath(document.uri);
      const prefixStartLine = Math.max(0, position.line - 30);
      const suffixEndLine = Math.min(document.lineCount - 1, position.line + 15);
      const prefix = document.getText(
        new vscode.Range(prefixStartLine, 0, position.line, position.character)
      );
      if (prefix.trim().length < 4) {
        return [];
      }
      const suffix = document.getText(
        new vscode.Range(
          position.line,
          position.character,
          suffixEndLine,
          document.lineAt(suffixEndLine).text.length
        )
      );

      const cacheKey = makeCacheKey(filePath, prefix, suffix);
      const cached = cache.get(cacheKey);
      if (cached) {
        return [new vscode.InlineCompletionItem(cached, new vscode.Range(position, position))];
      }

      const ticket = ++latestTicket;
      await new Promise((r) => setTimeout(r, DEBOUNCE_MS));
      if (token.isCancellationRequested || ticket !== latestTicket) {
        return [];
      }

      const recent = formatRecentEdits();
      const enrichedPrefix = recent ? `// Recent edits:\n${recent}\n\n${prefix}` : prefix;

      try {
        const params: InlineCompletionParams = {
          file_path: filePath,
          language_id: document.languageId,
          prefix: enrichedPrefix,
          suffix,
          config: getCompletionLlmConfig(),
        };
        const res = await daemon.request<InlineCompletionResult>('completion/inline', params);
        if (token.isCancellationRequested || ticket !== latestTicket || !res.completion) {
          return [];
        }
        putCache(cache, cacheKey, res.completion);
        const item = new vscode.InlineCompletionItem(
          res.completion,
          new vscode.Range(position, position)
        );
        item.command = { command: 't-nexus.autoImportAfterTab', title: 'Auto-import' };
        return [item];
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
