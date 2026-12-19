import type { InlineEditParams, InlineEditResult } from '@t-nexus/shared-protocol';
import * as vscode from 'vscode';
import { getLlmConfig } from './config';
import { DaemonClient } from './daemonClient';

interface ConflictBlock {
  startLine: number;
  endLine: number;
}

const CONTEXT_LINES = 20;

export function findConflictBlocks(doc: vscode.TextDocument): ConflictBlock[] {
  const blocks: ConflictBlock[] = [];
  let start = -1;
  let sawSeparator = false;

  for (let i = 0; i < doc.lineCount; i++) {
    const text = doc.lineAt(i).text;
    if (text.startsWith('<<<<<<<')) {
      start = i;
      sawSeparator = false;
    } else if (start >= 0 && text.startsWith('=======')) {
      sawSeparator = true;
    } else if (start >= 0 && sawSeparator && text.startsWith('>>>>>>>')) {
      blocks.push({ startLine: start, endLine: i });
      start = -1;
      sawSeparator = false;
    }
  }
  return blocks;
}

class MergeConflictCodeLensProvider implements vscode.CodeLensProvider {
  public provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    return findConflictBlocks(document).map((block) => {
      const range = new vscode.Range(block.startLine, 0, block.startLine, 0);
      return new vscode.CodeLens(range, {
        title: '$(sparkle) Resolve with T-Nexus AI',
        tooltip: 'Ask T-Nexus IDE to cleanly merge both sides of this Git conflict',
        command: 't-nexus.resolveConflict',
        arguments: [document.uri, block.startLine, block.endLine],
      });
    });
  }
}

async function resolveConflictCommand(
  daemon: DaemonClient,
  uri: vscode.Uri,
  startLine: number,
  endLine: number
): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(uri);
  const conflictRange = new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).text.length);
  const prefixStart = Math.max(0, startLine - CONTEXT_LINES);
  const suffixEnd = Math.min(doc.lineCount - 1, endLine + CONTEXT_LINES);

  const prefix = doc.getText(new vscode.Range(prefixStart, 0, startLine, 0));
  const selection = doc.getText(conflictRange);
  const suffix = doc.getText(
    new vscode.Range(
      endLine,
      doc.lineAt(endLine).text.length,
      suffixEnd,
      doc.lineAt(suffixEnd).text.length
    )
  );

  const resolved = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'T-Nexus IDE: Resolving merge conflict...',
      cancellable: false,
    },
    async () => {
      const params: InlineEditParams = {
        file_path: vscode.workspace.asRelativePath(uri),
        language_id: doc.languageId,
        prefix,
        selection,
        suffix,
        instruction:
          'Resolve this Git merge conflict cleanly by combining the intended changes from both sides. Remove all <<<<<<<, =======, and >>>>>>> markers. Return ONLY the resolved replacement code with no markdown fences.',
        config: getLlmConfig(),
      };
      const res = await daemon.request<InlineEditResult>('edit/inline', params);
      return stripMarkdownFences(res.replacement);
    }
  );

  const edit = new vscode.WorkspaceEdit();
  edit.replace(uri, conflictRange, resolved);
  const applied = await vscode.workspace.applyEdit(edit);
  if (applied) {
    vscode.window.showInformationMessage('T-Nexus IDE resolved merge conflict (Cmd+Z to undo).');
  }
}

function stripMarkdownFences(text: string): string {
  const trimmed = text.trim();
  const match = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(trimmed);
  return match ? match[1] : text;
}

export function registerMergeConflictResolver(
  context: vscode.ExtensionContext,
  daemon: DaemonClient
): void {
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file' },
      new MergeConflictCodeLensProvider()
    ),
    vscode.commands.registerCommand(
      't-nexus.resolveConflict',
      async (uri: vscode.Uri, startLine: number, endLine: number) => {
        try {
          await resolveConflictCommand(daemon, uri, startLine, endLine);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          vscode.window.showErrorMessage(`Conflict resolution failed: ${message}`);
        }
      }
    )
  );
}
