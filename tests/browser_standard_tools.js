/* Run with gstack browse on the disposable browser_console_fixture.py service at port 8947. */
(async () => {
  if (location.origin !== 'http://127.0.0.1:8947') throw Error('Use the disposable tools fixture');
  const checks = [];
  window.standardToolsQA = {stage: 'running', checks};
  const realFetch = window.fetch;
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(read, message) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error('Timeout: ' + message);
  }
  const button = (host, label) => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label);
  const json = (value, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}});
  try {
    await wait(() => consoleConfigState === 'ready', 'console configuration');
    document.querySelector('[data-desktop-mode="hall"]').click();
    await wait(() => AnalysisMode.active() === 'standard', 'ordinary mode');
    const fixture = await api('mcp', 'POST', {
      name: 'MCP 授权验收', url: 'http://127.0.0.1:9/mcp', auth_token: 'fixture-credential',
      allowed_tools: ['keep_read', 'revoke_read', 'old_deny'], allowed_resources: ['fixture://kept'],
      effects: {keep_read: 'read', revoke_read: 'read', old_deny: 'deny', hidden_deny: 'deny'},
    });
    const toolPath = `/api/mcp/${fixture.id}`;
    const readServer = () => api(`mcp/${fixture.id}`);
    const discovery = {
      status: 'ok', protocol_version: 'fixture',
      tools: ['revoke_read', 'new_read', 'new_mail', '<img src=x onerror=alert(1)>'].map(name => ({name, inputSchema: {type: 'object'}})),
      resources: [{name: '已有资料', uri: 'fixture://kept'}],
    };
    let failSave = true;
    const writes = [];
    window.fetch = (path, options) => {
      if (options?.method === 'POST' && path === `${toolPath}/test`) return Promise.resolve(json(discovery));
      if (options?.method === 'PUT' && path === toolPath) {
        writes.push(JSON.parse(options.body));
        if (failSave) return Promise.resolve(json({error: {code: 'FIXTURE', message: '模拟保存错误'}}, 400));
      }
      return realFetch(path, options);
    };
    document.querySelector('#sidebar [data-view="tools"]').click();
    await wait(() => location.hash === '#tools', 'tools center route');
    document.querySelector('[data-tools-tab="mcp"]').click();
    const card = await wait(() => [...document.querySelectorAll('[data-resource-type="mcp"]')]
      .find(item => item.textContent.includes(fixture.name)), 'local service card');
    assert(card.querySelector('.tools-resource-status').textContent === '已启用', 'Enablement must not claim a tested connection');
    const inspect = button(card, '测试与发现');
    inspect.focus();
    inspect.click();
    const found = await wait(() => document.querySelector('.tools-dialog-mcp-discovery[open]'), 'discovery dialog');
    assert(found.textContent.includes('fixture://kept') && !found.querySelector('img'), 'Discovery renders literal results');
    button(found, '编辑授权').click();
    const editor = await wait(() => document.querySelector('.tools-dialog-mcp[open]'), 'permission editor');
    const grant = name => [...editor.querySelectorAll('select[data-mcp-tool]')].find(select => select.dataset.mcpTool === name);
    assert(grant('new_read').checkVisibility() && grant('new_read').value === 'deny' && grant('new_mail').value === 'deny',
      'New discoveries default to deny in a visible permissions pane');
    assert(grant('keep_read').value === 'read' && grant('old_deny').value === 'deny', 'Existing grants and explicit denials are displayed');
    grant('new_read').value = 'read';
    grant('new_mail').value = 'email';
    grant('revoke_read').value = 'deny';
    const beforeSave = await readServer();
    assert(writes.length === 0 && beforeSave.allowed_tools.includes('revoke_read') && !beforeSave.allowed_tools.includes('new_read'),
      'Reading discovery and editing local controls do not persist grants');
    editor.querySelector('form').requestSubmit();
    await wait(() => editor.querySelector('[role="status"]').textContent.includes('模拟保存错误'), 'save validation error');
    assert(grant('new_read').value === 'read' && grant('new_mail').value === 'email' && grant('revoke_read').value === 'deny',
      'A failed save must retain all draft changes');
    assert((await readServer()).allowed_tools.includes('revoke_read'), 'A failed save must leave the stored grants intact');
    failSave = false;
    editor.querySelector('form').requestSubmit();
    await wait(() => !editor.open, 'explicit save and close');
    const saved = await readServer();
    assert(saved.allowed_tools.join(',') === 'keep_read,old_deny,new_read,new_mail', 'Only explicit grants and revocations update the allowlist');
    assert(saved.effects.keep_read === 'read' && saved.effects.new_read === 'read' && saved.effects.new_mail === 'email' &&
      saved.effects.revoke_read === 'deny' && saved.effects.old_deny === 'deny' && saved.effects.hidden_deny === 'deny' &&
      !Object.hasOwn(saved.effects, discovery.tools.at(-1).name), 'Effects preserve existing entries and only apply changed permissions');
    assert(saved.allowed_resources.join(',') === 'fixture://kept' && saved.has_secret && !Object.hasOwn(writes.at(-1), 'auth_token'),
      'Saving tool grants preserves resources and the stored credential');
    checks.push('发现结果默认拒绝；保存失败保留草稿；显式保存更新只读与邮件授权和撤销，并保留旧拒绝、资源和凭据');

    document.querySelector('[data-tools-tab="workflow"]').click();
    const canvas = await wait(() => button(document.getElementById('tools-resource-grid'), '打开画布'), 'workflow card');
    canvas.click();
    await wait(() => location.hash === '#workflow-canvas' && AnalysisMode.active() === 'professional', 'professional canvas route');
    checks.push('工具中心通过画布直达路由切换到专业模式');
    window.standardToolsQA = {stage: 'passed', checks};
  } catch (error) {
    window.standardToolsQA = {stage: 'failed', checks, error: error.stack};
  } finally {
    window.fetch = realFetch;
  }
})();
