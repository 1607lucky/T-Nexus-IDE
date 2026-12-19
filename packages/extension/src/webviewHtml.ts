import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export function buildWebviewHtml(webview: vscode.Webview, webviewDist: vscode.Uri): string {
  const scriptDiskPath = path.join(webviewDist.fsPath, 'assets', 'index.js');
  const styleDiskPath = path.join(webviewDist.fsPath, 'assets', 'index.css');

  if (!fs.existsSync(scriptDiskPath)) {
    return `<!DOCTYPE html>
      <html>
        <body style="font-family: sans-serif; padding: 16px; color: var(--vscode-foreground);">
          <h3>T-Nexus IDE</h3>
          <p>Webview UI is not built yet. Run <code>npm run build:webview</code> and reload the window.</p>
        </body>
      </html>`;
  }

  const scriptUri = webview.asWebviewUri(vscode.Uri.file(scriptDiskPath));
  const styleUri = fs.existsSync(styleDiskPath)
    ? `<link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.file(styleDiskPath))}">`
    : '';

  return `<!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource};">
        <title>T-Nexus IDE</title>
        ${styleUri}
      </head>
      <body>
        <div id="root"></div>
        <script type="module" src="${scriptUri}"></script>
      </body>
    </html>`;
}
