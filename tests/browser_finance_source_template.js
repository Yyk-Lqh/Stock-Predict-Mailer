/* gstack /browse through run_workflow_browser.py --case finance-source-template. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19590') throw Error('Use the disposable tool fixture');
  const state = window.financeSourceQA = {stage:'running', checks:[]};
  const paths = JSON.parse(sessionStorage.getItem('finance-source-fixture'));
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const button = (host, label) => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  const resource = id => [...$('tools-resource-grid').children].find(node => node.dataset.resourceId === id);
  const profiles = async () => (await api('mcp')).filter(profile => profile.args.includes('mcp_server.finance_context'));
  const discovery = () => document.querySelector('.tools-dialog-mcp-discovery[open]');
  const mcpForm = () => document.querySelector('.tools-dialog-mcp[open]');
  const discoveryRow = (dialog, name) => [...dialog.querySelectorAll('.tools-discovery-row')].find(node => node.querySelector('code')?.textContent === name);
  async function wait(read, label) {
    const deadline = Date.now() + 24000;
    do {
      const result = await read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 70));
    } while (Date.now() < deadline);
    throw Error('Timed out: ' + label);
  }
  async function shot(stage) {
    state.stage = stage;
    await wait(() => window.financeSourceContinue === stage, 'screenshot ' + stage);
  }
  async function close(dialog) {
    dialog.querySelector('.tools-dialog-close').click();
    await wait(() => !dialog.isConnected, 'closed dialog');
  }
  async function openTemplate(path) {
    const opener = document.querySelector('[data-tools-action="finance-source"]');
    opener.focus(); opener.click();
    const dialog = await wait(() => document.querySelector('.tools-dialog-finance-source[open]'), 'finance template');
    if (path) {
      const source = dialog.querySelector('[data-finance-source]');
      source.value = 'file';
      source.dispatchEvent(new Event('change'));
      dialog.querySelector('[data-finance-path]').value = path;
    }
    return dialog;
  }
  async function discoverTemplate(dialog) {
    dialog.querySelector('form').requestSubmit();
    return wait(() => {
      const error = dialog.querySelector('[data-state="error"]');
      if (error?.textContent) throw Error(error.textContent);
      const status = $('tools-status').textContent;
      if (status.includes('MCP 测试失败')) throw Error(status);
      return discovery();
    }, 'automatic stdio discovery');
  }

  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'console readiness');
    const invalid = await openTemplate(paths.bad);
    await shot('finance-source-narrow');
    invalid.querySelector('form').requestSubmit();
    await wait(() => invalid.textContent.includes('资料文件格式无效'), 'invalid data feedback');
    assert((await profiles()).length === 0, 'Invalid JSON unexpectedly saved a profile');
    await close(invalid);
    assert(document.activeElement.matches('[data-tools-action="finance-source"]'), 'The dialog should return focus to its opener');
    state.checks.push('The JSON template fits a narrow viewport and rejected invalid data without creating a service');

    const demo = await discoverTemplate(await openTemplate());
    const quote = discoveryRow(demo,'quote_snapshot');
    assert(quote?.textContent.includes('未授权') && discoveryRow(demo,'filing_snapshot'), 'Expected two discovered tools with no grant');
    button(quote,'安装').click();
    await wait(() => quote.textContent.includes('已安装'), 'demo tool installed');
    const demoProfile = (await profiles())[0];
    assert(demoProfile.transport === 'stdio' && demoProfile.allowed_tools.length === 0, 'Preset should never grant access');
    await close(demo);
    const duplicate = await discoverTemplate(await openTemplate());
    assert(discoveryRow(duplicate,'quote_snapshot').textContent.includes('已安装') && (await profiles()).length === 1,
      'Reopening the demo must reuse its original profile and installation');
    await close(duplicate);
    state.checks.push('The demo created one stdio profile and repeated setup retained the same installed tool');

    const file = await discoverTemplate(await openTemplate(paths.good));
    const customProfile = (await profiles()).find(profile => profile.args.includes(paths.good));
    assert(customProfile && customProfile.allowed_tools.length === 0 && customProfile.id !== demoProfile.id,
      'The custom data file must remain a distinct ungranted source with one argument for its path');
    const customQuote = discoveryRow(file,'quote_snapshot');
    button(customQuote,'安装').click();
    await wait(() => customQuote.textContent.includes('已安装'), 'file tool installed');
    await shot('finance-source-discovery');
    button(file,'编辑授权').click();
    const grant = await wait(mcpForm, 'stdio grant configuration');
    assert(grant.querySelector('[data-mcp-command]').checkVisibility() && !grant.querySelector('input[type=url]').checkVisibility(),
      'Editing an stdio service should show its command without HTTP fields');
    assert(JSON.parse(grant.querySelector('[data-mcp-args]').value).includes(paths.good), 'Editing lost the path argument');
    grant.querySelector('[data-mcp-tool="quote_snapshot"]').value = 'read';
    grant.querySelector('form').requestSubmit();
    await wait(() => !grant.isConnected, 'saved read and contract review');
    const binding = `${customProfile.id}:quote_snapshot`;
    const installed = await wait(() => resource(binding), 'installed custom card');
    button(installed,'主 Agent 授权').click();
    const role = await wait(() => $('role-main-tools').checkVisibility() && $('role-main-tools'), 'Agent tool settings');
    role.value = binding;
    role.dispatchEvent(new Event('input', {bubbles:true}));
    $('settings-form').requestSubmit();
    await wait(() => settings.agents.main.tools.join() === binding, 'saved Agent tool permission');

    ConsoleNavigation.navigate('tools');
    const service = await wait(() => resource(customProfile.id), 'file service card');
    button(service,'编辑').click();
    const edit = await wait(mcpForm, 'edit existing stdio service');
    edit.querySelector('input[placeholder="例如：股票数据服务"]').value = '我的本地财务资料';
    edit.querySelector('form').requestSubmit();
    await wait(() => !edit.isConnected, 'saved display name');
    const renamed = await wait(() => resource(binding)?.textContent.includes('可用于普通分析') && resource(binding), 'review retained after editing');
    assert(renamed.textContent.includes('我的本地财务资料'), 'The renamed source should appear in the installed tool card');
    state.checks.push('A custom file was discovered and reviewed, and renaming its stdio profile preserved authorization');

    document.querySelector('[data-tools-action="mcp"]').click();
    const manual = await wait(mcpForm, 'new manual MCP profile');
    const transport = manual.querySelector('[data-mcp-transport]');
    transport.value = 'stdio';
    transport.dispatchEvent(new Event('change'));
    manual.querySelector('input[placeholder="例如：股票数据服务"]').value = '手动 stdio 服务';
    manual.querySelector('[data-mcp-command]').value = customProfile.command;
    const args = manual.querySelector('[data-mcp-args]');
    args.value = '["-m", 1]';
    manual.querySelector('form').requestSubmit();
    await wait(() => manual.textContent.includes('启动参数须为 JSON 字符串数组'), 'invalid argument feedback');
    args.value = JSON.stringify(customProfile.args);
    manual.querySelector('[data-mcp-env]').value = '{"EXAMPLE_MODE":"checkout-only"}';
    manual.querySelector('form').requestSubmit();
    await wait(() => !manual.isConnected, 'manual stdio save');
    const manualProfile = (await profiles()).find(profile => profile.name === '手动 stdio 服务');
    assert(manualProfile?.env_keys.join() === 'EXAMPLE_MODE' && !JSON.stringify(manualProfile).includes('checkout-only') &&
      manualProfile.args.join() === customProfile.args.join(), 'Manual stdio editing must preserve arguments and mask variable values');
    state.checks.push('The general editor can add a new stdio service and saves launch arguments and write-only variables');

    ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
    await Workbench.newAnalysis();
    $('load-mock').click();
    const draft = JSON.parse($('task-data').value);
    delete draft.context;
    delete draft.chart_data;
    $('task-data').value = JSON.stringify(draft);
    $('task-data').dispatchEvent(new Event('input', {bubbles:true}));
    $('composer-tools').click();
    const selected = await wait(() => [...$('composer-popover').querySelectorAll('[data-analysis-tool]')].find(
      input => input.dataset.analysisTool === binding && !input.disabled), 'file tool available to ordinary analysis');
    selected.click();
    ComposerControls.close();
    $('conversation-message').value = '查看我新增的文件里的价格和成交量';
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    let submitted;
    const original = window.fetch;
    window.fetch = async (path, options) => {
      const response = await original(path, options);
      if (path === '/api/tasks' && options.method === 'POST')
        submitted = {payload:JSON.parse(options.body), accepted:await response.clone().json()};
      return response;
    };
    let task;
    try {
      $('task-form').requestSubmit();
      const receipt = await wait(() => submitted, 'ordinary analysis request');
      assert(receipt.payload.tools.join() === binding && receipt.accepted.id, JSON.stringify(receipt.accepted));
      const scope = AnalysisMode.capture();
      task = await wait(async () => {
        const row = await api('tasks/' + receipt.accepted.id,'GET',undefined,undefined,scope);
        return ['completed','failed','canceled'].includes(row.status.state) && row;
      }, 'ordinary analysis completion');
    } finally { window.fetch = original; }
    assert(task.status.state === 'completed', JSON.stringify(task.metadata.error));
    const analysis = task.artifacts[0].parts[0].data.analysis;
    assert(analysis.facts.some(fact => fact.id === 'local-finance.source-template.quote.close' && fact.value === 105.75) &&
      analysis.tool_receipts[0].status === 'returned' && analysis.tool_receipts[0].binding === binding,
      'The actual report should contain only observations returned from the chosen JSON profile');
    state.task = {id:task.id, selected:submitted.payload.tools, receipts:analysis.tool_receipts, activity:task.metadata.tool_activity, facts:analysis.facts};
    $('report-open').click();
    AnalysisInput.open('report');
    const detail = await wait(() => [...$('report').querySelectorAll('summary')].find(node => node.textContent.includes('本轮选择的工具')), 'report receipt');
    detail.parentElement.open = true;
    detail.scrollIntoView({block:'center', behavior:'instant'});
    await shot('finance-source-report');
    state.checks.push('Ordinary analysis actually invoked the selected stdio tool and cited the user JSON value');
    state.stage = 'passed';
  })().catch(error => Object.assign(state, {stage:'failed', error:error.stack}));
})();
