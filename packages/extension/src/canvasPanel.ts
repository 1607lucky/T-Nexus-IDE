import * as vscode from 'vscode';

export async function openCanvasPanel(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const uri = editor?.document.uri;
  const content =
    editor?.document.getText() || '# Canvas\n\nOpen a markdown or HTML file, then run Canvas.';
  const panel = vscode.window.createWebviewPanel(
    't-nexus.canvas',
    'T-Nexus Canvas',
    vscode.ViewColumn.Beside,
    { enableScripts: true }
  );
  const isHtml = editor?.document.languageId === 'html';
  panel.webview.html = canvasHtml(content, Boolean(isHtml));
  panel.webview.onDidReceiveMessage(async (msg: { type?: string; text?: string }) => {
    if (msg.type !== 'save' || !uri || typeof msg.text !== 'string') {
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    const doc = await vscode.workspace.openTextDocument(uri);
    edit.replace(uri, new vscode.Range(0, 0, doc.lineCount, 0), msg.text);
    await vscode.workspace.applyEdit(edit);
    vscode.window.showInformationMessage('Canvas saved to the open file.');
  });
}

function canvasHtml(content: string, isHtml: boolean): string {
  if (isHtml) {
    return content;
  }
  return `<!DOCTYPE html>
<html><body style="font-family:var(--vscode-font-family);padding:16px;color:var(--vscode-foreground);background:var(--vscode-editor-background)">
  <div style="display:flex;gap:8px;margin-bottom:12px">
    <button id="preview">Preview</button>
    <button id="save">Save to file</button>
  </div>
  <textarea id="src" style="width:100%;min-height:180px;background:var(--vscode-input-background);color:var(--vscode-input-foreground)">${escapeHtml(content)}</textarea>
  <div id="out" style="margin-top:16px;white-space:pre-wrap">${escapeHtml(content)}</div>
  <script>
    const vscode = acquireVsCodeApi();
    const src = document.getElementById('src');
    document.getElementById('preview').onclick = () => { document.getElementById('out').textContent = src.value; };
    document.getElementById('save').onclick = () => vscode.postMessage({ type: 'save', text: src.value });
  </script>
</body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
