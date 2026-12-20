import * as vscode from 'vscode';

export async function promptTerminalInstruction(): Promise<string | undefined> {
  const terminal = vscode.window.activeTerminal;
  terminal?.show(true);
  const panel = vscode.window.createWebviewPanel(
    't-nexus.terminalPrompt',
    terminal ? `Terminal · ${terminal.name}` : 'Terminal Cmd+K',
    { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
    { enableScripts: true }
  );
  panel.webview.html = terminalPromptHtml(terminal?.name ?? 'Terminal');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value?: string) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value?.trim() || undefined);
      panel.dispose();
    };
    panel.onDidDispose(() => finish(undefined));
    panel.webview.onDidReceiveMessage((msg: { type?: string; text?: string }) => {
      if (msg.type === 'submit') {
        finish(msg.text);
      } else if (msg.type === 'cancel') {
        finish(undefined);
      }
    });
  });
}

function terminalPromptHtml(name: string): string {
  return `<!DOCTYPE html>
<html><body style="font-family:var(--vscode-font-family);padding:12px;color:var(--vscode-foreground);background:var(--vscode-terminal-background, var(--vscode-editor-background))">
  <div style="opacity:.7;font-size:12px;margin-bottom:8px">${escapeHtml(name)} · describe the command</div>
  <input id="q" autofocus style="width:100%;padding:8px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-focusBorder)" placeholder="e.g. find rust files changed today" />
  <script>
    const vscode = acquireVsCodeApi();
    const input = document.getElementById('q');
    input.focus();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') vscode.postMessage({ type: 'submit', text: input.value });
      if (e.key === 'Escape') vscode.postMessage({ type: 'cancel' });
    });
  </script>
</body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
