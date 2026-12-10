/* gstack /browse through run_workflow_browser.py --case finance-tools. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19560') throw Error('Use the disposable finance tool fixture');
  const volatility = 'stock:price_volatility', errors = 'stock:forecast_errors';
  const priceTools = ['stock:price_performance','stock:price_averages',volatility];
  const ids = [...priceTools,'stock:forecast_history','stock:forecast_evaluations',errors];
  const state = window.financeToolsQA = {stage:'running', checks:[], tasks:[]};
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(read, label) {
    const until = Date.now() + 16000;
    do {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 65));
    } while (Date.now() < until);
    throw Error('Timed out: ' + label);
  }
  const card = id => [...$('tools-resource-grid').children].find(item => item.dataset.binding === id);
  const field = id => [...$('composer-popover').querySelectorAll('input[data-analysis-tool]')].find(input => input.dataset.analysisTool === id);
  async function stage(name) {
    state.stage = name;
    await wait(() => window.financeToolsContinue === name, 'screenshot ' + name);
  }
  async function submit(question, expected, expert = '') {
    ComposerControls.close();
    if (expert) assert(ComposerControls.selectExpert(expert), 'Expert could not be selected');
    $('load-mock').click();
    const payload = JSON.parse($('task-data').value);
    delete payload.context;
    $('task-data').value = JSON.stringify(payload);
    $('conversation-message').value = question;
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    const scope = AnalysisMode.capture();
    let request, accepted;
    const original = window.fetch;
    window.fetch = async (path, options) => {
      const response = await original(path, options);
      if (path === '/api/tasks' && options.method === 'POST') {
        request = JSON.parse(options.body);
        accepted = await response.clone().json();
      }
      return response;
    };
    try {
      $('task-form').requestSubmit();
      const task = await wait(() => accepted, 'analysis submission');
      assert(task.id && request.tool_selection === 'installed' && request.tools.join() === expected.join(),
        'The composer did not send the selected financial tools: ' + JSON.stringify(task));
      const done = await wait(async () => {
        const value = await api('tasks/' + task.id,'GET',undefined,undefined,scope);
        return ['completed','failed','canceled'].includes(value.status.state) && value;
      }, 'analysis result');
      assert(done.status.state === 'completed', JSON.stringify(done.metadata));
      const analysis = done.artifacts[0].parts[0].data.analysis;
      state.tasks.push({id:done.id, tools:request.tools, receipts:analysis.tool_receipts, activity:done.metadata.tool_activity});
      await wait(() => !pendingSubmissions.has('standard'), 'composer completion');
      return analysis;
    } finally {
      window.fetch = original;
    }
  }
  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'console configuration');
    ConsoleNavigation.navigate('tools');
    document.querySelector('[data-tools-tab="finance"]').click();
    for (const id of ids) {
      const install = await wait(() => card(id)?.querySelector('[data-tool-install]'), 'catalog item ' + id);
      assert(install.textContent === '安装', 'New tools must be optional');
      install.click();
      await wait(() => card(id)?.querySelector('[data-tool-install]').textContent === '卸载', 'installation ' + id);
    }
    card(volatility).querySelector('summary').click();
    assert(card(volatility).querySelector('details').textContent.includes('至少需要 3 个价格'), 'The directory did not explain the volatility minimum');
    await stage('finance-directory');
    ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
    await Workbench.newAnalysis();
    $('composer-tools').click();
    await wait(() => ids.every(id => field(id) && !field(id).checked), 'installed financial choices');
    for (const id of ids) field(id).click();
    const ordinary = await submit('核对本轮财务工具的本地观测数据', ids);
    const statuses = new Map(ordinary.tool_receipts.map(item => [item.binding,item.status]));
    assert(priceTools.every(id => statuses.get(id) === 'returned') && ids.slice(priceTools.length,-1).every(id => statuses.get(id) === 'empty'),
      'Expected price results and honest empty history');
    const budget = state.tasks[0].activity.find(item => item.binding === errors);
    assert(budget.attempts === 0 && budget.status === 'before_dispatch_failed' && budget.code === 'TOOL_LIMIT',
      'The final selection should be tracked when the tool budget is exhausted');
    assert(ordinary.facts.some(fact => fact.id === ids[0] + ':return') &&
      ordinary.facts.some(fact => fact.id === ids[1] + ':mean5') &&
      ordinary.facts.some(fact => fact.id === volatility + ':volatility' && fact.value > 0), 'The ordinary report lost the calculated facts');
    assert(state.tasks[0].activity.filter(item => item.binding !== errors).every(item => item.attempts === 1),
      'Local finance dispatches were not recorded');
    $('report-open').click();
    AnalysisInput.open('report');
    const details = await wait(() => [...$('report').querySelectorAll('summary')].find(node =>
      node.textContent.includes('本轮选择的工具')), 'financial report receipts');
    details.parentElement.open = true;
    details.scrollIntoView({block:'center', behavior:'instant'});
    await stage('finance-report');
    state.checks.push('Six tools installed independently; ordinary mode cited volatility and tracked a selection skipped by the tool budget');

    await Workbench.newAnalysis();
    $('composer-tools').click();
    await wait(() => field(errors), 'numeric archive lookup');
    field(errors).click();
    const archive = await submit('检查同口径历史数值预测误差', [errors]);
    assert(archive.tool_receipts[0].status === 'empty' && archive.tool_receipts[0].code === 'FINANCE_NO_DATA' &&
      state.tasks[1].activity[0].attempts === 1 && !archive.facts.some(fact => fact.id.startsWith(errors + ':')),
      'Empty archive should have a receipt without generating evidence');
    state.checks.push('Selecting numeric forecast errors by itself recorded an empty archive without inventing evidence');

    await api('memory/experts/research-notes','PUT');
    await ExpertSettings.refresh();
    await Workbench.newAnalysis();
    $('composer-tools').click();
    await wait(() => field(volatility), 'selected financial lookup');
    field(volatility).click();
    const expert = await submit('在需要时计算历史波动与下行频率', [volatility], 'research-notes');
    assert(expert.tool_receipts[0].binding === volatility && expert.tool_receipts[0].status === 'returned' &&
      expert.expert_review?.findings.some(finding => finding.evidence_ids.includes('expert-tool:1')),
    'Expert did not cite its selected local finance lookup');
    state.checks.push('Expert received and used the selected finance tool on demand');
    state.stage = 'passed';
  })().catch(error => Object.assign(state, {stage:'failed', error:error.stack}));
})();
