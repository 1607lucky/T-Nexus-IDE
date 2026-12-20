export const SETTINGS_STYLES = `
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    font-family: var(--vscode-font-family);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
  }
  .shell { display: flex; height: 100vh; min-height: 0; }
  .nav {
    width: 220px; flex-shrink: 0; padding: 18px 10px;
    border-right: 1px solid var(--vscode-panel-border);
    background: var(--vscode-sideBar-background, var(--vscode-editor-background));
    display: flex; flex-direction: column; gap: 2px;
  }
  .brand { font-size: 12px; font-weight: 600; padding: 4px 12px 14px; opacity: 0.72; letter-spacing: 0.02em; }
  .nav button {
    width: 100%; text-align: left; padding: 7px 12px; border: none; border-radius: 6px;
    background: transparent; color: inherit; cursor: pointer; font-size: 13px; line-height: 1.3;
  }
  .nav button:hover { background: var(--vscode-toolbar-hoverBackground, rgba(255,255,255,0.06)); }
  .nav button.active { background: var(--vscode-list-activeSelectionBackground, rgba(255,255,255,0.1)); }
  .main { flex: 1; min-width: 0; overflow: auto; padding: 28px 36px 48px; }
  .page-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 8px; }
  h1 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
  .save-hint { font-size: 12px; opacity: 0.6; }
  .desc { margin: 0 0 18px; font-size: 12px; opacity: 0.68; line-height: 1.5; max-width: 640px; }
  .panel { display: none; max-width: 680px; }
  .panel.active { display: block; }
  .card {
    border: 1px solid var(--vscode-panel-border); border-radius: 10px;
    margin-bottom: 14px; background: var(--vscode-editorWidget-background, transparent);
  }
  .row-set {
    display: grid; grid-template-columns: minmax(180px, 1fr) minmax(220px, 280px);
    align-items: center; gap: 16px;
    padding: 12px 16px; border-bottom: 1px solid var(--vscode-panel-border);
  }
  .row-set:last-child { border-bottom: none; }
  .row-set.stack { grid-template-columns: 1fr; align-items: stretch; }
  .row-set label { font-size: 13px; }
  .hint { display: block; margin-top: 3px; font-size: 12px; opacity: 0.62; }
  input[type="text"], input[type="password"], select, textarea {
    width: 100%; padding: 6px 8px; border-radius: 6px;
    border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
    background: var(--vscode-input-background); color: var(--vscode-input-foreground);
  }
  textarea { min-height: 72px; resize: vertical; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; }
  .row-set > input[type="checkbox"] { justify-self: end; }
  .presets, .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  button.primary, button.sec, #save {
    padding: 6px 12px; border-radius: 6px; border: none; cursor: pointer;
    background: var(--vscode-button-background); color: var(--vscode-button-foreground);
  }
  button.sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .status-list { display: flex; flex-direction: column; gap: 6px; padding: 10px 14px 14px; }
  .status-card {
    display: flex; justify-content: space-between; align-items: center; padding: 8px 10px;
    border-radius: 6px; border: 1px solid var(--vscode-panel-border); font-size: 12px;
  }
  .badge { padding: 2px 6px; border-radius: 4px; font-size: 11px; margin-left: 6px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .ok { color: var(--vscode-testing-iconPassed, #3fb950); font-weight: 600; }
  .err { color: var(--vscode-errorForeground, #f48771); font-weight: 600; }
  .muted { opacity: 0.7; font-size: 12px; }
  .model-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--vscode-panel-border); }
  .model-row:last-child { border-bottom: none; }
  pre { white-space: pre-wrap; max-height: 180px; overflow: auto; margin: 0; }
`;
