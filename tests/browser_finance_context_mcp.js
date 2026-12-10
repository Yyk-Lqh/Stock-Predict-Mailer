/* gstack /browse through run_workflow_browser.py --case finance-context-mcp. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19580') throw Error('Use the disposable financial MCP fixture');
  const state = window.financeContextQA = {stage:'running', checks:[], tasks:[], expected_calls:[]};
  const subjects = ['quote_snapshot','filing_snapshot'];
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const button = (host, label) => [...host.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  const cards = () => [...$('tools-resource-grid').children];
  const card = id => cards().find(node => node.dataset.binding === id);
  const field = id => [...$('composer-popover').querySelectorAll('[data-analysis-tool]')].find(node => node.dataset.analysisTool === id);
  async function wait(read, label) {
    const deadline = Date.now() + 16000;
    do {
      const result = await read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 65));
    } while (Date.now() < deadline);
    throw Error('Timed out: ' + label);
  }
  async function screenshot(stage) {
    state.stage = stage;
    await wait(() => window.financeContextContinue === stage, 'screenshot ' + stage);
  }

  async function run(ids, {subject='DEMO.SZ', expert='general', question='只检查本轮标的可用的行情和财报资料'} = {}) {
    await Workbench.newAnalysis();
    assert(ComposerControls.selectExpert(expert), 'Cannot select ' + expert);
    $('load-mock').click();
    const draft = JSON.parse($('task-data').value);
    const cutoff = new Date(Date.now() - 600000).toISOString().slice(0,19) + '+00:00';
    draft.prediction = {...draft.prediction, subject, generated_at:cutoff};
    delete draft.context;
    delete draft.chart_data;
    $('task-data').value = JSON.stringify(draft);
    $('task-data').dispatchEvent(new Event('input', {bubbles:true}));
    if (expert === 'general') $('composer-tools').click();
    else {
      $('composer-expert').click();
      const preparation = $('composer-popover').querySelector('.expert-preparation');
      preparation.open = true;
      button(preparation, '选择本轮工具').click();
      assert(document.activeElement.matches('input[type=search]'), 'The tool picker must focus its search when opened from the expert');
    }
    for (const id of ids) {
      const option = await wait(() => field(id) && !field(id).disabled && field(id), 'select ' + id);
      assert(!option.checked, 'Fresh conversation inherited a tool');
      option.click();
    }
    ComposerControls.close();
    $('conversation-message').value = question;
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    let submitted, accepted;
    const original = window.fetch;
    window.fetch = async (path, options) => {
      const response = await original(path, options);
      if (path === '/api/tasks' && options.method === 'POST') {
        submitted = JSON.parse(options.body);
        accepted = await response.clone().json();
      }
      return response;
    };
    try {
      $('task-form').requestSubmit();
      const receipt = await wait(() => accepted, 'series task submission');
      assert(receipt.id && submitted.tools.join() === ids.join() && submitted.tool_selection === 'installed' &&
        Date.parse(submitted.prediction.generated_at) === Date.parse(cutoff), 'Unexpected submitted task: ' + JSON.stringify(receipt));
      const mode = AnalysisMode.capture();
      const task = await wait(async () => {
        const current = await api('tasks/' + receipt.id, 'GET', undefined, undefined, mode);
        return ['completed','failed','canceled'].includes(current.status.state) && current;
      }, 'series task result');
      assert(task.status.state === 'completed', JSON.stringify(task.metadata));
      const result = task.artifacts[0].parts[0].data.analysis;
      state.tasks.push({id:task.id, subject, cutoff, expert, chosen:submitted.tools, receipts:result.tool_receipts,
        activity:task.metadata.tool_activity, facts:result.facts, model_references:result.expert_review?.findings.map(finding => finding.evidence_ids)});
      state.expected_calls.push(...ids.map(id => ({tool:id.split(':')[1], arguments:{subject, as_of:cutoff}})));
      await wait(() => !pendingSubmissions.has('standard'), 'finished submission');
      return result;
    } finally {
      window.fetch = original;
    }
  }

  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'configuration');
    ConsoleNavigation.navigate('tools');
    document.querySelector('[data-tools-action="mcp"]').click();
    const setup = await wait(() => document.querySelector('.tools-dialog-mcp[open]'), 'add service');
    setup.querySelector('input[placeholder="例如：股票数据服务"]').value = '本地金融资料 MCP';
    setup.querySelector('input[type=url]').value = 'http://127.0.0.1:19581/mcp';
    setup.querySelector('form').requestSubmit();
    await wait(() => !setup.open, 'saved source configuration');
    const service = await wait(() => cards().find(node => node.dataset.service && node.textContent.includes('本地金融资料 MCP')), 'service card');
    button(service,'测试与发现').click();
    const discovery = await wait(() => {
      const status = $('tools-status').textContent;
      if (status.includes('MCP 测试失败')) throw Error(status);
      return document.querySelector('.tools-dialog-mcp-discovery[open]');
    }, 'tool discovery');
    const rows = [...discovery.querySelectorAll('.tools-discovery-row')];
    for (const name of subjects) {
      const row = rows.find(node => node.querySelector('code')?.textContent === name);
      assert(row?.textContent.includes('未授权') && row.textContent.includes('as_of'), 'Discovery omitted the explicit cutoff or default denial');
      button(row,'安装').click();
      await wait(() => row.textContent.includes('已安装'), 'installed ' + name);
    }
    await screenshot('finance-discovery');
    button(discovery,'编辑授权').click();
    const grants = await wait(() => document.querySelector('.tools-dialog-mcp[open]'), 'read permission form');
    for (const name of subjects) grants.querySelector(`[data-mcp-tool="${name}"]`).value = 'read';
    grants.querySelector('form').requestSubmit();
    await wait(() => !grants.open, 'saved read permission');
    const ids = subjects.map(name => service.dataset.service + ':' + name);
    const pending = await wait(() => card(ids[0])?.textContent.includes('主 Agent') && card(ids[0]), 'Agent permission pending');
    button(pending,'主 Agent 授权').click();
    const role = await wait(() => $('role-main-tools').checkVisibility() && $('role-main-tools'), 'role settings');
    role.value = ids.join(',');
    role.dispatchEvent(new Event('input', {bubbles:true}));
    $('settings-form').requestSubmit();
    await wait(() => settings.agents.main.tools.join() === ids.join(), 'saved Agent settings');
    ConsoleNavigation.navigate('tools');
    await wait(() => ids.every(id => card(id)?.textContent.includes('可用于普通分析')), 'available catalog entries');
    await screenshot('finance-installed');

    ConsoleNavigation.navigate('analysis',{analysisMode:'standard'});
    const ordinary = await run(ids);
    assert(ordinary.tool_receipts.length === 2 && ordinary.tool_receipts.every(item => item.status === 'returned' && item.synthetic),
      'Both installed MCP tools should return marked synthetic evidence');
    assert(ordinary.facts.map(item => item.value).join() === '103.25,250000,1200000,150000', 'Late or unrelated evidence was accepted');
    $('report-open').click();
    AnalysisInput.open('report');
    const receipts = await wait(() => [...$('report').querySelectorAll('summary')].find(node => node.textContent.includes('本轮选择的工具')), 'report receipts');
    receipts.parentElement.open = true;
    receipts.scrollIntoView({block:'center', behavior:'instant'});
    await screenshot('finance-mcp-report');
    state.checks.push('Both independently installed tools received the prediction cutoff and returned only earlier facts');

    await api('memory/experts/research-notes','PUT');
    await ExpertSettings.refresh();
    const expert = await run([ids[1]], {expert:'research-notes'});
    assert(expert.tool_receipts.length === 1 && expert.tool_receipts[0].binding === ids[1] && expert.tool_receipts[0].status === 'returned' &&
      expert.expert_review?.findings.some(finding => finding.evidence_ids.includes('expert-tool:1')), 'The expert did not cite its selected filing evidence');
    state.checks.push('The expert requested only the selected filing tool and cited its returned evidence');

    const paired = await run(ids, {expert:'research-notes', question:'同时补查行情和财务数据'});
    assert(paired.tool_receipts.every(item => item.status === 'returned') &&
      paired.expert_review.findings[0].evidence_ids.includes('expert-tool:2'), 'The expert did not execute and cite the two requested tools');
    $('report-open').click();
    AnalysisInput.open('report');
    const pairedReceipts = await wait(() => [...$('report').querySelectorAll('summary')].find(node => node.textContent.includes('本轮选择的工具') &&
      node.parentElement.textContent.includes('已被专家研判引用')), 'paired report citations');
    pairedReceipts.parentElement.open = true;
    pairedReceipts.scrollIntoView({block:'center', behavior:'instant'});
    await screenshot('expert-paired-report');
    state.checks.push('One model response requested both selected tools, and the report marked both cited');

    const sequential = await run(ids, {subject:'000001.SZ', expert:'research-notes', question:'逐项补查行情，再检查财务披露'});
    const expertRefs = sequential.expert_review.findings.flatMap(item => item.evidence_ids);
    assert(sequential.tool_receipts.map(item => item.status).join() === 'empty,returned' &&
      !expertRefs.includes('expert-tool:1') && expertRefs.includes('expert-tool:2'), 'Empty results should leave the next selected tool available without citing empty evidence');
    const zero = await run([], {expert:'research-notes', question:'使用已有资料'});
    assert(!zero.tool_receipts.length && !zero.expert_tools, 'An explicit empty selection must expose no expert tools');
    state.checks.push('Empty first lookup was followed by successful evidence and an explicit zero selection made no call');

    const empty = await run([ids[0]], {subject:'AAPL'});
    assert(!empty.facts.length && empty.tool_receipts[0].status === 'empty', 'An unrelated symbol should produce an empty receipt');
    state.checks.push('An unlisted symbol returned no observations and produced an empty receipt');
    state.stage = 'passed';
  })().catch(error => Object.assign(state, {stage:'failed', error:error.stack}));
})();
