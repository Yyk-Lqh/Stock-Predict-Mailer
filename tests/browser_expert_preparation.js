/* gstack /browse with browser_console_fixture.py --port 18783 --expert-fixture. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18783') throw Error('Use the disposable expert fixture');
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const wait = async condition => {
    for (let count = 0; count < 160; count++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Workbench did not initialize');
  };
  const menu = $('composer-popover');
  const badge = $('composer-expert');
  const open = () => { if (menu.hidden) badge.click(); };
  const prepare = () => { open(); const section=menu.querySelector('.expert-preparation'); section.open=true; return section; };
  const state = () => prepare().querySelector('[data-expert-runtime]').textContent;
  const market = () => prepare().querySelector('[data-expert-market]');
  const select = id => { ComposerControls.close(); assert(ComposerControls.selectExpert(id), `Cannot select ${id}`); };
  const payload = () => { const request={}; ComposerControls.applyExpert(request); return request; };
  const setTicker = value => {
    $('p-subject').value = value;
    $('p-subject').dispatchEvent(new Event('input', {bubbles:true}));
  };
  const checks = [];
  const originalFetch = window.fetch;
  window.expertPreparationQA = {stage:'starting',checks};
  (async () => {
    await wait(() => memoryKey && !$('task-form').inert);
    const user = await api('memory/access', 'POST', {});
    await useMemoryKey(user.key);
    ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
    for (const id of ['technical','market-close','research-notes']) await api(`memory/experts/${id}`, 'PUT');
    await ExpertSettings.refresh();
    const capable = AnalysisMode.model();
    await Workbench.newAnalysis();
    select('technical');
    let preparation = prepare();
    assert(preparation.textContent.includes('复权口径') && preparation.textContent.includes('预期产物'), 'Missing expert inputs or output');
    assert(state().includes('1 项只读上下文工具') && market().disabled, 'Incorrect tool status without a ticker');
    const {sample_question: sample} = (await api('memory/experts')).catalog.find(expert => expert.id === 'technical');
    const question = $('conversation-message');
    const fill = preparation.querySelector('[data-expert-example-fill]');
    assert(sample && preparation.textContent.includes(sample) && !fill.disabled, 'Selected specialist has no editable example');
    question.value = '保留我已经写的问题';
    question.dispatchEvent(new Event('input', {bubbles:true}));
    assert(fill.disabled, 'Example offers to overwrite the existing draft');
    fill.click();
    assert(question.value === '保留我已经写的问题', 'Example overwrote the draft');
    question.value = '';
    question.dispatchEvent(new Event('input', {bubbles:true}));
    fill.click();
    assert(question.value === sample && document.activeElement === question && menu.hidden, 'Example did not fill and focus the question');
    assert(AnalysisMode.read(draftKey())?.message === sample && !Workbench.result() && !payload().expert_market,
      'Example draft was lost, ran automatically, or granted market access');
    checks.push('editable-example-and-existing-draft-protection');
    preparation = prepare();
    [...preparation.querySelectorAll('button')].find(button => button.textContent === '配置本轮知识检索').click();
    assert(document.activeElement === $('task-knowledge-query') && $('task-knowledge-query').closest('details').open, 'Knowledge shortcut did not open the input');
    $('task-knowledge-query').value = '现金流';
    let knowledge = prepare().querySelector('[data-expert-knowledge]');
    assert(knowledge.textContent.includes('尚未允许'), 'Knowledge permission was implied');
    $('task-knowledge-consent').checked = true;
    ComposerControls.update();
    assert(knowledge.textContent.includes('已勾选'), 'Knowledge consent status not reflected');
    checks.push('expert-inputs-output-and-knowledge-consent');

    $('load-mock').click();
    setTicker('600519.SH');
    assert(!market().disabled && !market().checked && market().parentNode.textContent.includes('600519.SH'), 'Missing ticker-specific authorization');
    market().click();
    assert(payload().expert_market === true, 'Explicit authorization was not sent');
    setTicker('000001.SZ');
    assert(!market().checked && !payload().expert_market, 'Authorization moved to a different ticker');
    setTicker('600519.SH');
    assert(!market().checked && !payload().expert_market, 'Previous authorization was restored after editing');
    market().click();
    select('market-close');
    assert(!market().checked && !payload().expert_market, 'Authorization moved to a different market expert');
    market().click();
    ComposerControls.consumeExpertMarket();
    assert(!payload().expert_market, 'Authorization did not expire at submission');
    select('research-notes');
    assert(!market(), 'Non-market expert offers daily bars authorization');
    checks.push('ticker-and-expert-bound-market-consent');

    const mock = await api('models', 'POST', {name:'准备状态离线模型',provider:'mock'});
    await refresh();
    select('technical');
    AnalysisMode.write('model', mock.id); ComposerControls.update();
    assert(state().includes('Mock 模型') && market().disabled, 'Mock erroneously offers tool calls');
    const profile = (await api('models')).find(item => item.id === capable);
    AnalysisMode.write('model', capable);
    await api(`models/${capable}`, 'PUT', {...profile,workflow_capabilities:[]});
    await refresh();
    assert(state().includes('未声明工具调用能力') && market().disabled, 'Unconfirmed capability offers tool calls');
    await api(`models/${capable}`, 'PUT', profile);
    await refresh();
    AnalysisMode.write('model', capable); AnalysisMode.write('tools', []); ComposerControls.update();
    assert(state().includes('无可用只读上下文工具') && !market().disabled, 'Daily bars and context tools are not independent');
    AnalysisMode.write('tools', null);
    const mcp = (await api('mcp'))[0];
    await api(`mcp/${mcp.id}`, 'PUT', {...mcp,enabled:false});
    await refresh();
    assert(state().includes('无可用只读上下文工具'), 'Disabled MCP still appears available');
    await api(`mcp/${mcp.id}`, 'PUT', {...mcp,enabled:true});
    const olderSettings = await api('settings');
    olderSettings.agents.main.endpoint_id = 'fixture-legacy-main';
    window.fetch = (url, options) => url === '/api/settings' && options.method === 'GET'
      ? Promise.resolve(Response.json(olderSettings)) : originalFetch(url, options);
    await refresh();
    assert(state().includes('外部主 Agent') && market().disabled, 'External main Agent offers unsupported specialist calls');
    window.fetch = originalFetch;
    await refresh();
    await DesktopWorkbench.setMode('focus', {read:false});
    assert(badge.hidden && menu.hidden && !payload().expert_id, 'Professional mode inherited the expert controls');
    await DesktopWorkbench.setMode('hall', {read:false});
    assert(!badge.hidden && payload().expert_id === 'technical' && !payload().expert_market, 'Mode switch lost draft expert or restored authorization');
    checks.push('model-tool-and-mode-boundaries');
    prepare();
    window.expertPreparationQA = {stage:'passed',checks};
  })().catch(error => { window.expertPreparationQA = {stage:'failed',checks,error:error.stack}; })
    .finally(() => { window.fetch = originalFetch; });
})();
