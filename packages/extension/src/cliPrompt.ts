import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { ChatViewProvider } from './chatViewProvider';

export function watchCliPrompt(context: vscode.ExtensionContext, chat: ChatViewProvider): void {
  const file = path.join(os.homedir(), '.t-nexus', 'cli-prompt.txt');
  const consume = async () => {
    if (!fs.existsSync(file)) {
      return;
    }
    const prompt = fs.readFileSync(file, 'utf8').trim();
    fs.unlinkSync(file);
    if (!prompt) {
      return;
    }
    await chat.focusChatView();
    chat.postUi('ui/focusInput');
    void vscode.env.clipboard.writeText(prompt);
    vscode.window.showInformationMessage(
      'CLI prompt copied. Paste into chat to run the local Agent.'
    );
  };
  const watcher = fs.watch(path.dirname(file), (_event, name) => {
    if (name === 'cli-prompt.txt') {
      void consume();
    }
  });
  context.subscriptions.push({ dispose: () => watcher.close() });
  void consume();
}
