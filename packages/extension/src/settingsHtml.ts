export function renderSettingsHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 20px 28px; max-width: 720px; }
  h2 { margin: 0 0 16px; font-size: 18px; }
  section { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
  h3 { margin: 0 0 10px; font-size: 13px; opacity: 0.85; text-transform: uppercase; letter-spacing: 0.4px; }
  label { display: block; font-size: 12px; margin: 8px 0 4px; }
  input[type="text"], input[type="password"], select { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 4px; border: 1px solid var(--vscode-input-border); background: var(--vscode-input-background); color: var(--vscode-input-foreground); }
  .check { display: flex; align-items: center; gap: 8px; margin: 8px 0; cursor: pointer; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; align-items: center; }
  button { padding: 6px 14px; border-radius: 4px; border: none; cursor: pointer; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button.sec { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .status-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
  .status-card { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-radius: 6px; background: var(--vscode-editorWidget-background, rgba(128,128,128,0.08)); border: 1px solid var(--vscode-panel-border); font-size: 12px; }
  .badge { padding: 2px 6px; border-radius: 4px; font-size: 11px; margin-left: 6px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .ok { color: var(--vscode-testing-iconPassed, #3fb950); font-weight: 600; }
  .err { color: var(--vscode-errorForeground, #f48771); font-weight: 600; }
  .muted { opacity: 0.7; font-size: 12px; }
</style>
</head>
<body>
  <h2 data-i18n="title">T-Nexus IDE Settings</h2>
  <section>
    <h3 data-i18n="secGeneral">General &amp; Language</h3>
    <label data-i18n="lblLang">Display Language</label>
    <select id="language">
      <option value="zh-CN">简体中文 (Chinese)</option>
      <option value="en">English</option>
    </select>
  </section>
  <section>
    <h3 data-i18n="secLlm">LLM Provider (Direct — OpenAI / Anthropic / Gemini / Ollama)</h3>
    <div class="row" style="margin-top:0;margin-bottom:8px;">
      <button class="sec" type="button" data-preset="openai">OpenAI</button>
      <button class="sec" type="button" data-preset="anthropic">Anthropic</button>
      <button class="sec" type="button" data-preset="gemini">Gemini</button>
      <button class="sec" type="button" data-preset="deepseek">DeepSeek</button>
      <button class="sec" type="button" data-preset="ollama">Ollama (Local)</button>
      <button class="sec" type="button" data-preset="openrouter">OpenRouter</button>
    </div>
    <label data-i18n="lblBaseUrl">Base URL</label><input id="baseUrl" type="text" placeholder="https://api.openai.com/v1" />
    <label data-i18n="lblApiKey">API Key</label><input id="apiKey" type="password" placeholder="sk-..." />
    <label data-i18n="lblProxy">HTTP / SOCKS5 Proxy URL (optional)</label><input id="proxyUrl" type="text" placeholder="http://127.0.0.1:7890" />
    <label data-i18n="lblModel">Active Model</label><input id="model" type="text" placeholder="gpt-4o / deepseek-chat / mock" />
    <label data-i18n="lblFallback">Fallback Model (auto-failover on 429/5xx, optional)</label><input id="fallbackModel" type="text" placeholder="e.g. gpt-4o-mini" />
    <label data-i18n="lblModels">Preset Models (comma-separated)</label><input id="models" type="text" />
  </section>
  <section>
    <h3 data-i18n="secAgent">Agent Safety, Tab Completion &amp; Semantic Index</h3>
    <label class="check"><input id="autoRun" type="checkbox" /><span data-i18n="chkAutoRun">Auto-run non-dangerous shell commands without confirmation</span></label>
    <label class="check"><input id="completionEnabled" type="checkbox" /><span data-i18n="chkTab">Enable Tab ghost-text inline code completion</span></label>
    <label data-i18n="lblTabModel">Completion Fast Model (optional override)</label><input id="completionModel" type="text" placeholder="e.g. gpt-4o-mini / qwen2.5-coder:7b" />
    <label data-i18n="lblEmbed">Embedding Model (optional API semantic vectors, blank = built-in offline hybrid)</label><input id="embeddingModel" type="text" placeholder="e.g. text-embedding-3-small / nomic-embed-text" />
    <div class="row">
      <button class="sec" id="rebuildIndex" data-i18n="btnRebuild">Rebuild Workspace Index</button>
      <span id="indexStatus" class="muted">Ready</span>
    </div>
  </section>
  <section>
    <h3 data-i18n="secMcp">Live MCP Servers (~/.t-nexus/mcp.json)</h3>
    <div class="row" style="margin-top:0;">
      <button class="sec" id="refreshMcp" data-i18n="btnRefreshMcp">Probe / Refresh MCP</button>
      <button class="sec" id="openMcp" data-i18n="btnEditMcp">Edit mcp.json</button>
    </div>
    <div id="mcpList" class="status-list"><span class="muted">Probing MCP servers...</span></div>
  </section>
  <section>
    <h3 data-i18n="secGlobal">Global Extensions &amp; Config (~/.t-nexus/)</h3>
    <div class="row">
      <button class="sec" id="openRule" data-i18n="btnRules">Edit Global Rules</button>
      <button class="sec" id="openMemories" data-i18n="btnMem">Edit Memories</button>
      <button class="sec" id="openNotepad" data-i18n="btnNotepad">Open Notepad</button>
      <button class="sec" id="migrateCursor" data-i18n="btnMigrate">Import from Cursor (~/.cursor/)</button>
      <button class="sec" id="openVscode" data-i18n="btnVscode">Open VS Code Settings</button>
    </div>
  </section>
  <div class="row"><button id="save" data-i18n="btnSave">Save Settings</button></div>
<script>${renderSettingsScript()}</script>
</body>
</html>`;
}

function renderSettingsScript(): string {
  return `
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const I18N = {
    en: {
      title: 'T-Nexus IDE Settings', secGeneral: 'General & Language', lblLang: 'Display Language',
      secLlm: 'LLM Provider (Direct — OpenAI / Anthropic / Gemini / Ollama)', lblBaseUrl: 'Base URL',
      lblApiKey: 'API Key', lblProxy: 'HTTP / SOCKS5 Proxy URL (optional)', lblModel: 'Active Model',
      lblFallback: 'Fallback Model (auto-failover on 429/5xx, optional)', lblModels: 'Preset Models (comma-separated)',
      secAgent: 'Agent Safety, Tab Completion & Semantic Index',
      chkAutoRun: 'Auto-run non-dangerous shell commands without confirmation',
      chkTab: 'Enable Tab ghost-text inline code completion',
      lblTabModel: 'Completion Fast Model (optional override)',
      lblEmbed: 'Embedding Model (optional API semantic vectors, blank = built-in offline hybrid)',
      btnRebuild: 'Rebuild Workspace Index', secMcp: 'Live MCP Servers (~/.t-nexus/mcp.json)',
      btnRefreshMcp: 'Probe / Refresh MCP', btnEditMcp: 'Edit mcp.json',
      secGlobal: 'Global Extensions & Config (~/.t-nexus/)', btnRules: 'Edit Global Rules',
      btnMem: 'Edit Memories', btnNotepad: 'Open Notepad', btnMigrate: 'Import from Cursor (~/.cursor/)',
      btnVscode: 'Open VS Code Settings', btnSave: 'Save Settings'
    },
    'zh-CN': {
      title: 'T-Nexus IDE 设置', secGeneral: '通用与语言', lblLang: '界面语言',
      secLlm: '大模型配置（直连 OpenAI / Anthropic / Gemini / Ollama）', lblBaseUrl: '接口地址 (Base URL)',
      lblApiKey: 'API 密钥 (API Key)', lblProxy: 'HTTP / SOCKS5 代理地址（可选）', lblModel: '当前模型',
      lblFallback: '备用容灾模型（限流或 5xx 自动切换，可选）', lblModels: '预设模型列表（逗号分隔）',
      secAgent: 'Agent 安全、Tab 补全与语义索引',
      chkAutoRun: '自动执行非高危终端命令（无需逐次确认）',
      chkTab: '启用 Tab 灰色预测代码补全',
      lblTabModel: '补全专用快模型（可选覆盖）',
      lblEmbed: 'Embedding 向量模型（可选 API 语义向量，留空使用内置离线混合检索）',
      btnRebuild: '重建工作区索引', secMcp: 'MCP 服务实时状态 (~/.t-nexus/mcp.json)',
      btnRefreshMcp: '探测 / 刷新 MCP', btnEditMcp: '编辑 mcp.json',
      secGlobal: '全局配置与扩展 (~/.t-nexus/)', btnRules: '编辑全局规则 (Rules)',
      btnMem: '编辑长期记忆 (Memories)', btnNotepad: '打开备忘录 (Notepads)',
      btnMigrate: '从 Cursor 导入 (~/.cursor/)', btnVscode: '打开 VS Code 设置', btnSave: '保存设置'
    }
  };
  function applyLang(lang) {
    const dict = I18N[lang] || I18N.en;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (dict[key]) el.textContent = dict[key];
    });
  }
  const PRESETS = {
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', models: 'gpt-4o, gpt-4o-mini, o3-mini' },
    anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514', models: 'claude-sonnet-4-20250514, claude-3-7-sonnet-20250219, claude-3-5-haiku-20241022' },
    gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-pro', models: 'gemini-2.5-pro, gemini-2.5-flash' },
    deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: 'deepseek-chat, deepseek-reasoner' },
    ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:14b', models: 'qwen2.5-coder:14b, llama3.3, deepseek-r1:14b' },
    openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4', models: 'anthropic/claude-sonnet-4, google/gemini-2.5-pro, openai/gpt-4o' },
  };
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      const p = PRESETS[btn.getAttribute('data-preset')];
      if (!p) return;
      $('baseUrl').value = p.baseUrl; $('model').value = p.model; $('models').value = p.models;
    };
  });
  $('language').onchange = () => applyLang($('language').value);
  function renderMcp(servers) {
    const el = $('mcpList');
    if (!servers || servers.length === 0) {
      el.innerHTML = '<span class="muted">No MCP servers configured in ~/.t-nexus/mcp.json</span>';
      return;
    }
    el.innerHTML = servers.map((s) => {
      const state = s.disabled ? '<span class="muted">disabled</span>'
        : s.connected ? '<span class="ok">● online (' + s.tool_count + ' tools)</span>'
        : '<span class="err">● offline' + (s.error ? ': ' + s.error : '') + '</span>';
      return '<div class="status-card"><div><strong>' + s.name + '</strong><span class="badge">' + s.transport + '</span></div><div>' + state + '</div></div>';
    }).join('');
  }
  window.addEventListener('message', (e) => {
    const msg = e.data;
    if (msg?.type === 'state') {
      const s = msg.payload;
      $('language').value = s.language || 'zh-CN';
      applyLang($('language').value);
      $('baseUrl').value = s.baseUrl || ''; $('apiKey').value = s.apiKey || '';
      $('proxyUrl').value = s.proxyUrl || ''; $('model').value = s.model || '';
      $('fallbackModel').value = s.fallbackModel || ''; $('models').value = s.models || '';
      $('autoRun').checked = Boolean(s.autoRun); $('completionEnabled').checked = Boolean(s.completionEnabled);
      $('completionModel').value = s.completionModel || ''; $('embeddingModel').value = s.embeddingModel || '';
    } else if (msg?.type === 'mcpStatus') {
      renderMcp(msg.payload?.servers || []);
    } else if (msg?.type === 'indexStatus') {
      $('indexStatus').textContent = msg.payload?.text || 'Ready';
    }
  });
  $('save').onclick = () => vscode.postMessage({ type: 'save', payload: {
    language: $('language').value, baseUrl: $('baseUrl').value, apiKey: $('apiKey').value,
    proxyUrl: $('proxyUrl').value, model: $('model').value, fallbackModel: $('fallbackModel').value,
    models: $('models').value, autoRun: $('autoRun').checked, completionEnabled: $('completionEnabled').checked,
    completionModel: $('completionModel').value, embeddingModel: $('embeddingModel').value
  }});
  $('refreshMcp').onclick = () => { $('mcpList').innerHTML = '<span class="muted">Probing...</span>'; vscode.postMessage({ type: 'refreshMcp' }); };
  $('rebuildIndex').onclick = () => { $('indexStatus').textContent = 'Indexing...'; vscode.postMessage({ type: 'rebuildIndex' }); };
  $('openMcp').onclick = () => vscode.postMessage({ type: 'openMcp' });
  $('openRule').onclick = () => vscode.postMessage({ type: 'openRule' });
  $('openMemories').onclick = () => vscode.postMessage({ type: 'openMemories' });
  $('openNotepad').onclick = () => vscode.postMessage({ type: 'openNotepad' });
  $('migrateCursor').onclick = () => vscode.postMessage({ type: 'migrateCursor' });
  $('openVscode').onclick = () => vscode.postMessage({ type: 'openVscode' });`;
}
