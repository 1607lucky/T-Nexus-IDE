import * as vscode from 'vscode';

export const addedDeco = vscode.window.createTextEditorDecorationType({
  backgroundColor: 'rgba(46, 160, 67, 0.20)',
  isWholeLine: true,
  overviewRulerColor: 'rgba(46, 160, 67, 0.8)',
  overviewRulerLane: vscode.OverviewRulerLane.Right,
});

export const removedDeco = vscode.window.createTextEditorDecorationType({
  isWholeLine: true,
  backgroundColor: 'rgba(248, 81, 73, 0.16)',
});

export function paintInlineDiff(
  editor: vscode.TextEditor,
  inserted: vscode.Range,
  originalText: string
): void {
  editor.setDecorations(addedDeco, [inserted]);
  const deleted = originalText
    .split('\n')
    .filter((line, idx, all) => line.length > 0 || idx < all.length - 1);
  editor.setDecorations(
    removedDeco,
    deleted.slice(0, 24).map((line) => ({
      range: new vscode.Range(inserted.start, inserted.start),
      renderOptions: {
        before: {
          contentText: line || ' ',
          backgroundColor: 'rgba(248, 81, 73, 0.18)',
          color: 'rgba(248, 81, 73, 0.95)',
          textDecoration: 'line-through',
        },
      },
    }))
  );
}

export function clearInlineDiff(uri: vscode.Uri): void {
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document.uri.toString() === uri.toString()) {
      editor.setDecorations(addedDeco, []);
      editor.setDecorations(removedDeco, []);
    }
  }
}
