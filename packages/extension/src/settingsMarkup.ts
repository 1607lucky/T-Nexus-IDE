export const SETTINGS_BODY = `
  <div class="shell">
    <nav class="nav">
      <div class="brand">T-Nexus IDE</div>
      <button type="button" class="active" data-page="general" data-i18n="navGeneral">General</button>
      <button type="button" data-page="models" data-i18n="navModels">Models</button>
      <button type="button" data-page="chat" data-i18n="navChat">Chat &amp; Tab</button>
      <button type="button" data-page="agents" data-i18n="navAgents">Agents</button>
      <button type="button" data-page="mcp" data-i18n="navMcp">Tools &amp; MCP</button>
      <button type="button" data-page="rules" data-i18n="navRules">Rules &amp; Memory</button>
      <button type="button" data-page="indexing" data-i18n="navIndex">Indexing</button>
      <button type="button" data-page="privacy" data-i18n="navPrivacy">Privacy</button>
    </nav>
    <main class="main">
      <div class="page-head">
        <h1 id="pageTitle" data-i18n="navGeneral">General</h1>
        <span id="saveHint" class="save-hint" data-i18n="savedHint">Saved automatically</span>
      </div>

      <section class="panel active" data-panel="general">
        <p class="desc" data-i18n="descGeneral">Language and editor-adjacent preferences.</p>
        <div class="card">
          <div class="row-set">
            <div><label data-i18n="lblLang">Display Language</label></div>
            <select id="language"><option value="zh-CN">简体中文</option><option value="en">English</option></select>
          </div>
          <div class="row-set">
            <div><label data-i18n="btnVscode">Open VS Code Settings</label></div>
            <button class="sec" id="openVscode" type="button" data-i18n="btnVscode">Open VS Code Settings</button>
          </div>
        </div>
      </section>

      <section class="panel" data-panel="models">
        <p class="desc" data-i18n="descModels">Bring your own OpenAI-compatible, Anthropic, Gemini, or local endpoint.</p>
        <div class="presets">
          <button class="sec" type="button" data-preset="openai">OpenAI</button>
          <button class="sec" type="button" data-preset="anthropic">Anthropic</button>
          <button class="sec" type="button" data-preset="gemini">Gemini</button>
          <button class="sec" type="button" data-preset="deepseek">DeepSeek</button>
          <button class="sec" type="button" data-preset="ollama">Ollama</button>
          <button class="sec" type="button" data-preset="openrouter">OpenRouter</button>
        </div>
        <div class="card">
          <div class="row-set"><div><label data-i18n="lblBaseUrl">Base URL</label></div><input id="baseUrl" type="text" /></div>
          <div class="row-set"><div><label data-i18n="lblApiKey">API Key</label></div><input id="apiKey" type="password" /></div>
          <div class="row-set"><div><label data-i18n="lblProxy">Proxy URL</label></div><input id="proxyUrl" type="text" /></div>
          <div class="row-set"><div><label data-i18n="lblFallback">Fallback Model</label></div><input id="fallbackModel" type="text" /></div>
          <div class="row-set stack"><label data-i18n="lblHeaders">Extra Headers JSON</label><input id="extraHeaders" type="text" placeholder='{"X-Title":"tnexus"}' /></div>
        </div>
        <div class="card" id="modelList"></div>
        <input id="disabledModels" type="hidden" />
        <div class="actions"><button class="sec" id="probeLlm" type="button" data-i18n="btnProbe">Test Connection</button><span id="probeStatus" class="muted"></span></div>
        <input id="model" type="hidden" /><input id="models" type="hidden" />
      </section>

      <section class="panel" data-panel="chat">
        <p class="desc" data-i18n="descChat">Tab completion and the fast model used for ghost text.</p>
        <div class="card">
          <div class="row-set">
            <div><label data-i18n="chkTab">Enable Tab completion</label></div>
            <input id="completionEnabled" type="checkbox" />
          </div>
          <div class="row-set"><div><label data-i18n="lblTabModel">Completion Fast Model</label></div><input id="completionModel" type="text" /></div>
        </div>
      </section>

      <section class="panel" data-panel="agents">
        <p class="desc" data-i18n="descAgents">Command review, auto-run, and sandbox defaults.</p>
        <div class="card">
          <div class="row-set">
            <div><label data-i18n="chkAutoRun">Auto-run safe commands</label><span class="hint" data-i18n="hintAutoRun">Skip confirmation for non-dangerous shell commands.</span></div>
            <input id="autoRun" type="checkbox" />
          </div>
          <div class="row-set">
            <div><label data-i18n="lblSandbox">Command sandbox</label><span class="hint" data-i18n="hintSandbox">Deny network for agent shell commands when enabled.</span></div>
            <input id="commandSandbox" type="checkbox" />
          </div>
          <div class="row-set stack"><label data-i18n="lblAllow">Allow commands</label><textarea id="allowCommands" placeholder="git status"></textarea></div>
          <div class="row-set stack"><label data-i18n="lblDeny">Deny commands</label><textarea id="denyCommands" placeholder="rm -rf"></textarea></div>
        </div>
      </section>

      <section class="panel" data-panel="mcp">
        <p class="desc" data-i18n="descMcp">Live MCP servers from ~/.t-nexus/mcp.json.</p>
        <div class="actions">
          <button class="sec" id="refreshMcp" data-i18n="btnRefreshMcp">Probe / Refresh MCP</button>
          <button class="sec" id="openMcp" data-i18n="btnEditMcp">Edit mcp.json</button>
          <button class="sec" id="mcpOauth" data-i18n="btnOauth">MCP OAuth Login</button>
        </div>
        <div class="card"><div id="mcpList" class="status-list"><span class="muted">Probing MCP servers...</span></div></div>
        <div class="card"><div class="row-set stack"><label data-i18n="lblMcpTools">Enabled tools</label><div id="mcpTools" class="muted">Probe MCP to list tools.</div></div></div>
      </section>

      <section class="panel" data-panel="rules">
        <p class="desc" data-i18n="descRules">Global rules, memories, and reusable notes.</p>
        <div class="card">
          <div class="row-set"><div><label data-i18n="btnRules">Edit Global Rules</label></div><button class="sec" id="openRule" type="button" data-i18n="btnRules">Edit Global Rules</button></div>
          <div class="row-set"><div><label data-i18n="btnMem">Edit Memories</label></div><button class="sec" id="openMemories" type="button" data-i18n="btnMem">Edit Memories</button></div>
          <div class="row-set"><div><label data-i18n="btnNotepad">Open Notepad</label></div><button class="sec" id="openNotepad" type="button" data-i18n="btnNotepad">Open Notepad</button></div>
          <div class="row-set"><div><label data-i18n="btnMigrate">Import from Cursor</label></div><button class="sec" id="migrateCursor" type="button" data-i18n="btnMigrate">Import from Cursor</button></div>
        </div>
        <div class="card" id="ruleList"></div>
        <div class="card"><div class="row-set stack"><label data-i18n="lblRulesPreview">Rules preview</label><textarea id="rulesPreview" rows="8"></textarea></div></div>
        <div class="card"><div class="row-set stack"><label data-i18n="lblMemPreview">Memories preview</label><textarea id="memPreview" rows="8"></textarea></div></div>
      </section>

      <section class="panel" data-panel="indexing">
        <p class="desc" data-i18n="descIndex">Workspace index and optional embedding model.</p>
        <div class="card">
          <div class="row-set"><div><label data-i18n="lblEmbed">Embedding Model</label></div><input id="embeddingModel" type="text" /></div>
          <div class="row-set">
            <div><label data-i18n="btnRebuild">Rebuild Workspace Index</label><span id="indexStatus" class="hint">Ready</span></div>
            <button class="sec" id="rebuildIndex" type="button" data-i18n="btnRebuild">Rebuild Workspace Index</button>
          </div>
          <div class="row-set"><div><label data-i18n="lblIgnore">Global Ignore</label></div><button class="sec" id="openIgnore" type="button" data-i18n="btnIgnore">Edit Global Ignore</button></div>
        </div>
      </section>

      <section class="panel" data-panel="privacy">
        <p class="desc" data-i18n="descPrivacy">Keep indexing and requests local when Privacy Mode is on.</p>
        <div class="card">
          <div class="row-set">
            <div><label data-i18n="lblPrivacy">Privacy Mode</label><span class="hint" data-i18n="hintPrivacy">Block web, browser, and remote embedding requests.</span></div>
            <input id="privacyMode" type="checkbox" />
          </div>
          <div class="row-set"><div><label data-i18n="lblUsage">Local Usage</label></div><button class="sec" id="showUsage" type="button" data-i18n="btnUsage">Show Local Usage</button></div>
        </div>
      </section>
    </main>
  </div>
`;
