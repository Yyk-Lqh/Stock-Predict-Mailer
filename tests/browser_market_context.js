/* gstack /browse through run_workflow_browser.py --case market-context. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19570') throw Error('Use the disposable market context fixture');
  const state = window.marketContextQA = {stage:'running', checks:[], tasks:[]};
  const market = 'stock:market_context', returns = 'stock:price_performance', averages = 'stock:price_averages';
  const daily = 'stock:daily_bars';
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
  const choose = async () => {
    if ($('composer-popover').hidden) $('composer-tools').click();
    await wait(() => field(market), 'local market choice');
  };
  function symbol(value) {
    $('p-subject').value = value;
    $('p-subject').dispatchEvent(new Event('input', {bubbles:true}));
  }
  function prepare(supplied, subject = '600519.SH') {
    $('load-mock').click();
    symbol(subject);
    const payload = JSON.parse($('task-data').value);
    assert(payload.prediction.subject === subject, 'Analysis input still has the old stock');
    delete payload.context;
    if (!supplied) delete payload.chart_data;
    $('task-data').value = JSON.stringify(payload);
    $('task-data').dispatchEvent(new Event('input', {bubbles:true}));
  }
  async function submit(question, expected = null) {
    ComposerControls.close();
    $('conversation-message').value = question;
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    let payload, accepted;
    const original = window.fetch;
    const scope = AnalysisMode.capture();
    window.fetch = async (path, options) => {
      const response = await original(path, options);
      if (path === '/api/tasks' && options.method === 'POST') {
        payload = JSON.parse(options.body);
        accepted = await response.clone().json();
      }
      return response;
    };
    try {
      $('task-form').requestSubmit();
      const receipt = await wait(() => accepted, 'ordinary task submit');
      const authorized = expected ? (payload.expert_id === 'technical' && payload.tools.join() === expected.join() &&
        !!payload.expert_market === expected.includes(daily)) : payload.market_subject === '600519.SH' && payload.tools.includes(market);
      assert(receipt.id && authorized,
        'Market authorization was not tied to the submitted ticker: ' + JSON.stringify(receipt));
      const task = await wait(async () => {
        const value = await api('tasks/' + receipt.id,'GET',undefined,undefined,scope);
        return ['completed','failed','canceled'].includes(value.status.state) && value;
      }, 'ordinary task completion');
      assert(task.status.state === 'completed', JSON.stringify(task.metadata));
      const analysis = task.artifacts[0].parts[0].data.analysis;
      state.tasks.push({id:task.id, request:{tool_selection:payload.tool_selection, tools:payload.tools,
        expert_id:payload.expert_id, expert_market:payload.expert_market,
        market_subject:payload.market_subject, subject:analysis.prediction.subject, generated_at:analysis.prediction.generated_at},
        receipts:analysis.tool_receipts, expert_tools:analysis.expert_tools, activity:task.metadata.tool_activity});
      await wait(() => !pendingSubmissions.has('standard'), 'finished send');
      return {analysis, task};
    } finally {
      window.fetch = original;
    }
  }
  async function shot(stage) {
    state.stage = stage;
    await wait(() => window.marketContextContinue === stage, 'screenshot ' + stage);
  }
  async function expertRound(question, {supplied=false, withMarket=true, subject='600519.SH'} = {}) {
    await Workbench.newAnalysis();
    assert(ComposerControls.selectExpert('technical'), 'Technical expert not installed');
    prepare(supplied, subject);
    await choose();
    await wait(() => field(averages) && !field(averages).disabled, 'select moving averages');
    field(averages).click();
    if (withMarket) {
      await wait(() => field(daily) && !field(daily).disabled, 'authorize daily bars');
      field(daily).click();
    }
    return (await submit(question, withMarket ? [averages,daily] : [averages])).analysis;
  }
  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'console initialization');
    const saved = sessionStorage.getItem('market-context-check');
    if (saved) {
      Object.assign(state, JSON.parse(saved));
      await wait(() => AnalysisInput.currentPrediction()?.subject === '600519.SH' && ComposerControls.toolSnapshot().includes(market),
        'draft after refresh');
      await choose();
      await wait(() => !field(market)?.checked && $('composer-popover').textContent.includes('需要重新授权'), 'renewed consent after refresh');
      sessionStorage.removeItem('market-context-check');
      state.checks.push('Reload preserved the chosen tool and required a new ticker authorization');
      state.stage = 'passed';
      return;
    }
    ConsoleNavigation.navigate('tools');
    document.querySelector('[data-tools-tab="finance"]').click();
    for (const id of [market,returns,averages,daily]) {
      const install = await wait(() => card(id)?.querySelector('[data-tool-install]'), 'catalog item ' + id);
      install.click();
      await wait(() => card(id)?.querySelector('[data-tool-install]').textContent === '卸载', 'installed ' + id);
    }
    ConsoleNavigation.navigate('analysis',{analysisMode:'standard'});
    await Workbench.newAnalysis();
    prepare(false);
    await choose();
    field(returns).click();
    field(averages).click();
    field(market).click();
    assert(field(market).checked, 'Opt-in was not reflected');
    ComposerControls.close();
    symbol('000001.SZ');
    symbol('600519.SH');
    await choose();
    await wait(() => !field(market)?.checked && $('composer-popover').textContent.includes('需要重新授权'),
      'renewed consent after changing the ticker');
    field(market).click();
    await wait(() => $('notice').hidden, 'sample notification dismissal');
    await shot('market-consent');
    const obtained = await submit('补齐行情并计算本轮区间指标');
    const observed = obtained.analysis.charts.find(chart => chart.series.observed)?.series.observed;
    assert(observed?.source === '本地合成收盘行情' && observed.points.length === 11
      && observed.points.every(point => Date.parse(point.at) <= Date.parse(obtained.analysis.prediction.generated_at) && point.value !== 9999),
    'Report chart mixed sources or included a future price');
    assert(obtained.analysis.tool_receipts.every(item => item.status === 'returned') &&
      obtained.task.metadata.tool_activity.every(item => item.attempts === 1), 'Market and derived tools did not complete together');
    assert(obtained.analysis.facts.some(fact => fact.id === returns + ':return') &&
      obtained.analysis.facts.some(fact => fact.id === averages + ':mean5'), 'The indicators did not consume the backfill');
    $('report-open').click();
    AnalysisInput.open('report');
    const report = await wait(() => [...$('report').querySelectorAll('summary')].find(node =>
      node.textContent.includes('本轮选择的工具')), 'report receipts');
    report.parentElement.open = true;
    assert(report.parentElement.textContent.includes('沪深收盘行情'), 'The market receipt was missing from the report panel');
    report.scrollIntoView({block:'center', behavior:'instant'});
    await shot('market-report');
    state.checks.push('One market dispatch backfilled the report and both selected indicators, excluding post-cutoff data');

    await Workbench.newAnalysis();
    prepare(true);
    await choose();
    assert(!field(market).checked, 'New session inherited the consent');
    field(market).click();
    field(averages).click();
    const supplied = await submit('使用本轮已提供的价格');
    const skip = supplied.task.metadata.tool_activity.find(item => item.binding === market);
    assert(skip.status === 'not_called' && skip.attempts === 0 && skip.code === 'MARKET_OBSERVED_AVAILABLE',
      'Usable observations should avoid a duplicate market request');
    assert(supplied.analysis.charts.find(chart => chart.series.observed)?.series.observed.source === 'Mock 历史数据',
      'The original observations should continue to feed indicators');
    state.checks.push('Existing observations kept their source and skipped the market provider');

    await api('memory/experts/technical','PUT');
    await ExpertSettings.refresh();
    const chained = await expertRound('同时补查收盘日线并计算均线');
    const [bars, metrics] = chained.expert_tools;
    assert(bars.binding === daily && metrics.binding === averages && metrics.input_evidence_id === bars.id && metrics.synthetic &&
      metrics.source === bars.source && metrics.data.facts.some(item => item.id === averages + ':mean5' && item.value === 128),
      'The indicator did not use the earlier daily bars response');
    $('report-open').click();
    AnalysisInput.open('report');
    const trail = await wait(() => [...$('report').querySelectorAll('summary')].find(node =>
      node.textContent.includes('本轮选择的工具') && node.parentElement.textContent.includes('使用本轮日线')), 'expert indicator report');
    trail.parentElement.open = true;
    trail.scrollIntoView({block:'center', behavior:'instant'});
    await shot('expert-market-report');
    const details = [...$('report').querySelectorAll('details')].find(node => node.querySelector('summary')?.textContent === '本轮只读工具回执');
    details.open = true;
    const origin = details.querySelector('[data-expert-evidence="expert-tool:1"]');
    assert(origin, 'No link from the indicator receipt to its source');
    origin.click();
    const back = [...details.querySelectorAll('button')].find(button => button.textContent === '返回指标回执');
    assert(back?.parentElement.textContent.includes('沪深日线'), 'Source link did not open the daily bars receipt');
    back.click();
    state.checks.push('The batch requested the indicator first but executed daily bars first and reported the provenance');

    const separate = await expertRound('先查日线再算均线');
    assert(separate.expert_tools[1].input_evidence_id === separate.expert_tools[0].id, 'Separate model responses lost the market evidence');
    const preferred = await expertRound('同时补查并对照已有的价格序列', {supplied:true});
    assert(preferred.expert_tools[1].source === 'Mock 历史数据' && !preferred.expert_tools[1].input_evidence_id,
      'A sufficient original series should keep its source and avoid mixing prices');
    const unavailable = await expertRound('同时补查缺失的行情并计算均线', {subject:'000001.SZ'});
    assert(unavailable.expert_tools.map(item => item.status).join() === 'failed,empty' && !unavailable.expert_tools[1].input_evidence_id,
      'A failed market lookup cannot become indicator evidence');
    const unselected = await expertRound('只计算均线', {withMarket:false});
    assert(unselected.expert_tools.length === 1 && unselected.expert_tools[0].status === 'empty', 'Unselected market tool should stay uncalled');
    state.checks.push('Sequential calls reused the series, existing observations took priority, and failed or unselected market never supplied input');

    await Workbench.newAnalysis();
    prepare(false);
    await choose();
    field(market).click();
    sessionStorage.setItem('market-context-check', JSON.stringify(state));
    state.stage = 'reload';
  })().catch(error => Object.assign(state, {stage:'failed',error:error.stack}));
})();
