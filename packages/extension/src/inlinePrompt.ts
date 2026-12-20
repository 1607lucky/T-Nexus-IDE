import * as vscode from 'vscode';

let pending:
  | {
      resolve: (value: string | undefined) => void;
      thread: vscode.CommentThread;
    }
  | undefined;

export function registerInlinePrompt(context: vscode.ExtensionContext): vscode.CommentController {
  const controller = vscode.comments.createCommentController('tnexus-inline', 'T-Nexus Cmd+K');
  controller.options = {
    prompt: 'Edit selected code. Prefix with ? to ask only.',
    placeHolder: 'Describe the change',
  };
  controller.commentingRangeProvider = {
    provideCommentingRanges() {
      return [];
    },
  };
  context.subscriptions.push(
    controller,
    vscode.commands.registerCommand('t-nexus.inlineCommentSubmit', (reply: vscode.CommentReply) => {
      const text = reply?.text?.trim();
      reply?.thread?.dispose();
      pending?.resolve(text || undefined);
      pending = undefined;
    })
  );
  return controller;
}

export async function promptInlineInstruction(
  controller: vscode.CommentController,
  editor: vscode.TextEditor
): Promise<string | undefined> {
  pending?.thread.dispose();
  pending?.resolve(undefined);
  const range = editor.selection.isEmpty
    ? editor.document.lineAt(editor.selection.active.line).range
    : new vscode.Range(editor.selection.start, editor.selection.end);
  const thread = controller.createCommentThread(editor.document.uri, range, []);
  thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
  thread.canReply = true;
  thread.label = 'Cmd+K';
  thread.contextValue = 'tnexus-inline';
  return new Promise((resolve) => {
    pending = { resolve, thread };
  });
}
