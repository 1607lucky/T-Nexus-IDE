import type { InlineCompletionParams, InlineCompletionResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getCompletionLlmConfig, isCompletionEnabled } from './config';
import { isTabSnoozed } from './editorAi';
import { DaemonClient } from './daemonClient';
import { formatRecentEdits } from './nextEdit';

const DEBOUNCE_MS = 250;
const MAX_CACHE_ENTRIES = 64;

let pendingHint:
  | {
      uri: string;
      line: number;
      docs: vscode.MarkdownString;
    }
  | undefined;

const tabDiffDeco = vscode.window.createTextEditorDecorationType({
  after: {
    color: 'rgba(46, 160, 67, 0.95)',
    margin: '0 0 0 1.5em',
  },
});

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
      if (!isCompletionEnabled(document.languageId) || isTabSnoozed()) {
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
        pendingHint = {
          uri: document.uri.toString(),
          line: position.line,
          docs: completionDocs(document.lineAt(position.line).text, cached),
        };
        paintTabDiff(document, position, cached);
        return [new vscode.InlineCompletionItem(cached, new vscode.Range(position, position))];
      }

      const ticket = ++latestTicket;
      await new Promise((r) => setTimeout(r, DEBOUNCE_MS));
      if (token.isCancellationRequested || ticket !== latestTicket) {
        return [];
      }

      const recent = formatRecentEdits();
      const diags = vscode.languages
        .getDiagnostics(document.uri)
        .slice(0, 8)
        .map((d) => `${d.range.start.line + 1}: ${d.message}`)
        .join('\n');
      const enrichedPrefix = [
        recent ? `// Recent edits:\n${recent}` : '',
        diags ? `// Diagnostics:\n${diags}` : '',
        prefix,
      ]
        .filter(Boolean)
        .join('\n\n');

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
        const lineEnd = document.lineAt(position.line).range.end;
        const range =
          res.replace_to_eol && lineEnd.character > position.character
            ? new vscode.Range(position, lineEnd)
            : new vscode.Range(position, position);
        const item = new vscode.InlineCompletionItem(res.completion, range);
        item.command = { command: 't-nexus.autoImportAfterTab', title: 'Auto-import' };
        pendingHint = {
          uri: document.uri.toString(),
          line: position.line,
          docs: completionDocs(
            document.lineAt(position.line).text,
            res.completion,
            Boolean(res.replace_to_eol),
            position.character
          ),
        };
        paintTabDiff(document, position, res.completion, Boolean(res.replace_to_eol));
        return [item];
      } catch (err) {
        console.debug('[T-Nexus IDE] Inline completion skipped:', err);
        return [];
      }
    },
  };

  context.subscriptions.push(
    tabDiffDeco,
    vscode.window.onDidChangeTextEditorSelection(() => clearTabDiff()),
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider),
    vscode.languages.registerHoverProvider(
      { pattern: '**' },
      {
        provideHover(document, position) {
          if (
            !pendingHint ||
            pendingHint.uri !== document.uri.toString() ||
            pendingHint.line !== position.line
          ) {
            return undefined;
          }
          return new vscode.Hover(pendingHint.docs);
        },
      }
    )
  );
}

function paintTabDiff(
  document: vscode.TextDocument,
  position: vscode.Position,
  completion: string,
  replaceToEol = false
): void {
  const editor = vscode.window.visibleTextEditors.find(
    (ed) => ed.document.uri.toString() === document.uri.toString()
  );
  if (!editor) {
    return;
  }
  const oldText = replaceToEol ? document.lineAt(position.line).text.slice(position.character) : '';
  const preview = `${oldText ? `- ${oldText}  ` : ''}+ ${completion.split('\n')[0]}`;
  editor.setDecorations(tabDiffDeco, [
    {
      range: new vscode.Range(position, position),
      renderOptions: { after: { contentText: `  ${preview}` } },
    },
  ]);
}

function clearTabDiff(): void {
  for (const editor of vscode.window.visibleTextEditors) {
    editor.setDecorations(tabDiffDeco, []);
  }
}

function completionDocs(
  line: string,
  completion: string,
  replaceToEol = false,
  character = line.length
): vscode.MarkdownString {
  const oldText = replaceToEol ? line.slice(character) : '';
  return new vscode.MarkdownString(
    [
      '```diff',
      oldText ? `- ${oldText}` : '- ',
      `+ ${completion}`,
      '```',
      '',
      '_Cmd+→ accepts the next word._',
    ].join('\n')
  );
}
