export const SETTINGS_I18N_JS = `
  const I18N = {
    en: {
      navGeneral: 'General', navModels: 'Models', navChat: 'Chat & Tab', navAgents: 'Agents',
      navMcp: 'Tools & MCP', navRules: 'Rules & Memory', navIndex: 'Indexing', navPrivacy: 'Privacy',
      descGeneral: 'Language and editor-adjacent preferences.',
      descModels: 'Bring your own OpenAI-compatible, Anthropic, Gemini, or local endpoint.',
      descChat: 'Tab completion and the fast model used for ghost text.',
      descAgents: 'Command review, auto-run, and sandbox defaults.',
      descMcp: 'Live MCP servers from ~/.t-nexus/mcp.json.',
      descRules: 'Global rules, memories, and reusable notes.',
      descIndex: 'Workspace index and optional embedding model.',
      descPrivacy: 'Keep indexing and requests local when Privacy Mode is on.',
      hintAutoRun: 'Skip confirmation for non-dangerous shell commands.',
      hintSandbox: 'Deny network for agent shell commands when enabled.',
      hintPrivacy: 'Block web, browser, and remote embedding. BYOK model calls still go to your configured provider.',
      savedHint: 'Saved automatically',
      lblLang: 'Display Language', lblBaseUrl: 'Base URL', lblApiKey: 'API Key',
      lblProxy: 'HTTP / SOCKS5 Proxy URL (optional)', lblFallback: 'Fallback Model (optional)',
      lblHeaders: 'Extra Headers JSON', lblAllow: 'Allow commands (one per line)',
      lblDeny: 'Deny commands (one per line)', lblSandbox: 'Command sandbox',
      lblPrivacy: 'Privacy Mode', lblUsage: 'Local Usage', lblIgnore: 'Global Ignore',
      chkAutoRun: 'Auto-run safe commands', chkTab: 'Enable Tab completion',
      lblTabModel: 'Completion Fast Model', lblEmbed: 'Embedding Model (optional)',
      btnRebuild: 'Rebuild Workspace Index', btnRefreshMcp: 'Probe / Refresh MCP',
      btnEditMcp: 'Edit mcp.json', btnRules: 'Edit Global Rules', btnMem: 'Edit Memories',
      btnNotepad: 'Open Notepad', btnMigrate: 'Import from Cursor', btnVscode: 'Open VS Code Settings',
      btnProbe: 'Test Connection', btnOauth: 'MCP OAuth Login', btnIgnore: 'Edit Global Ignore',
      btnUsage: 'Show Local Usage',
      lblMcpTools: 'Enabled tools', lblRulesPreview: 'Rules preview', lblMemPreview: 'Memories preview'
    },
    'zh-CN': {
      navGeneral: '通用', navModels: '模型', navChat: '对话与 Tab', navAgents: 'Agent',
      navMcp: '工具与 MCP', navRules: '规则与记忆', navIndex: '索引', navPrivacy: '隐私',
      descGeneral: '界面语言，以及和编辑器相关的偏好。',
      descModels: '自行配置 OpenAI 兼容、Anthropic、Gemini 或本地接口。',
      descChat: 'Tab 补全，以及幽灵文本使用的快速模型。',
      descAgents: '命令审核、自动执行和沙箱默认值。',
      descMcp: '来自 ~/.t-nexus/mcp.json 的 MCP 服务状态。',
      descRules: '全局规则、长期记忆和可复用笔记。',
      descIndex: '工作区索引，以及可选的 Embedding 模型。',
      descPrivacy: '开启隐私模式后，索引和请求尽量留在本地。',
      hintAutoRun: '非高危终端命令不再逐次确认。',
      hintSandbox: '开启后，Agent 终端命令禁止访问网络。',
      hintPrivacy: '拦截网页、浏览器和远程 Embedding。自备模型的请求仍发往你配置的接口。',
      savedHint: '已自动保存',
      lblLang: '界面语言', lblBaseUrl: '接口地址 (Base URL)', lblApiKey: 'API 密钥 (API Key)',
      lblProxy: 'HTTP / SOCKS5 代理地址（可选）', lblFallback: '备用容灾模型（可选）',
      lblHeaders: '额外请求头 JSON', lblAllow: '允许自动执行的命令（每行一条）',
      lblDeny: '始终拦截的命令（每行一条）', lblSandbox: '命令沙箱',
      lblPrivacy: '隐私模式', lblUsage: '本地用量', lblIgnore: '全局忽略规则',
      chkAutoRun: '自动执行非高危命令', chkTab: '启用 Tab 灰色预测代码补全',
      lblTabModel: '补全专用快模型', lblEmbed: 'Embedding 向量模型（可选）',
      btnRebuild: '重建工作区索引', btnRefreshMcp: '探测 / 刷新 MCP',
      btnEditMcp: '编辑 mcp.json', btnRules: '编辑全局规则', btnMem: '编辑长期记忆',
      btnNotepad: '打开备忘录', btnMigrate: '从 Cursor 导入', btnVscode: '打开 VS Code 设置',
      btnProbe: '测试连接', btnOauth: 'MCP OAuth 登录', btnIgnore: '编辑全局忽略',
      btnUsage: '查看本地用量',
      lblMcpTools: '已启用工具', lblRulesPreview: '规则预览', lblMemPreview: '记忆预览'
    }
  };
  const PRESETS = {
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', models: 'gpt-4o, gpt-4o-mini, o3-mini' },
    anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-20250514', models: 'claude-sonnet-4-20250514, claude-3-7-sonnet-20250219, claude-3-5-haiku-20241022' },
    gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-pro', models: 'gemini-2.5-pro, gemini-2.5-flash' },
    deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: 'deepseek-chat, deepseek-reasoner' },
    ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:14b', models: 'qwen2.5-coder:14b, llama3.3, deepseek-r1:14b' },
    openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4', models: 'anthropic/claude-sonnet-4, google/gemini-2.5-pro, openai/gpt-4o' },
  };
`;

