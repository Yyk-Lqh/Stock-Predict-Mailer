/* Unified tools center for MCP services, workflows, plugins and local custom tools. */
globalThis.ToolsCenter = (() => {
  const CUSTOM_KEY = 'stock_predict_mailer.tools.center.v1';
  const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'];
  const state = {mcp: [], plugins: [], catalog: null, settings: null, custom: [], errors: {}, loaded: false};
  const reads = new Map();
  function readCatalog(path) {
    if (reads.has(path)) return reads.get(path);
    const request = api(path, 'GET', undefined, AbortSignal.timeout(10000))
      .finally(() => { if (reads.get(path) === request) reads.delete(path); });
    reads.set(path, request);
    return request;
  }
  const loadMcpChoices = () => readCatalog('workflows/tools/mcp');
  const loadWorkflowCatalog = () => readCatalog('workflows/catalog');

  function toolAccess(binding, services = servers) {
    const separator = binding.indexOf(':');
    const id = binding.slice(0, separator), name = binding.slice(separator + 1);
    const profile = services.find(server => server.id === id);
    const label = `${profile?.name || id} · ${name}`;
    const reason = !profile ? '服务已移除' : !profile.enabled ? '服务已停用' :
      !profile.allowed_tools.includes(name) || profile.effects?.[name] !== 'read' ? '缺少只读授权' : '';
    return {label, reason};
  }

  function activeTools(selected) {
    const granted = settings?.agents?.main?.tools || [];
    return (selected ?? granted).filter(tool => granted.includes(tool) && !toolAccess(tool).reason);
  }
  let root = null;
  let loading = null;
  let activeTab = 'all';
  let activeDialog = null;
  let returnFocus = null;
  let catalogRead = null, personal = null;
  const pendingInstalls = new Set();
  const expanded = new Set();
  const scopeCatalog = () => personal && AnalysisMode.sameOwner(personal.scope) ? personal.tools : null;
  const publishCatalog = () => {
    render();
    document.dispatchEvent(new Event('analysis-tools-updated'));
  };
  async function loadInstalled(force = false) {
    if (!AnalysisMode.capture().owner) await ensureBrowserMemory();
    const scope = AnalysisMode.capture();
    if (!force && catalogRead && AnalysisMode.sameOwner(catalogRead.scope)) return catalogRead.promise;
    const read = {scope};
    catalogRead = read;
    read.promise = api('memory/tools', 'GET', undefined, AbortSignal.timeout(10000), scope).then(response => {
      if (catalogRead === read && AnalysisMode.sameOwner(scope)) {
        personal = {scope, tools: response.tools}; delete state.errors.installed; publishCatalog();
      }
      return response.tools;
    }).catch(error => {
      if (catalogRead === read && AnalysisMode.sameOwner(scope)) {
        personal = null; state.errors.installed = `工具安装目录读取失败。${error.message}`; publishCatalog();
      }
      throw error;
    }).finally(() => { if (catalogRead === read) catalogRead = null; });
    return read.promise;
  }
  async function changeInstallation(item, button, status, dialog = false) {
    const scope = AnalysisMode.capture(), key = scope.owner + ':' + item.id;
    if (pendingInstalls.has(key)) return;
    pendingInstalls.add(key);
    button.disabled = true;
    button.textContent = item.installed ? '正在卸载…' : '正在安装…';
    try {
      await api('memory/tools/' + encodeURIComponent(item.id), item.installed ? 'DELETE' : 'PUT',
        undefined, AbortSignal.timeout(10000), scope);
      if (!AnalysisMode.sameOwner(scope)) return;
      await loadInstalled(true);
      if (!AnalysisMode.sameOwner(scope)) return;
      pendingInstalls.delete(key);
      render();
      notice(item.installed ? '工具已卸载。' : '工具已安装。可用后可在普通分析输入区选择。');
      if (dialog && button.isConnected) {
        const receipt = node('span', 'tools-resource-status', '已安装');
        receipt.tabIndex = -1;
        button.replaceWith(receipt);
        receipt.focus();
      }
      else if (document.body.dataset.view === 'tools') {
        const target = [...root.querySelectorAll('[data-binding]')].find(card => card.dataset.binding === item.id);
        (target?.querySelector('[data-tool-install]') || root.querySelector('[data-tools-tab="installed"]'))?.focus();
      }
    } catch (error) {
      if (!AnalysisMode.sameOwner(scope)) return;
      if (!button.isConnected) {
        notice(`请刷新工具中心确认安装状态。${error.message}`, true);
        return;
      }
      status.textContent = `操作失败。${error.message}`;
      button.textContent = item.installed ? '重试卸载' : '重试安装';
      button.disabled = false;
    } finally {
      pendingInstalls.delete(key);
      if (button.isConnected) button.disabled = false;
    }
  }

  const node = (tag, className, value) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
  };
  const append = (parent, ...children) => parent.append(...children.filter(Boolean));
  const readCustom = () => {
    try {
      const value = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
      return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string') : [];
    } catch (_) { return []; }
  };
  const writeCustom = () => {
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(state.custom));
      return true;
    } catch (_) {
      return false;
    }
  };
  const safeText = value => typeof value === 'string' ? value.trim() : '';
  const shortId = value => value ? value.slice(0, 10) : '—';

  function field(label, control, hint) {
    const wrapper = node('label', 'tools-field');
    append(wrapper, node('span', 'tools-field-label', label), control);
    if (hint) append(wrapper, node('small', 'tools-field-hint', hint));
    return wrapper;
  }

  function input(type, placeholder, value = '') {
    const element = node('input', 'tools-input');
    element.type = type;
    element.placeholder = placeholder || '';
    element.value = value;
    return element;
  }

  function dialogShell(title, subtitle, kind) {
    const dialog = document.createElement('dialog');
    dialog.className = `tools-dialog tools-dialog-${kind}`;
    dialog.setAttribute('aria-labelledby', `tools-dialog-title-${kind}`);
    const header = node('header', 'tools-dialog-head');
    const copy = node('div');
    const heading = node('h2', '', title);
    heading.id = `tools-dialog-title-${kind}`;
    append(copy, node('p', 'tools-kicker', '工具中心'), heading, node('p', 'tools-dialog-subtitle', subtitle));
    const close = node('button', 'tools-dialog-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭');
    close.onclick = () => dialog.close();
    append(header, copy, close);
    dialog.append(header);
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (activeDialog !== dialog) return;
      activeDialog = null;
      const target = typeof returnFocus === 'function' ? returnFocus() : returnFocus;
      if (target?.getClientRects().length) target.focus({preventScroll: true});
      returnFocus = null;
    }, {once: true});
    document.body.append(dialog);
    activeDialog = dialog;
    dialog.showModal();
    return dialog;
  }

  function dialogFooter(dialog, submitText, status) {
    const footer = node('footer', 'tools-dialog-foot');
    const cancel = node('button', 'tools-secondary-button', '取消');
    cancel.type = 'button';
    cancel.onclick = () => dialog.close();
    const submit = node('button', 'tools-primary-button', submitText);
    submit.type = 'submit';
    append(footer, status, node('span', 'tools-dialog-foot-spacer'), cancel, submit);
    return {footer, submit};
  }

  function statusLine(className = '') {
    return node('p', `tools-dialog-status ${className}`.trim());
  }

  function buildMcpDialog(existing = null, discovered = null, discoveryToken = null) {
    const dialog = dialogShell(existing ? '编辑 MCP 服务' : '添加 MCP 服务请求', '', 'mcp');
    const form = node('form', 'tools-dialog-form');
    form.noValidate = true;
    const transport = node('select', 'tools-input');
    transport.dataset.mcpTransport = '';
    transport.add(new Option('Streamable HTTP', 'streamable_http'));
    transport.add(new Option('本地 stdio', 'stdio'));
    transport.value = existing?.transport || 'streamable_http';
    const endpoint = input('url', 'https://example.com/mcp', existing?.url || '');
    const endpointField = field('服务端点 URL', endpoint);
    const command = input('text', '本机可执行程序的绝对路径', existing?.command || '');
    command.dataset.mcpCommand = '';
    const args = node('textarea', 'tools-input');
    args.rows = 3;
    args.spellcheck = false;
    args.dataset.mcpArgs = '';
    args.value = JSON.stringify(existing?.args || [], null, 2);
    const name = input('text', '例如：股票数据服务', existing?.name || '');
    name.required = true;
    const authToken = input('password', 'Bearer token，可留空');
    authToken.autocomplete = 'new-password';
    const tokenField = field('Bearer token', authToken, '保存后不会回显。');
    const env = node('textarea', 'tools-input');
    env.rows = 3;
    env.spellcheck = false;
    env.dataset.mcpEnv = '';
    env.placeholder = '{"SETTING_NAME": "value"}';
    const savedEnv = existing?.env_keys?.length ? `已保存变量名 ${existing.env_keys.join('、')}。` : '';
    const commandFields = node('div', 'tools-stack');
    append(commandFields, field('启动命令', command), field('启动参数（JSON 数组）', args, '例如 ["-m", "mcp_server.finance_context", "--demo"]'),
      field('环境变量（JSON 对象）', env, `${savedEnv}留空保留现有变量，填写 {} 可清除。变量值加密保存。`));
    const timeout = input('number', '30', String(existing?.timeout_seconds || 30)); timeout.min = '1'; timeout.max = '120';
    const base = node('section', 'tools-form-section');
    append(base, field('名称', name), field('连接方式', transport), endpointField, tokenField, commandFields, field('连接超时（秒）', timeout));
    form.append(base);
    const grants = new Map();
    if (existing) {
      const section = node('section', 'tools-form-section');
      const tools = new Set([...existing.allowed_tools, ...(discovered || []).map(item => item.name)]);
      append(section, node('h3', '', '逐项授权工具'), node('p', 'tools-field-hint', tools.size
        ? '新发现工具默认拒绝。' : '请先测试与发现。'));
      for (const tool of tools) {
        const select = node('select', 'tools-input');
        select.dataset.mcpTool = tool;
        for (const [value, label] of [['deny', '拒绝'], ['read', '只读'], ['email', '邮件投递']]) select.add(new Option(label, value));
        select.value = existing.allowed_tools.includes(tool) ? existing.effects[tool] || 'deny' : 'deny';
        grants.set(tool, {select, original: select.value});
        section.append(field(tool, select));
      }
      form.append(section);
    }
    const mcpStatus = statusLine();
    mcpStatus.setAttribute('role', 'status');
    const footer = dialogFooter(dialog, existing ? '保存更改' : '添加服务', mcpStatus);
    form.append(footer.footer);
    dialog.append(form);
    function syncTransport() {
      const stdio = transport.value === 'stdio';
      endpointField.hidden = tokenField.hidden = stdio;
      commandFields.hidden = !stdio;
      endpoint.required = !stdio;
    }
    transport.onchange = syncTransport;
    syncTransport();
    (discovered && form.querySelector('[data-mcp-tool]') || name).focus();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (footer.submit.disabled) return;
      mcpStatus.textContent = '';
      const stdio = transport.value === 'stdio';
      if (!safeText(name.value) || !(stdio ? safeText(command.value) : endpoint.checkValidity())) {
        mcpStatus.textContent = stdio ? '请填写启动命令和服务名称。' : '请填写服务端点 URL 和名称。'; return;
      }
      const allowed = new Set(existing?.allowed_tools);
      const effects = new Map(Object.entries(existing?.effects || {}));
      for (const [tool, {select, original}] of grants) {
        if (select.value === original) continue;
        if (select.value === 'deny') allowed.delete(tool); else allowed.add(tool);
        effects.set(tool, select.value);
      }
      if (allowed.size > 50) { mcpStatus.textContent = '每个服务最多授权 50 个工具。'; return; }
      const body = {...existing, name: safeText(name.value), transport: transport.value, timeout_seconds: Number(timeout.value) || 30,
        allowed_tools: [...allowed], effects: Object.fromEntries(effects)};
      if (stdio) {
        body.command = safeText(command.value);
        try { body.args = JSON.parse(args.value.trim() || '[]'); } catch (_) { body.args = null; }
        if (!Array.isArray(body.args) || body.args.some(value => typeof value !== 'string')) {
          mcpStatus.textContent = '启动参数须为 JSON 字符串数组。'; args.focus(); return;
        }
        if (env.value.trim()) {
          let values;
          try { values = JSON.parse(env.value); } catch (_) { values = null; }
          if (!values || Array.isArray(values) || typeof values !== 'object' || Object.values(values).some(value => typeof value !== 'string')) {
            mcpStatus.textContent = '环境变量须为 JSON 字符串映射。'; env.focus(); return;
          }
          if (Object.keys(values).length) body.env = values;
          else body.clear_secrets = ['env'];
        }
      } else {
        body.url = endpoint.value.trim();
        if (authToken.value) body.auth_token = authToken.value;
      }
      footer.submit.disabled = true;
      mcpStatus.textContent = '正在保存…';
      try {
        await api(`mcp${existing ? '/' + existing.id : ''}`, existing ? 'PUT' : 'POST', body);
        if (discoveryToken) {
          const names = discovered.map(tool => tool.name).filter(name => /^[\p{L}\p{N}_.-]{1,128}$/u.test(name) &&
            allowed.has(name) && effects.get(name) === 'read');
          if (names.length) await api(`mcp/${existing.id}/tool-review`, 'POST', {tools: names, discovery_token: discoveryToken});
        }
        reads.delete('workflows/tools/mcp');
        authToken.value = ''; env.value = '';
        await window.refreshConsole?.();
        await load(true);
        dialog.close();
      } catch (error) {
        mcpStatus.textContent = `保存失败。${error.message}`;
      } finally { footer.submit.disabled = false; }
    });
    return dialog;
  }

  function buildFinanceSourceDialog() {
    const dialog = dialogShell('接入本地金融资料', '发现「价格与成交量快照」和「财报披露快照」。', 'finance-source');
    const form = node('form', 'tools-dialog-form');
    const section = node('section', 'tools-form-section');
    const source = node('select', 'tools-input');
    source.dataset.financeSource = '';
    source.add(new Option('合成示例', 'demo'));
    source.add(new Option('本机 JSON 文件', 'file'));
    const path = input('text', '例如 D:/research/local-finance-data.json');
    path.dataset.financePath = '';
    path.maxLength = 2000;
    path.spellcheck = false;
    const pathField = field('资料文件绝对路径', path, '填写运行控制台的电脑上的路径。');
    const syncSource = () => { pathField.hidden = !(path.required = source.value === 'file'); };
    source.onchange = syncSource;
    syncSource();
    append(section, field('资料来源', source), pathField);
    const status = statusLine();
    status.setAttribute('role', 'status');
    const footer = dialogFooter(dialog, '保存并发现', status);
    append(form, section, footer.footer);
    dialog.append(form);
    source.focus();
    form.onsubmit = async event => {
      event.preventDefault();
      if (footer.submit.disabled) return;
      const scope = AnalysisMode.capture();
      const body = {source: source.value};
      if (body.source === 'file') body.path = path.value.trim();
      footer.submit.disabled = true;
      status.dataset.state = '';
      status.textContent = '正在保存服务…';
      try {
        const {profile} = await api('mcp/presets/local-finance', 'POST', body, AbortSignal.timeout(10000), scope);
        reads.delete('workflows/tools/mcp');
        await load(true);
        if (activeDialog !== dialog || !AnalysisMode.sameOwner(scope) || document.body.dataset.view !== 'tools') return;
        root.querySelector('[data-tools-search]').value = '';
        root.querySelector('[data-tools-tag]').value = '';
        root.querySelector('[data-tools-tab="mcp"]').click();
        const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once: true}));
        dialog.close();
        await closed;
        if (profile.enabled) await inspectMcp(profile);
        else notice('已找到同一资料来源。可在服务卡片上重新启用。');
      } catch (error) {
        status.dataset.state = 'error';
        status.textContent = error.message;
      } finally { footer.submit.disabled = false; }
    };
    return dialog;
  }

  const exampleSchema = {
    openapi: '3.0.0', info: {title: '天气查询', version: '1.0.0'}, paths: {
      '/weather': {get: {operationId: 'getWeather', summary: '查询城市天气', parameters: [{name: 'city', in: 'query', required: true}]}}
    }
  };

  function parseSchema(raw) {
    let value;
    try { value = JSON.parse(raw); } catch (_) { throw new Error('Schema 不是有效的 JSON。'); }
    if (!value || typeof value !== 'object' || (!value.openapi && !value.swagger)) throw new Error('Schema 需要包含 openapi 或 swagger 版本字段。');
    if (!value.paths || typeof value.paths !== 'object') throw new Error('Schema 缺少 paths 对象。');
    const tools = [];
    for (const [path, methods] of Object.entries(value.paths)) {
      if (!methods || typeof methods !== 'object') continue;
      for (const method of METHODS) {
        const operation = methods[method];
        if (!operation || typeof operation !== 'object') continue;
        const parameters = Array.isArray(operation.parameters) ? operation.parameters : [];
        tools.push({name: safeText(operation.operationId) || `${method.toUpperCase()} ${path}`, description: safeText(operation.summary || operation.description) || '未提供描述', method: method.toUpperCase(), path, parameters: parameters.filter(item => item && typeof item.name === 'string').slice(0, 20).map(item => item.name)});
      }
    }
    if (!tools.length) throw new Error('Schema 中没有可用的 HTTP 操作。');
    return {title: safeText(value.info?.title) || '自定义工具', version: safeText(value.info?.version) || safeText(value.info?.['x-version']) || '—', tools: tools.slice(0, 50)};
  }

  function buildCustomDialog(existing = null) {
    const dialog = dialogShell(existing ? '编辑自定义工具' : '创建自定义工具', '保存 OpenAPI 或 Swagger 接口摘要供查阅。', 'custom');
    const form = node('form', 'tools-dialog-form'); form.noValidate = true;
    const name = input('text', '例如：公司天气服务', existing?.name || ''); name.required = true;
    const icon = node('select', 'tools-input'); [['spark', '✦ 星标'], ['chart', '◒ 图表'], ['database', '▦ 数据'], ['globe', '◎ 网络']].forEach(([value, label]) => icon.add(new Option(label, value))); icon.value = existing?.icon || 'spark';
    const schema = node('textarea', 'tools-schema-editor'); schema.rows = 11; schema.spellcheck = false; schema.placeholder = '在此处输入 OpenAPI Schema'; schema.value = existing?.schemaDraft || '';
    const example = node('select', 'tools-input'); example.add(new Option('选择示例', '')); example.add(new Option('天气查询', 'weather')); example.add(new Option('当前时间', 'time'));
    const importUrl = input('url', '仅支持同源 Schema 地址');
    const importButton = node('button', 'tools-outline-button', '从 URL 导入'); importButton.type = 'button';
    const schemaStatus = statusLine('tools-schema-status');
    const preview = node('div', 'tools-schema-preview');
    const auth = node('select', 'tools-input'); [['none', '无'], ['bearer', 'Bearer Token'], ['apiKey', 'API Key']].forEach(([value, label]) => auth.add(new Option(label, value))); auth.value = existing?.auth || 'none';
    const tags = input('text', '例如：搜索, 数据', existing?.tags?.join(', ') || '');
    const privacy = input('url', '隐私协议地址（可选）', existing?.privacy || '');
    const disclaimer = input('text', '例如：仅用于内部数据查询', existing?.disclaimer || '');
    const basic = node('section', 'tools-form-section');
    const nameRow = node('div', 'tools-inline-fields'); append(nameRow, name, icon);
    append(basic, node('h3', '', '基本信息'), field('名称和图标', nameRow), field('Schema', schema, '仅保存解析后的工具摘要，不保存原始 Schema。'));
    const importRow = node('div', 'tools-inline-fields'); append(importRow, importUrl, importButton); append(basic, field('从 URL 导入', importRow));
    const exampleRow = node('div', 'tools-inline-fields'); const fillExample = node('button', 'tools-outline-button', '填入示例'); fillExample.type = 'button'; append(exampleRow, example, fillExample); append(basic, field('快速开始', exampleRow));
    const details = node('section', 'tools-form-section');
    append(details, node('h3', '', '接口预览'), preview, node('p', 'tools-field-hint', '摘要保存在此浏览器。分析可调用的外部工具通过 MCP 连接。'));
    const policy = node('section', 'tools-form-section');
    append(policy, node('h3', '', '权限和说明'), field('鉴权方式', auth), field('标签', tags), field('隐私协议', privacy), field('自定义免责声明', disclaimer));
    const customStatus = statusLine();
    const footer = dialogFooter(dialog, existing ? '保存修改' : '保存工具', customStatus);
    append(form, basic, details, policy, footer.footer); dialog.append(form);

    let parsed = existing?.tools?.length ? {title: existing.schemaTitle || existing.name, version: existing.schemaVersion || '—', tools: existing.tools} : null;
    const renderPreview = () => {
      preview.replaceChildren();
      if (!parsed) { preview.append(node('p', 'tools-preview-empty', '输入 Schema 后会在这里显示接口摘要。')); return; }
      const summary = node('div', 'tools-preview-summary'); append(summary, node('strong', '', `${parsed.title} · v${parsed.version}`), node('span', '', `${parsed.tools.length} 个接口`)); preview.append(summary);
      const table = node('div', 'tools-preview-table');
      for (const tool of parsed.tools) { const row = node('div', 'tools-preview-row'); append(row, node('strong', '', tool.name), node('span', '', tool.description), node('code', '', `${tool.method} ${tool.path}`)); table.append(row); }
      preview.append(table);
    };
    const parse = () => {
      try { parsed = parseSchema(schema.value); schemaStatus.textContent = `已解析 ${parsed.tools.length} 个工具。`; schemaStatus.dataset.state = 'ok'; }
      catch (error) { parsed = null; schemaStatus.textContent = error.message; schemaStatus.dataset.state = 'error'; }
      renderPreview();
    };
    schema.addEventListener('input', parse);
    fillExample.onclick = () => { schema.value = JSON.stringify(exampleSchema, null, 2); example.value = 'weather'; parse(); };
    example.onchange = () => { if (example.value === 'weather') { schema.value = JSON.stringify(exampleSchema, null, 2); parse(); } };
    importButton.onclick = async () => {
      const url = importUrl.value.trim(); if (!url) return;
      try {
        const parsedUrl = new URL(url, location.href);
        if (parsedUrl.origin !== location.origin) throw new Error('跨域地址无法由浏览器直接读取，请粘贴 Schema 内容。');
        importButton.disabled = true; schemaStatus.textContent = '正在导入 Schema…';
        const response = await fetch(parsedUrl.href, {credentials: 'same-origin'});
        if (!response.ok) throw new Error(`导入失败（HTTP ${response.status}）。`);
        schema.value = await response.text(); parse();
      } catch (error) { schemaStatus.textContent = error.message; schemaStatus.dataset.state = 'error'; }
      finally { importButton.disabled = false; }
    };
    if (existing?.schemaDraft) parse(); else renderPreview();
    form.addEventListener('submit', event => {
      event.preventDefault(); customStatus.textContent = '';
      if (!name.checkValidity()) { customStatus.textContent = '请填写工具名称。'; return; }
      if (!parsed) { customStatus.textContent = '请先输入有效的 OpenAPI 或 Swagger Schema。'; return; }
      const record = {id: existing?.id || `custom-${crypto.randomUUID()}`, name: safeText(name.value), icon: icon.value, schemaTitle: parsed.title, schemaVersion: parsed.version, tools: parsed.tools, tags: lines(tags.value.replace(/,/g, '\n')), auth: auth.value, privacy: safeText(privacy.value), disclaimer: safeText(disclaimer.value), createdAt: existing?.createdAt || new Date().toISOString()};
      const prior = state.custom.findIndex(item => item.id === record.id);
      if (prior >= 0) state.custom.splice(prior, 1, record); else state.custom.unshift(record);
      if (!writeCustom()) { customStatus.textContent = '浏览器存储不可用，工具只会保留到本次打开。'; }
      render();
      customStatus.textContent = '自定义工具已保存。';
      setTimeout(() => dialog.close(), 500);
    });
    return dialog;
  }

  function buildPluginDialog() {
    const dialog = dialogShell('添加插件', '从可信的公开 GitHub 仓库导入声明式数据导出插件。', 'plugin');
    const form = node('form', 'tools-dialog-form'); form.noValidate = true;
    const url = input('url', 'https://github.com/owner/repo'); url.required = true;
    const status = statusLine();
    const help = node('div', 'tools-plugin-help'); append(help, node('strong', '', '安装要求'), node('p', '', '仓库默认分支根目录需要包含 stock-predict-mailer-plugin.json。当前后端支持 exporter 类型插件。'));
    const footer = dialogFooter(dialog, '添加插件', status);
    append(form, field('GitHub 仓库地址', url), help, footer.footer); dialog.append(form);
    form.addEventListener('submit', async event => {
      event.preventDefault(); status.textContent = '';
      if (!url.checkValidity()) { status.textContent = '请输入有效的 GitHub 仓库地址。'; return; }
      footer.submit.disabled = true; status.textContent = '正在从 GitHub 获取插件…';
      try {
        await api('plugins/github', 'POST', {url: url.value.trim()});
        status.textContent = '插件已添加。';
        await load(true, window.PonyPluginBoard?.refresh());
        setTimeout(() => dialog.close(), 500);
      }
      catch (error) { status.textContent = `添加失败。${error.message}`; }
      finally { footer.submit.disabled = false; }
    });
    return dialog;
  }

  function open(kind, existing) {
    if (activeDialog) activeDialog.close();
    returnFocus = focusOnReturn(document.activeElement);
    if (kind === 'finance-source') return buildFinanceSourceDialog();
    return kind === 'mcp' ? buildMcpDialog(existing) : kind === 'custom' ? buildCustomDialog(existing) : buildPluginDialog();
  }

  function focusOnReturn(opener) {
    const id = opener.closest('[data-resource-id]')?.dataset.resourceId;
    return id ? () => {
      const card = [...root.querySelectorAll('[data-resource-id]')].find(item => item.dataset.resourceId === id);
      return [...(card?.querySelectorAll('button') || [])].find(button => button.textContent === opener.textContent) ||
        root.querySelector('[data-tools-search]');
    } : opener;
  }

  async function inspectMcp(item) {
    const opener = document.activeElement;
    const scope = AnalysisMode.capture();
    if (opener instanceof HTMLButtonElement) opener.disabled = true;
    try {
      const data = await api(`mcp/${item.id}/test`, 'POST', {});
      if (!AnalysisMode.sameOwner(scope) || document.body.dataset.view !== 'tools' || activeDialog) return;
      returnFocus = focusOnReturn(opener);
      const dialog = dialogShell(`${item.name} · 工具发现`, '可逐个安装工具。保存只读授权时会复核本次发现的工具契约。', 'mcp-discovery');
      const body = node('div', 'tools-discovery-body');
      append(body, node('p', 'tools-field-hint', `协议 ${data.protocol_version || '未知'} · ${data.tools.length} 个工具 · ${data.resources.length} 个资源`));
      const list = node('div', 'tools-discovery-list');
      for (const tool of data.tools) {
        const row = node('div', 'tools-discovery-row');
        const effect = item.allowed_tools.includes(tool.name) ? item.effects[tool.name] : 'deny';
        append(row, node('strong', '', tool.title || tool.name), node('span', '', effect === 'read' ? '只读' : effect === 'email' ? '邮件投递' : '未授权'));
        if (tool.title && tool.title !== tool.name) row.append(node('code', '', tool.name));
        const details = node('details', 'tools-contract');
        details.append(node('summary', '', '输入与返回结构'), node('pre', '', JSON.stringify({
          input: tool.inputSchema, output: tool.outputSchema || '运行时验证同标的 v1 上下文'
        }, null, 2)));
        row.append(details);
        if (data.discovery_token && /^[\p{L}\p{N}_.-]{1,128}$/u.test(tool.name)) {
          const binding = item.id + ':' + tool.name;
          const installed = scopeCatalog()?.some(entry => entry.id === binding && entry.installed);
          const status = node('span', 'hint'); status.role = 'status';
          if (installed) status.textContent = '已安装';
          else {
            const button = actionButton('安装', () => changeInstallation({id: binding}, button, status, true));
            row.append(button);
          }
          row.append(status);
        }
        list.append(row);
      }
      for (const resource of data.resources) list.append(node('div', 'tools-discovery-row', `资源 · ${resource.name} · ${resource.uri}`));
      append(body, list);
      const close = node('button', 'tools-secondary-button', '关闭'); close.type = 'button'; close.onclick = () => dialog.close();
      const manage = node('button', 'tools-primary-button', '编辑授权'); manage.type = 'button';
      manage.onclick = () => { dialog.close(); buildMcpDialog(state.mcp.find(service => service.id === item.id) || item, data.tools, data.discovery_token); };
      const footer = node('footer', 'tools-dialog-foot'); append(footer, node('span', 'tools-dialog-foot-spacer'), close, manage);
      dialog.append(body, footer);
      loadInstalled(true).catch(() => {});
    } catch (error) {
      loadInstalled(true).catch(() => {}).finally(() => {
        if (AnalysisMode.sameOwner(scope)) root.querySelector('#tools-status').textContent = `MCP 测试失败。${error.message}`;
      });
    } finally { if (opener instanceof HTMLButtonElement) opener.disabled = false; }
  }

  async function toggleMcp(item) {
    try {
      await api(`mcp/${item.id}`, 'PUT', {...item, enabled: !item.enabled});
      reads.delete('workflows/tools/mcp');
      await window.refreshConsole?.();
      await load(true);
    }
    catch (error) { root.querySelector('#tools-status').textContent = `更新失败。${error.message}`; }
  }

  async function removeMcp(item) {
    if (!confirm(`删除 MCP 服务“${item.name}”？被工作流或邮件引用的服务需要先解除引用。`)) return;
    try {
      await api(`mcp/${item.id}`, 'DELETE');
      reads.delete('workflows/tools/mcp');
      await window.refreshConsole?.();
      await load(true);
    }
    catch (error) { root.querySelector('#tools-status').textContent = `删除失败。${error.message}`; }
  }

  function editableSchema(record) {
    const paths = {};
    for (const tool of record.tools || []) {
      const method = String(tool.method || 'GET').toLowerCase();
      const path = tool.path || '/tool';
      paths[path] ||= {};
      paths[path][method] = {operationId: tool.name, summary: tool.description, parameters: (tool.parameters || []).map(name => ({name, in: 'query'}))};
    }
    return JSON.stringify({openapi: '3.0.0', info: {title: record.schemaTitle || record.name, version: record.schemaVersion || '1.0.0'}, paths}, null, 2);
  }

  function records() {
    const result = [];
    for (const item of scopeCatalog() || []) {
      const tags = item.kind === 'builtin' ? item.tags || ['内置工具'] :
        [item.state === 'email' ? '邮件投递' : '上下文', 'MCP 工具'];
      const status = item.available ? item.expert_only ? '已安装 · 适用专家' : '可用于普通分析' :
        [item.installed ? '已安装' : '可安装', item.reason].filter(Boolean).join(' · ');
      result.push({type: item.kind, id: item.id, label: item.name, description: item.description, source: item.source, tags, status, data: item});
    }
    for (const item of state.mcp) {
      const grants = item.allowed_tools.filter(name => item.effects?.[name] === 'read');
      const assigned = state.settings?.agents?.main?.tools;
      const ready = item.enabled ? grants.filter(name => assigned?.includes(item.id + ':' + name)).length : 0;
      const usage = state.errors.mcp || state.errors.settings || !assigned ? '工具配置待确认' :
        `${grants.length} 个只读授权 · ${ready} 个可用于分析`;
      const endpoint = item.transport === 'stdio' ? '本地 stdio 服务' : item.url;
      result.push({type: 'mcp', id: item.id, label: item.name, description: `${endpoint} · ${usage}`,
        tags: ['服务连接', 'MCP'], source: 'MCP 服务', status: item.enabled ? '已启用' : '已停用', data: item});
    }
    for (const item of state.custom) result.push({type: 'custom', id: item.id, label: item.name, description: `${item.tools.length} 个 OpenAPI 接口 · ${item.schemaTitle}`, tags: ['接口摘要', ...(item.tags || [])], source: '本地 OpenAPI', status: '可查看接口', data: item});
    for (const item of state.plugins) result.push({type: 'plugin', id: item.id, label: item.label, description: item.capabilities?.join(' · ') || '插件能力', tags: ['插件', item.kind || '扩展'], source: item.github_url || '内置插件', status: item.available ? '可用' : '缺依赖', data: item});
    const options = state.catalog?.nodes?.tool?.options || {};
    for (const [id, item] of Object.entries(options)) result.push({type: 'workflow', id: `workflow-tool-${id}`, label: item.label, description: item.detail, tags: ['工作流', '内置工具'], source: '专业节点注册表', status: '可加入流程', data: {id, ...item}});
    result.push({type: 'workflow', id: 'workflow-canvas', label: '专业工作流画布', description: '编排资料、MCP、分析、报告和邮件交付节点', tags: ['工作流', '编排'], status: '可编辑', data: {canvas: true}});
    return result;
  }

  function renderTags(resources) {
    const select = root.querySelector('[data-tools-tag]');
    const current = select.value;
    const tags = [...new Set(resources.flatMap(item => item.tags || []))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    select.replaceChildren(new Option('全部标签', ''));
    tags.forEach(tag => select.add(new Option(tag, tag)));
    select.value = tags.includes(current) ? current : '';
  }

  function filtered(resources) {
    const query = root.querySelector('[data-tools-search]').value.trim().toLowerCase();
    const tag = root.querySelector('[data-tools-tag]').value;
    return resources.filter(item => {
      const tabMatch = activeTab === 'all' || item.type === activeTab ||
        (activeTab === 'installed' && item.data.installed) ||
        (activeTab === 'finance' && item.tags.includes('金融股票')) ||
        (activeTab === 'mcp' && item.type === 'mcp-tool') ||
        (activeTab === 'analysis' && ['builtin', 'mcp-tool'].includes(item.type) && item.data.state !== 'email');
      const tagMatch = !tag || item.tags.includes(tag);
      const searchable = [item.label, item.description, item.source, item.id, ...(item.tags || [])].join(' ').normalize('NFKC').toLowerCase();
      const textMatch = query.normalize('NFKC').split(/\s+/).every(term => searchable.includes(term));
      return tabMatch && tagMatch && textMatch;
    });
  }

  function actionButton(label, fn, className = 'tools-card-button') {
    const button = node('button', className, label); button.type = 'button'; button.onclick = fn; return button;
  }

  function renderCard(item) {
    const card = node('article', 'tools-resource-card'); card.dataset.resourceType = item.type;
    card.dataset.resourceId = item.id;
    if (item.type === 'mcp') card.dataset.service = item.id;
    const icon = node('span', `tools-resource-icon tools-resource-icon-${item.type}`, item.type === 'mcp' ? '⌁' : item.type === 'plugin' ? '▣' : item.type === 'workflow' ? '↗' : '✦'); icon.setAttribute('aria-hidden', 'true');
    const heading = node('div', 'tools-resource-heading'); append(heading, node('strong', '', item.label));
    const copy = node('div', 'tools-resource-copy'); append(copy, heading, node('p', '', item.description));
    const tags = node('div', 'tools-card-tags'); for (const tag of item.tags || []) tags.append(node('span', '', tag));
    const footer = node('footer', 'tools-resource-footer');
    let details;
    if (['builtin', 'mcp-tool'].includes(item.type)) {
      const tool = item.data;
      const cutoff = item.type === 'mcp-tool' && tool.parameters.some(parameter => parameter.name === 'as_of' && parameter.required);
      card.dataset.binding = item.id;
      details = node('details', 'tools-contract'); details.open = expanded.has(item.id);
      details.append(node('summary', '', '查看详情'),
        node('p', '', tool.expert_only ? '适用专家按需补查' : tool.general_only ? '通用分析行情补充' :
          tool.state === 'email' ? '邮件投递' : '普通分析只读上下文'),
        node('p', '', '输入 · ' + tool.parameters.map(parameter => `${parameter.name}（${parameter.type}${parameter.required ? '，必填' : ''}）`).join('、')),
        node('p', '', '返回 · ' + tool.result),
        node('p', '', item.type === 'builtin' ? tool.requirements :
          `需要服务只读授权、当前契约复核及主 Agent 读取权限。调用传入本轮标的${cutoff ? '及预测截止时间' : ''}。`));
      details.querySelector('summary').onclick = event => {
        event.preventDefault();
        details.open = !details.open;
        if (details.open) expanded.add(item.id); else expanded.delete(item.id);
      };
      if (item.type === 'mcp-tool') {
        const binding = input('text', '', item.id);
        binding.readOnly = true;
        binding.onfocus = () => binding.select();
        details.append(field('主 Agent 读取工具标识', binding));
      }
      const feedback = node('span', 'hint'); feedback.role = 'status';
      const install = actionButton(tool.installed ? '卸载' : '安装', () => changeInstallation(tool, install, feedback));
      install.dataset.toolInstall = '';
      install.disabled = pendingInstalls.has(AnalysisMode.capture().owner + ':' + tool.id) ||
        (!tool.installed && ['service_removed','service_disabled','discover','offline','tool_removed'].includes(tool.state));
      append(footer, install);
      const profile = state.mcp.find(service => service.id === tool.server_id);
      if (profile) {
        append(footer, !profile.enabled && actionButton('启用服务', () => toggleMcp(profile)),
          actionButton('配置来源', () => open('mcp', profile)),
          actionButton('管理服务授权', () => inspectMcp(profile)),
          actionButton('主 Agent 授权', () => window.ConsoleNavigation.navigate('settings', {panel: 'roles'})));
      }
      append(footer, feedback);
    }
    if (item.type === 'mcp') {
      append(footer, actionButton('编辑', () => open('mcp', item.data)), actionButton('测试与发现', () => inspectMcp(item.data)),
        actionButton('主 Agent 授权', () => window.ConsoleNavigation.navigate('settings', {panel: 'roles'})),
        actionButton(item.data.enabled ? '停用' : '启用', () => toggleMcp(item.data)),
        actionButton('删除', () => removeMcp(item.data), 'tools-card-button tools-card-button-danger'));
    }
    if (item.type === 'custom') append(footer, actionButton('编辑', () => open('custom', {...item.data, schemaDraft: editableSchema(item.data)})), actionButton('删除', () => removeCustom(item.data), 'tools-card-button tools-card-button-danger'));
    if (item.type === 'plugin') {
      if (item.data.github_url) {
        const link = node('a', 'tools-resource-link', '查看来源 ↗');
        link.href = item.data.github_url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        const remove = actionButton('移除', () => removePlugin(item.data), 'tools-card-button tools-card-button-danger');
        remove.disabled = Boolean(state.errors.plugin);
        append(footer, link, remove);
      } else footer.append(node('small', 'hint', '随控制台提供'));
    }
    if (item.type === 'workflow') append(footer, actionButton(item.data.canvas ? '打开画布' : '加入工作流', () => item.data.canvas ? openWorkflow() : addWorkflowTool(item.data.id)));
    if (item.source) tags.append(node('small', 'hint', item.source));
    append(card, icon, copy, tags, node('span', 'tools-resource-status tools-card-state', item.status), footer, details); return card;
  }

  function render() {
    if (!root) return;
    const resources = records(); renderTags(resources); const matches = filtered(resources);
    const grid = root.querySelector('#tools-resource-grid'); grid.replaceChildren(...matches.map(renderCard));
    const empty = root.querySelector('#tools-empty');
    empty.hidden = !state.loaded || Boolean(loading) || Boolean(matches.length) || Boolean(Object.keys(state.errors).length);
    empty.querySelector('strong').textContent = activeTab === 'installed' && !resources.some(item => item.data.installed) ? '当前身份还没有安装工具。' :
      resources.length ? '没有匹配的工具。请调整搜索或筛选。' : '工具目录为空。';
    grid.setAttribute('aria-busy', String(Boolean(loading)));
    root.querySelector('#tools-resource-count').textContent = loading ? '正在读取资源' : `${resources.length} 个资源`;
    root.querySelector('#tools-filter-status').textContent = matches.length === resources.length ? '' : `${matches.length} 个匹配`;
    root.querySelector('#tools-status').textContent = Object.keys(state.errors).length ? Object.values(state.errors).join('；') : '';
    for (const button of root.querySelectorAll('[data-tools-tab]')) {
      const selected = button.dataset.toolsTab === activeTab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      button.setAttribute('aria-controls', 'tools-resource-grid');
    }
  }

  function removeCustom(item) {
    if (!confirm(`删除本地自定义工具“${item.name}”？`)) return;
    state.custom = state.custom.filter(value => value.id !== item.id); writeCustom(); render();
  }

  async function removePlugin(item) {
    if (!confirm(`移除插件“${item.label}”？`)) return;
    try {
      await api(`plugins/github/${encodeURIComponent(item.id)}`, 'DELETE');
      await load(true, window.PonyPluginBoard?.refresh());
    }
    catch (error) { root.querySelector('#tools-status').textContent = `移除失败。${error.message}`; }
  }

  function openWorkflow() {
    window.ConsoleNavigation.navigate('workflow-canvas');
  }

  async function addWorkflowTool(id) {
    openWorkflow();
    const scope = AnalysisMode.capture(), workbench = window.DesktopWorkbench;
    await workbench?.ensureToolCatalog();
    if (!AnalysisMode.current(scope) || location.hash !== '#workflow-canvas') return;
    const ready = workbench?.addBuiltinTool(id);
    if (ready) notice('已将工作流工具加入当前流程。');
    else notice('请打开可编辑的预测分析流程，并确认节点目录已加载且画布仍可添加节点。', true);
  }

  async function load(force = false, pluginRead = null) {
    if (!root) return;
    if (loading && !force) return loading;
    const request = (async () => {
      const get = path => api(path, 'GET', undefined, AbortSignal.timeout(10000));
      const requests = await Promise.allSettled([
        get('mcp'), pluginRead || window.PonyPluginBoard?.catalog(true) || get('plugins'),
        loadWorkflowCatalog(), get('settings'), loadInstalled(force)
      ]);
      if (loading !== request) return;
      state.errors = {};
      const [mcp, plugins, catalog, settings, installed] = requests;
      if (mcp.status === 'fulfilled') state.mcp = mcp.value; else state.errors.mcp = `MCP 加载失败。${mcp.reason.message}`;
      if (plugins.status === 'fulfilled') state.plugins = plugins.value.plugins || []; else state.errors.plugin = `插件加载失败。${plugins.reason.message}`;
      if (catalog.status === 'fulfilled') state.catalog = catalog.value; else state.errors.workflow = `工作流加载失败。${catalog.reason.message}`;
      if (settings.status === 'fulfilled') state.settings = settings.value; else state.errors.settings = `设置加载失败。${settings.reason.message}`;
      if (installed.status === 'rejected') state.errors.installed = `工具安装目录读取失败。${installed.reason.message}`;
      state.loaded = true;
    })().finally(() => {
      if (loading === request) { loading = null; render(); }
    });
    loading = request;
    render();
    return loading;
  }

  function handleGlobalAction(event) {
    const button = event.target.closest?.('[data-tools-action]');
    if (!button || !button.closest('#tools-center') || event.__toolsCenterHandled) return;
    event.__toolsCenterHandled = true;
    event.preventDefault();
    event.stopPropagation();
    try { open(button.dataset.toolsAction); }
    catch (error) {
      globalThis.openToolsFallback?.(button.dataset.toolsAction, error);
    }
  }

  function bind() {
    if (!root || root.dataset.bound) return;
    root.dataset.bound = 'true'; state.custom = readCustom();
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-tools-action]');
      if (!button || !root.contains(button)) return;
      event.preventDefault();
      event.stopPropagation();
      open(button.dataset.toolsAction);
    });
    root.querySelector('[data-tools-refresh]').onclick = () => load(true);
    root.querySelector('[data-tools-search]').oninput = render;
    root.querySelector('[data-tools-tag]').onchange = render;
    const tabs = [...root.querySelectorAll('[data-tools-tab]')];
    tabs.forEach((button, index) => {
      button.onclick = () => { activeTab = button.dataset.toolsTab; render(); };
      button.onkeydown = event => {
        const target = {ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
          Home: 0, End: tabs.length - 1}[event.key];
        if (target === undefined) return;
        event.preventDefault();
        tabs[target].click();
        tabs[target].focus();
      };
    });
    render();
  }

  function install() {
    root = document.getElementById('tools-center'); bind();
  }

  function safeInstall() {
    try { install(); }
    catch (error) {
      globalThis.ToolsCenterError = error;
      root = null;
      document.getElementById('tools-status')?.replaceChildren(node('span', '', `工具中心初始化失败。${error.message || error}`));
    }
  }

  function view(name) {
    if (!root) safeInstall();
    document.body.classList.toggle('tools-center-view', name === 'tools');
    root?.closest('[data-view-pane]')?.classList.toggle('tools-page-active', name === 'tools');
    if (name === 'tools') load().catch(error => { root.querySelector('#tools-status').textContent = error.message; });
  }

  document.addEventListener('click', handleGlobalAction, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeInstall, {once: true}); else safeInstall();
  return {install, view, refresh: () => load(true), openAction: kind => open(kind),
    activeTools, toolAccess, loadMcpChoices, loadWorkflowCatalog, loadInstalled, installedCatalog: scopeCatalog,
    identityChanged() { personal = null; catalogRead = null; expanded.clear(); if (document.body.dataset.view === 'tools') load(true); }};
})();
