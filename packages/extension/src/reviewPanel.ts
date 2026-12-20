import * as vscode from 'vscode';

export async function showReviewFindings(title: string, report: string): Promise<void> {
  const panel = vscode.window.createWebviewPanel(
    't-nexus.review',
    title,
    vscode.ViewColumn.Beside,
    { enableScripts: true }
  );
  const items = parseFindings(report);
  panel.webview.html = `<!DOCTYPE html>
<html><body style="font-family:var(--vscode-font-family);padding:16px;color:var(--vscode-foreground);background:var(--vscode-editor-background)">
  <h2>${escapeHtml(title)}</h2>
  ${
    items
      .map(
        (item) =>
          `<section style="border:1px solid var(--vscode-panel-border);border-radius:8px;padding:10px;margin:8px 0">
          <strong>${escapeHtml(item.severity)}</strong>
          <div>${escapeHtml(item.body)}</div>
          ${item.ref ? `<button data-ref="${escapeHtml(item.ref)}">${escapeHtml(item.ref)}</button>` : ''}
        </section>`
      )
      .join('') || `<pre style="white-space:pre-wrap">${escapeHtml(report)}</pre>`
  }
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('button[data-ref]').forEach((btn) => {
      btn.onclick = () => vscode.postMessage({ type: 'open', ref: btn.getAttribute('data-ref') });
    });
  </script>
</body></html>`;
  panel.webview.onDidReceiveMessage(async (msg: { type?: string; ref?: string }) => {
    if (msg.type !== 'open' || !msg.ref) {
      return;
    }
    const match = /^(.+?):(\d+)/.exec(msg.ref);
    if (!match) {
      return;
    }
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      return;
    }
    const uri = vscode.Uri.joinPath(folder.uri, match[1]);
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);
    const line = Math.max(0, Number(match[2]) - 1);
    editor.selection = new vscode.Selection(line, 0, line, 0);
    editor.revealRange(new vscode.Range(line, 0, line, 0));
  });
}

function parseFindings(report: string): Array<{ severity: string; body: string; ref?: string }> {
  const chunks = report.split(/\n(?=\[?(?:CRITICAL|HIGH|MEDIUM|LOW|INFO))/i);
  return chunks
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .slice(0, 40)
    .map((chunk) => {
      const severity = (
        /\[?(CRITICAL|HIGH|MEDIUM|LOW|INFO)\]?/i.exec(chunk)?.[1] || 'INFO'
      ).toUpperCase();
      const ref = /([A-Za-z0-9_./-]+\.[A-Za-z0-9]+):(\d+)/.exec(chunk);
      return { severity, body: chunk, ref: ref ? `${ref[1]}:${ref[2]}` : undefined };
    });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
