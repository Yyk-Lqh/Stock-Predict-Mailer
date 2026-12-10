/* Run via gstack /browse against browser_console_fixture.py --port 18775. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18775') throw Error('Use the disposable expert fixture');
  const assert = (ok, detail) => { if (!ok) throw Error(detail); };
  const wait = async (check, detail) => {
    for (let attempt = 0; attempt < 180; attempt++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(detail);
  };
  const menu = $('composer-popover'), badge = $('composer-expert');
  const current = name => badge.textContent.trim() === name;
  const rows = () => [...menu.querySelectorAll('.composer-expert-list button')];
  const choose = name => {
    if (menu.hidden) badge.click();
    const choice = rows().find(row => row.firstChild.textContent === name);
    assert(choice, 'Missing expert ' + name);
    choice.click();
    assert(current(name), 'Composer did not show ' + name);
  };
  const ready = () => memoryKey && !$('task-form').inert && document.body.dataset.view;
  const checkpoint = async stage => {
    window.expertQA = {stage};
    await wait(() => window.expertQAContinue === stage, 'Harness did not continue ' + stage);
  };
  window.expertQA = {stage: 'starting'};
  (async () => {
    await wait(ready, 'Console did not open');
    if (sessionStorage.getItem('expert-qa-reload')) {
      await wait(() => current('财报与盈利质量专家'), 'Refresh lost the active conversation expert');
      sessionStorage.removeItem('expert-qa-reload');
      window.expertQA = {stage: 'passed'};
      return;
    }
    const ordinary = document.querySelector('#rail-modes [data-desktop-mode=hall]');
    const professional = document.querySelector('#rail-modes [data-desktop-mode=focus]');
    ordinary.click();
    ConsoleNavigation.navigate('analysis', {analysisMode: 'standard'});
    const model = await api('models', 'POST', {name: '专家界面 Mock', provider: 'mock'});
    const settings = await api('settings');
    await api('settings', 'PUT', {...settings, default_model_id: model.id});
    await refresh();
    let earningsVersion;
    const installCatalog = async () => {
      const data = await api('memory/experts');
      earningsVersion = data.catalog.find(expert => expert.id === 'earnings')?.version;
      for (const entry of data.catalog.filter(expert=>expert.id!=='general'))
        await api('memory/experts/'+entry.id, 'PUT');
      await ExpertSettings.refresh();
    };
    await installCatalog();
    await Workbench.newAnalysis();
    await wait(ready, 'New conversation did not open');
    const scope = AnalysisMode.capture();
    const first = $('conversation-id').value;
    assert(current('通用分析'), 'New conversation did not default to general');
    $('analysis-data-open').click();
    $('composer-category-expert').click();
    assert($('composer-category-expert').textContent === '专家', 'Wrong menu name');
    assert(rows().length === 22 && menu.querySelectorAll('.composer-expert-list [role=group]').length === 6,
      'Expected all grouped expert roles');
    assert(rows().every(row => row.querySelector('small')?.textContent), 'Missing use descriptions');
    assert(menu.querySelector('[aria-current=true]').firstChild.textContent === '通用分析', 'General not selected');
    assert(!/专家界面 Mock|使用全局默认模型|管理模型/.test(menu.textContent), 'Model actions appeared in the expert panel');
    await checkpoint('menu');
    choose('金融综合专家');
    choose('股票综合专家');
    choose('通用分析');
    choose('财报与盈利质量专家');
    assert(AnalysisMode.model() === model.id && !AnalysisMode.read('model'), 'Expert changed the active model');
    $('load-mock').click();
    $('conversation-message').value = '某公司利润上涨，但经营现金流下滑，怎么看？';
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    $('analysis-send').click();
    await wait(() => Workbench.result()?.status.state === 'completed', 'Expert analysis did not complete');
    const task = Workbench.result();
    const expert = task.metadata.request.expert;
    assert(earningsVersion && expert.id === 'earnings' && expert.version === earningsVersion,
      'Task snapshot did not record the catalog expert version');
    const report = task.artifacts[0].parts[0].data.analysis;
    assert(report.expert.id === 'earnings' && report.expert.version === earningsVersion && report.expert_review.findings.length,
      'Report has no expert review for the selected version');
    window.DesktopRecords.useRange('standard');
    window.DesktopRecords.openDetail(task);
    await wait(() => $('record-detail').checkVisibility(), 'Missing history view');
    assert($('record-detail').textContent.includes(`财报与盈利质量专家 · v${earningsVersion}`),
      'History did not display the expert version');
    await checkpoint('history');
    ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
    await Workbench.newAnalysis();
    await wait(() => $('conversation-id').value !== first && ready(), 'Second conversation did not open');
    assert(current('通用分析'), 'Expert leaked into a new conversation');
    const second = $('conversation-id').value;
    choose('估值专家');
    $('conversation-id').value=first;
    $('conversation-id').dispatchEvent(new Event('change', {bubbles:true}));
    await wait(() => $('conversation-id').value === first && ready(), 'Original conversation did not restore');
    assert(current('财报与盈利质量专家'), 'Original conversation lost its expert');
    assert(AnalysisMode.read(draftKey(second))?.expert === 'valuation', 'Second conversation draft mixed scopes');
    professional.click();
    await wait(() => AnalysisMode.active() === 'professional', 'Professional mode did not open');
    assert(badge.hidden && !$('composer-category-expert')?.checkVisibility(), 'Ordinary selector is visible in professional mode');
    ordinary.click();
    await wait(() => AnalysisMode.active() === 'standard' && current('财报与盈利质量专家'), 'Mode switch lost the ordinary expert');
    const other = await api('memory/access', 'POST', {});
    await useMemoryKey(other.key);
    ordinary.click();
    await wait(() => ready() && !badge.hidden && current('通用分析'), 'Ordinary expert leaked to another identity');
    await installCatalog();
    choose('风险与情景专家');
    await useMemoryKey(scope.key);
    await wait(() => ready() && current('财报与盈利质量专家'), 'Original identity draft did not return');
    sessionStorage.setItem('expert-qa-reload', 'yes');
    window.expertQA = {stage: 'reload'};
  })().catch(error => { window.expertQA = {stage: 'failed', error: error.message, stack:error.stack}; });
})();