export function renderSettingsScript(): string {
  return `
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  ${SETTINGS_I18N_JS}
  function applyLang(lang) {
    const dict = I18N[lang] || I18N.en;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (dict[k]) el.textContent = dict[k];
    });
    const active = document.querySelector('.nav button.active');
    if (active) $('pageTitle').textContent = active.textContent;
  }
  function showPage(page) {
    document.querySelectorAll('.nav button').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-page') === page));
    document.querySelectorAll('.panel').forEach((panel) => panel.classList.toggle('active', panel.getAttribute('data-panel') === page));
    const active = document.querySelector('.nav button.active');
    if (active) $('pageTitle').textContent = active.textContent;
  }
  document.querySelectorAll('.nav button').forEach((btn) => {
    btn.onclick = () => showPage(btn.getAttribute('data-page'));
  });
  function renderModels(active, list) {
    const names = (list || '').split(',').map((s) => s.trim()).filter(Boolean);
    const disabled = new Set((($('disabledModels') && $('disabledModels').value) || '').split(',').map((s) => s.trim()).filter(Boolean));
    if (active && !names.includes(active)) names.unshift(active);
    $('modelList').innerHTML = names.map((name) => {
      const checked = name === active ? 'checked' : '';
      const on = disabled.has(name) ? '' : 'checked';
      return '<label class="model-row"><span>' + name + '</span><span><input type="checkbox" data-enable="' + name.replace(/"/g, '') + '" ' + on + ' /> <input type="radio" name="activeModel" value="' + name.replace(/"/g, '') + '" ' + checked + ' /></span></label>';
    }).join('') + '<div class="row-set stack"><label>Add model</label><input id="newModel" type="text" placeholder="model-id" /></div>';
    document.querySelectorAll('input[name="activeModel"]').forEach((el) => {
      el.onchange = () => { $('model').value = el.value; saveNow(); };
    });
    document.querySelectorAll('input[data-enable]').forEach((el) => {
      el.onchange = () => {
        const name = el.getAttribute('data-enable');
        const next = new Set((($('disabledModels').value) || '').split(',').map((s) => s.trim()).filter(Boolean));
        if (el.checked) next.delete(name); else next.add(name);
        $('disabledModels').value = Array.from(next).join(', ');
        saveNow();
      };
    });
    const add = $('newModel');
    if (add) add.onchange = () => {
      const next = add.value.trim();
      if (!next) return;
      const merged = Array.from(new Set([...( $('models').value || '').split(',').map((s)=>s.trim()).filter(Boolean), next]));
      $('models').value = merged.join(', ');
      $('model').value = next;
      renderModels(next, $('models').value);
      saveNow();
    };
  }
  function payload() {
    return {
      language: $('language').value, baseUrl: $('baseUrl').value, apiKey: $('apiKey').value,
      proxyUrl: $('proxyUrl').value, model: $('model').value, fallbackModel: $('fallbackModel').value,
      models: $('models').value, disabledModels: $('disabledModels') ? $('disabledModels').value : '',
      autoRun: $('autoRun').checked, completionEnabled: $('completionEnabled').checked,
      commandSandbox: $('commandSandbox') ? $('commandSandbox').checked : false,
      completionModel: $('completionModel').value, embeddingModel: $('embeddingModel').value,
      extraHeaders: $('extraHeaders') ? $('extraHeaders').value : '',
      privacyMode: $('privacyMode') ? $('privacyMode').checked : true,
      allowCommands: $('allowCommands') ? $('allowCommands').value : '',
      denyCommands: $('denyCommands') ? $('denyCommands').value : ''
    };
  }
  let saveTimer = 0;
  function saveNow() { vscode.postMessage({ type: 'save', payload: payload() }); }
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); }
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') && t.id !== 'newModel') scheduleSave();
  });
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      const p = PRESETS[btn.getAttribute('data-preset')];
      if (!p) return;
      $('baseUrl').value = p.baseUrl; $('model').value = p.model; $('models').value = p.models;
      renderModels(p.model, p.models); saveNow();
    };
  });
  $('language').onchange = () => { applyLang($('language').value); scheduleSave(); };
  function renderMcp(servers) {
    const el = $('mcpList');
    if (!servers || !servers.length) { el.innerHTML = '<span class="muted">No MCP servers configured</span>'; return; }
    el.innerHTML = servers.map((s) => {
      const st = s.disabled ? '<span class="muted">disabled</span>'
        : s.connected ? '<span class="ok">● online (' + s.tool_count + ' tools)</span>'
        : '<span class="err">● offline' + (s.error ? ': ' + s.error : '') + '</span>';
      const toggle = '<label class="model-row"><span>Enabled</span><input type="checkbox" data-mcp="' + s.name + '" ' + (s.disabled ? '' : 'checked') + ' /></label>';
      const off = new Set(s.disabledTools || []);
      const tools = (s.tools || []).map((tool) => '<label class="model-row"><span>' + tool + '</span><input type="checkbox" data-mcp-tool="' + s.name + '" data-tool="' + tool + '" ' + (off.has(tool) ? '' : 'checked') + ' /></label>').join('');
      return '<div class="status-card"><div><strong>' + s.name + '</strong><span class="badge">' + s.transport + '</span>' + toggle + tools + '</div><div>' + st + '</div></div>';
    }).join('');
    document.querySelectorAll('input[data-mcp]').forEach((el) => {
      el.onchange = () => vscode.postMessage({ type: 'toggleMcp', payload: { name: el.getAttribute('data-mcp'), enabled: el.checked } });
    });
    document.querySelectorAll('input[data-mcp-tool]').forEach((el) => {
      el.onchange = () => vscode.postMessage({ type: 'toggleMcpTool', payload: { name: el.getAttribute('data-mcp-tool'), tool: el.getAttribute('data-tool'), enabled: el.checked } });
    });
    const toolHost = $('mcpTools');
    if (toolHost) {
      toolHost.innerHTML = servers.map((s) => (s.tools || []).map((tool) => s.name + ' · ' + tool).join('<br/>')).filter(Boolean).join('<br/>') || 'No tools';
    }
  }
  window.addEventListener('message', (e) => {
    const msg = e.data;
    if (msg?.type === 'state') {
      const s = msg.payload;
      $('language').value = s.language || 'zh-CN'; applyLang($('language').value);
      $('baseUrl').value = s.baseUrl || ''; $('apiKey').value = s.apiKey || '';
      $('proxyUrl').value = s.proxyUrl || ''; $('model').value = s.model || '';
      $('fallbackModel').value = s.fallbackModel || ''; $('models').value = s.models || '';
      if ($('disabledModels')) $('disabledModels').value = s.disabledModels || '';
      $('autoRun').checked = Boolean(s.autoRun); $('completionEnabled').checked = Boolean(s.completionEnabled);
      if ($('commandSandbox')) $('commandSandbox').checked = Boolean(s.commandSandbox);
      $('completionModel').value = s.completionModel || ''; $('embeddingModel').value = s.embeddingModel || '';
      if ($('extraHeaders')) $('extraHeaders').value = s.extraHeaders || '';
      if ($('privacyMode')) $('privacyMode').checked = Boolean(s.privacyMode);
      if ($('allowCommands')) $('allowCommands').value = s.allowCommands || '';
      if ($('denyCommands')) $('denyCommands').value = s.denyCommands || '';
      renderModels(s.model || '', s.models || '');
    } else if (msg?.type === 'mcpStatus') { renderMcp(msg.payload?.servers || []); }
    else if (msg?.type === 'rulesPreview') {
      if ($('rulesPreview')) $('rulesPreview').value = msg.payload?.rules || '';
      if ($('memPreview')) $('memPreview').value = msg.payload?.memories || '';
      if ($('ruleList')) {
        $('ruleList').innerHTML = (msg.payload?.items || []).map((item) =>
          '<label class="model-row"><span>' + item.name + '</span><input type="checkbox" data-rule="' + item.name + '" ' + (item.enabled ? 'checked' : '') + ' /></label>'
        ).join('') || '<span class="muted">No global rules</span>';
        document.querySelectorAll('input[data-rule]').forEach((el) => {
          el.onchange = () => vscode.postMessage({ type: 'toggleRule', payload: { name: el.getAttribute('data-rule'), enabled: el.checked } });
        });
      }
    }
    else if (msg?.type === 'indexStatus') { $('indexStatus').textContent = msg.payload?.text || 'Ready'; }
    else if (msg?.type === 'probeStatus') { $('probeStatus').textContent = msg.payload?.text || ''; }
  });
  $('refreshMcp').onclick = () => { $('mcpList').innerHTML = '<span class="muted">Probing...</span>'; vscode.postMessage({ type: 'refreshMcp' }); };
  if ($('mcpOauth')) { $('mcpOauth').onclick = () => vscode.postMessage({ type: 'mcpOauth' }); }
  $('rebuildIndex').onclick = () => { $('indexStatus').textContent = 'Indexing...'; vscode.postMessage({ type: 'rebuildIndex' }); };
  $('probeLlm').onclick = () => { $('probeStatus').textContent = 'Testing...'; vscode.postMessage({ type: 'probeLlm' }); };
  if ($('rulesPreview')) $('rulesPreview').onchange = () => vscode.postMessage({ type: 'saveRules', payload: { rules: $('rulesPreview').value } });
  if ($('memPreview')) $('memPreview').onchange = () => vscode.postMessage({ type: 'saveMemories', payload: { memories: $('memPreview').value } });
  ['openMcp','openRule','openMemories','openNotepad','openIgnore','showUsage','migrateCursor','openVscode'].forEach((id) => {
    $(id).onclick = () => vscode.postMessage({ type: id });
  });`;
}
