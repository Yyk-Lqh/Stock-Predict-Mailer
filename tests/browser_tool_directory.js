/* gstack /browse, browser_console_fixture.py --port 19530 --expert-fixture --tool-http-port 19531. */
(() => {
  if (location.port !== '19530') throw Error('Use the disposable tool directory fixture');
  const checks = [], requests = [], receipts = [];
  const state = window.toolDirectoryQA = {stage: 'running', checks, requests, receipts};
  const original = window.fetch;
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const find = (host, label) => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === label);
  const grid = $('tools-resource-grid'), menu = $('composer-popover');
  const card = id => [...grid.children].find(item => item.dataset.binding === id);
  const field = id => [...menu.querySelectorAll('input')].find(input => input.dataset.analysisTool === id);
  const later = () => new Promise(resolve => setTimeout(resolve, 60));
  async function wait(condition, label) {
    for (let i = 0; i < 240; i++) {
      const value = await condition();
      if (value) return value;
      await later();
    }
    throw Error('Timeout: ' + label);
  }
  async function shot(stage) {
    state.stage = stage;
    await wait(() => window.toolDirectoryContinue === stage, stage);
  }
  function toggle(id) { const input = field(id); assert(input && !input.disabled, 'Unavailable: ' + id); input.click(); }
  async function choices(id) {
    if (menu.hidden) $('composer-tools').click();
    if (id) await wait(() => field(id), 'installed tool choice ' + id);
  }
  async function submit(expected, question, expert = '', hasFacts = false) {
    ComposerControls.close();
    if (!$('conversation-id').value) await Workbench.newAnalysis();
    if (expert) assert(ComposerControls.selectExpert(expert), 'select expert');
    $('load-mock').click();
    const input = JSON.parse($('task-data').value);
    if (!hasFacts) {
      delete input.context;
      delete input.chart_data;
    }
    $('task-data').value = JSON.stringify(input);
    $('conversation-message').value = question;
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    const index = requests.length;
    $('task-form').requestSubmit();
    const id = await wait(() => receipts[index]?.id, 'submitted receipt ' + question);
    assert(requests[index].tool_selection === 'installed' && JSON.stringify(requests[index].tools) === JSON.stringify(expected), 'Wrong tool payload');
    const done = await wait(async () => {
      const task = await api('tasks/' + id, 'GET', undefined, undefined, AnalysisMode.capture());
      return ['completed','failed','canceled'].includes(task.status.state) && task;
    }, 'task completion');
    assert(done.status.state === 'completed', JSON.stringify(done.metadata));
    const analysis = done.artifacts[0].parts[0].data.analysis;
    receipts[index] = {id, selected: done.metadata.request.tools, receipts: analysis.tool_receipts,
      references: analysis.expert_review?.findings.map(item => item.evidence_ids), facts: analysis.facts.map(item => item.id)};
    await wait(() => !pendingSubmissions.has('standard'), 'submit finished');
    return analysis;
  }
  (async () => {
    await wait(() => consoleConfigState === 'ready' && memoryKey && !$('task-form').inert, 'configuration');
    // Existing saved draft on a reload must restore its exact bindings.
    const saved = sessionStorage.getItem('tool-directory-reload');
    if (saved) {
      const evidence = JSON.parse(saved);
      await wait(() => $('conversation-id').value === evidence.cid && ! $('task-form').inert, 'reload restored session');
      assert(JSON.stringify(ComposerControls.toolSnapshot()) === JSON.stringify(evidence.binding), 'Reload lost the session selection');
      sessionStorage.removeItem('tool-directory-reload');
      Object.assign(state, evidence, {stage:'passed', checks:[...evidence.checks, 'refresh restored its own draft and installed catalog']});
      return;
    }
    ConsoleNavigation.navigate('tools');
    const market = 'stock:daily_bars';
    await wait(() => card(market), 'built-in tool card');
    const search = document.querySelector('[data-tools-search]');
    search.value = '不匹配的工具';
    search.dispatchEvent(new Event('input'));
    assert(!$('tools-empty').hidden && !grid.childElementCount, 'no-match status');
    search.value = ''; search.dispatchEvent(new Event('input'));
    let writes = 0;
    let failRead = false;
    window.fetch = async (path, options) => {
      if (path === '/api/memory/tools' && failRead) return Response.json({error:{message:'夹具目录读取失败'}}, {status:503});
      if (path === '/api/memory/tools/' + encodeURIComponent(market) && options.method === 'PUT') {
        writes++;
        if (writes === 1) return Response.json({error:{message:'夹具安装失败'}}, {status:503});
      }
      const response = await original(path, options);
      if (path === '/api/tasks' && options.method === 'POST') {
        requests.push(JSON.parse(options.body));
        receipts.push(await response.clone().json());
      }
      return response;
    };
    failRead = true;
    document.querySelector('[data-tools-refresh]').click();
    await wait(() => $('tools-status').textContent.includes('夹具目录读取失败'), 'read failure');
    failRead = false;
    document.querySelector('[data-tools-refresh]').click();
    const install = await wait(() => card(market)?.querySelector('[data-tool-install]'), 'catalog retry');
    install.click(); install.click();
    await wait(() => install.textContent === '重试安装', 'retry installation');
    assert(writes === 1, 'rapid click was not coalesced');
    install.click();
    await wait(() => card(market)?.querySelector('[data-tool-install]').textContent === '卸载', 'built-in installed');
    checks.push('directory empty result, read failure, install failure and rapid clicks');

    document.querySelector('[data-tools-action="mcp"]').click();
    const configuration = await wait(() => document.querySelector('.tools-dialog-mcp[open]'), 'source configuration');
    configuration.querySelector('input[type=url]').value = 'http://127.0.0.1:19531/mcp';
    const label = '很长的中文工具服务来源名称用于核对换行与卡片对齐';
    configuration.querySelector('input[placeholder="例如：股票数据服务"]').value = label;
    configuration.querySelector('form').requestSubmit();
    await wait(() => !configuration.open, 'saved source');
    const service = await wait(() => [...grid.children].find(item => item.dataset.service && item.textContent.includes(label)), 'new service card');
    find(service,'测试与发现').click();
    const discovery = await wait(() => document.querySelector('.tools-dialog-mcp-discovery[open]'), 'real service discovery');
    const rows = [...discovery.querySelectorAll('.tools-discovery-row')];
    for (const name of ['closes', 'fundamentals', 'wrong_parameter']) {
      const row = rows.find(item => item.querySelector('strong')?.textContent === name);
      assert(row?.textContent.includes('未授权'), 'new discoveries must deny by default');
      find(row, '安装').click();
      await wait(() => row.textContent.includes('已安装'), 'individual installation ' + name);
    }
    const sid = service.dataset.service, a = sid + ':closes', b = sid + ':fundamentals', incompatible = sid + ':wrong_parameter';
    assert(card(a)?.textContent.includes('待授权') && card(incompatible)?.textContent.includes('不兼容'), 'installed states');
    await shot('discovery');
    find(discovery,'编辑授权').click();
    const authorization = await wait(() => document.querySelector('.tools-dialog-mcp[open]'), 'authorization editor');
    for (const name of ['closes','fundamentals']) authorization.querySelector(`[data-mcp-tool="${name}"]`).value = 'read';
    authorization.querySelector('form').requestSubmit();
    await wait(() => !authorization.open, 'review committed');
    const bindings = [a,b].map(id => card(id).querySelector('.tools-contract input[readonly]').value);
    const toolMode = AnalysisMode.active();
    find(card(a), '主 Agent 授权').click();
    const role = await wait(() => $('role-main-tools')?.checkVisibility() && $('role-main-tools'), 'roles entry');
    assert(location.hash === '#settings/roles' && AnalysisMode.active() === toolMode, 'Tool authorization changed mode or lost its settings section');
    role.value = bindings.join(',');
    role.dispatchEvent(new Event('input', {bubbles:true}));
    $('settings-form').requestSubmit();
    await wait(() => settings.agents.main.tools.join() === [a,b].join(), 'saved main Agent settings');
    await shot('agents');
    history.back();
    await wait(() => location.hash === '#tools' && card(a)?.textContent.includes('可用于普通分析'), 'read and Agent permission reflected after returning');
    card(a).querySelector('summary').click();
    document.querySelector('[data-tools-tab="installed"]').click();
    await shot('directory');
    checks.push('installed built-in plus separate MCP bindings, read review, incompatibility and source names');

    ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
    await Workbench.newAnalysis();
    const cid = $('conversation-id').value;
    await choices(a);
    assert(!field(a).checked && !field(b).checked, 'empty new conversation');
    toggle(a);
    await shot('selection');
    const one = await submit([a], '只选第一项');
    assert(one.tool_receipts[0].status === 'returned' && one.facts.some(item => item.id === 'fixture-closes'), 'one tool execution');

    await choices(b); toggle(b);
    const two = await submit([a,b], '同时选择两项');
    assert(two.tool_receipts.every(item => item.status === 'returned'), JSON.stringify(two.tool_receipts));
    await choices(a); find(menu,'清空本轮选择').click();
    const empty = await submit([], '清空工具');
    assert(empty.tool_receipts.length === 0, 'unexpected execution after clear');
    checks.push('one, two and empty explicit selections executed through ordinary composer');

    await api('memory/experts/research-notes', 'PUT');
    await ExpertSettings.refresh();
    await choices(a); toggle(a);
    const lookup = await submit([a], '需要补查的合成资料', 'research-notes');
    assert(lookup.tool_receipts[0].status === 'returned' && lookup.expert_review?.findings.some(
      item => item.evidence_ids.includes('expert-tool:1')), 'expert receipt citation');
    $('report-open').click();
    AnalysisInput.open('report');
    const reportReceipt = await wait(() => [...$('report').querySelectorAll('summary')].find(node =>
      node.textContent.includes('本轮选择的工具')), 'report tool receipt');
    reportReceipt.parentElement.open = true;
    await shot('report');
    const direct = await submit([a], '已有合成事实，直接研判', 'research-notes', true);
    assert(direct.tool_receipts[0].status === 'not_called', 'expert should complete directly with evidence');
    checks.push('expert native lookup returned a report citation; adequate evidence yielded no tool call');

    await Workbench.newAnalysis();
    assert(ComposerControls.toolSnapshot().length === 0, 'selection leaked to a new session');
    const existing = await wait(() => document.querySelector(`[data-conversation="${cid}"]`), 'first session');
    existing.click();
    await wait(() => $('conversation-id').value === cid && !$('task-form').inert, 'first session restoration');
    await choices(a);
    if (!field(a).checked) toggle(a);
    await api('memory/tools/' + encodeURIComponent(a), 'DELETE');
    ComposerControls.close();
    await choices(b);
    await wait(() => menu.textContent.includes('重新授权') || menu.textContent.includes('不可用'), 'stale draft feedback');
    const historic = await api('tasks/' + receipts[0].id, 'GET', undefined, undefined, AnalysisMode.capture());
    assert(historic.artifacts[0].parts[0].data.analysis.tool_receipts[0].binding === a, 'history lost tool identity');
    find(menu,'清空本轮选择').click();
    toggle(b);
    checks.push('session separation, uninstall warning and unchanged historical receipts');
    ComposerControls.close();
    await DesktopWorkbench.setMode('focus');
    assert($('composer-tools').hidden, 'ordinary tool picker leaked into professional mode');
    await DesktopWorkbench.setMode('hall');
    await wait(() => $('conversation-id').value === cid && !$('task-form').inert, 'restoring ordinary mode');
    assert(ComposerControls.toolSnapshot().join() === b, 'mode change lost ordinary draft');
    const firstKey = memoryKey;
    const secondIdentity = await api('memory/access', 'POST', {});
    await useMemoryKey(secondIdentity.key);
    const otherCatalog = await ToolsCenter.loadInstalled();
    assert(!ComposerControls.toolSnapshot().length && !otherCatalog.some(item => item.installed), 'tool installation or draft leaked to another identity');
    await useMemoryKey(firstKey);
    await wait(() => $('conversation-id').value === cid && !$('task-form').inert, 'restoring first identity');
    assert(ComposerControls.toolSnapshot().join() === b, 'identity change lost ordinary draft');
    checks.push('identity and mode changes restore only the originating draft and installations');
    sessionStorage.setItem('tool-directory-reload', JSON.stringify({cid, binding:[b], checks, requests, receipts}));
    state.stage = 'reload';
  })().catch(error => Object.assign(state, {stage:'failed', error:error.stack}))
    .finally(() => {window.fetch = original;});
})();
