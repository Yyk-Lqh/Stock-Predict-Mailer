/* Run via gstack /browse with browser_console_fixture.py --port 18783 --expert-fixture. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18783') throw Error('Use the disposable expert fixture');
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const wait = async (check, message) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(message);
  };
  const settingsPage = () => ConsoleNavigation.navigate('settings', {panel:'experts'});
  const card = () => document.querySelector('[data-expert-card="research-notes"]');
  const start = () => card()?.querySelector('[data-expert-start]');
  const startExample = () => card()?.querySelector('[data-expert-start=example]');
  const namedButton = (root, label) => [...root.querySelectorAll('button')].find(node => node.textContent === label);
  const refButton = ref => [...$('report').querySelectorAll('[data-expert-evidence]')].find(node => node.dataset.expertEvidence === ref);
  const checks = [];
  const fetchRequest = window.fetch;
  window.expertHandoffQA = {stage:'starting', checks};
  (async () => {
    await wait(() => memoryKey && !$('task-form').inert, 'Fixture did not initialize');
    const browserOwner = await api('memory/access', 'POST', {});
    await useMemoryKey(browserOwner.key);
    ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
    const original = await Workbench.newAnalysis();
    const message = $('conversation-message');
    message.value = '旧会话的待分析问题';
    message.dispatchEvent(new Event('input', {bubbles:true}));
    settingsPage();
    await wait(() => card(), 'Expert catalog did not load');
    assert(start().hidden && startExample().hidden, 'A non-installed expert can be started');
    card().querySelector('button').click();
    await wait(() => start() && !start().hidden, 'Installed expert cannot be started');

    window.fetch = (url, options) => url === '/api/conversations' && options.method === 'POST'
      ? Promise.resolve(Response.json({error:{message:'合成会话创建失败'}},{status:503})) : fetchRequest(url, options);
    start().focus(); start().click();
    await wait(() => $('notice').textContent.includes('合成会话创建失败') && document.activeElement === start(),
      'Failed handoff did not report the error and restore focus');
    assert(document.body.dataset.view === 'settings' && !start().disabled, 'Failed handoff cannot be retried');
    window.fetch = fetchRequest;
    await DesktopWorkbench.setMode('focus', {read:false});
    settingsPage();
    let creates = 0;
    window.fetch = (url, options) => {
      if (url === '/api/conversations' && options.method === 'POST') creates++;
      return fetchRequest(url, options);
    };
    const once = start();
    once.click(); once.click();
    await wait(() => $('task-expert').value === 'research-notes' && document.body.dataset.view === 'analysis',
      'Directory did not open a new ordinary analysis');
    const created = $('conversation-id').value;
    assert(AnalysisMode.active() === 'standard' && original !== created && creates === 1, 'Wrong scope or duplicate conversation');
    assert(document.activeElement === message && !message.value, 'New composer did not start with an empty question and focus');
    assert(AnalysisMode.read(draftKey(original))?.message === '旧会话的待分析问题', 'Original draft was overwritten');
    assert(AnalysisMode.read(draftKey(created))?.expert === 'research-notes' && !Workbench.result(), 'Expert draft was not saved or inquiry started automatically');
    checks.push('install-handoff-from-professional-preserves-original-draft');
    window.fetch = fetchRequest;

    const {sample_question: sample} = (await api('memory/experts')).catalog.find(expert => expert.id === 'research-notes');
    settingsPage();
    await wait(() => startExample() && !startExample().hidden, 'Installed expert has no example action');
    card().querySelector('summary').click();
    assert(card().querySelector('details').innerText.includes(sample), 'The directory is missing the editable question');
    const submissions = [];
    window.fetch = (url, options) => {
      if (url === '/api/tasks' && options.method === 'POST') submissions.push(JSON.parse(options.body));
      return fetchRequest(url, options);
    };
    startExample().click();
    await wait(() => document.body.dataset.view === 'analysis' && message.value === sample, 'Example did not start an editable draft');
    const exampleId = $('conversation-id').value;
    const reopened = AnalysisMode.read(draftKey(exampleId));
    assert(exampleId !== created && reopened?.message === sample && reopened.expert === 'research-notes',
      'Example was not saved with its own expert and session');
    const conversation = $('conversation-id');
    const switchConversation = async id => {
      conversation.value = id;
      conversation.dispatchEvent(new Event('change', {bubbles:true}));
      await wait(() => conversation.value === id && !$('task-form').inert, 'Could not switch example sessions');
    };
    await switchConversation(original);
    assert(message.value === '旧会话的待分析问题', 'Example leaked into the original conversation');
    await switchConversation(exampleId);
    assert(message.value === sample && $('task-expert').value === 'research-notes', 'Saved example did not reopen with its expert');
    assert(!submissions.length && !$('task-knowledge-consent').checked && !$('task-notify').checked,
      'Example started a task or changed authorization');
    checks.push('example-handoff-saves-a-separate-editable-draft');

    $('load-mock').click();
    const edited = sample + ' 优先整理经营现金流下降的待核实问题。';
    message.value = edited;
    message.dispatchEvent(new Event('input', {bubbles:true}));
    $('task-knowledge-query').value = 'cash-flow declined';
    $('task-knowledge-consent').checked = true;
    $('analysis-send').click();
    await wait(() => Workbench.result()?.status.state === 'completed', 'Expert task did not complete');
    assert(submissions.length === 1 && submissions[0].message === edited && submissions[0].expert_id === 'research-notes',
      'Task did not receive the user-edited example');
    window.fetch = fetchRequest;
    const task = Workbench.result();
    const analysis = task.artifacts[0].parts[0].data.analysis;
    assert(analysis.expert.id === 'research-notes', 'Task used the wrong expert');
    const refs = analysis.expert_review?.findings[0].evidence_ids || [];
    const knowledgeId = analysis.knowledge_evidence?.results[0]?.citation_id;
    const toolId = analysis.expert_tools?.find(receipt => receipt.status === 'returned')?.id;
    assert(refs.includes(knowledgeId) && refs.includes(toolId), 'Native Mock did not return both sources');
    AnalysisInput.open('report');
    const titles = () => [...$('report').querySelectorAll('.expert-report-topic')].map(node => node.textContent).join('|');
    const expectedTopics = '研究问题|主张与原文证据|补充研判';
    assert(titles() === expectedTopics, 'Findings do not follow the saved expert topic order');
    const openReference = ref => {
      const button = refButton(ref);
      assert(button, 'Report omitted reference ' + ref);
      button.click();
      const target = document.activeElement;
      assert(target !== button && target.contains(namedButton(target, '返回专家研判')), 'Citation did not focus its source');
      return target;
    };
    const goBack = (target, ref) => {
      namedButton(target, '返回专家研判').click();
      assert(document.activeElement === refButton(ref), 'Could not restore the citation focus');
    };
    const prediction = refs.find(ref => ref.startsWith('prediction:'));
    goBack(openReference(prediction), prediction);
    const fact = refs.find(ref => analysis.facts.some(item => item.id === ref));
    goBack(openReference(fact), fact);
    const receipt = openReference(toolId);
    assert(receipt.closest('details').open && receipt.textContent.includes('合成数据'), 'Tool receipt did not open');
    goBack(receipt, toolId);
    const excerpt = openReference(knowledgeId);
    const locate = excerpt.querySelector('[data-knowledge-citation]');
    locate.click();
    await wait(() => excerpt.textContent.includes('版本 '), 'Could not read the authorized knowledge origin');
    window.fetch = (url, options) => typeof url === 'string' && url.startsWith('/api/knowledge/citations/')
      ? Promise.resolve(Response.json({error:{code:'FORBIDDEN'}},{status:403})) : fetchRequest(url, options);
    locate.click();
    await wait(() => excerpt.textContent.includes('来源已删除或当前无权访问'), 'Missing inaccessible-source feedback');
    window.fetch = fetchRequest;
    goBack(excerpt, knowledgeId);
    checks.push('prediction-fact-knowledge-and-tool-reference-focus-and-return');

    DesktopRecords.useRange('standard');
    DesktopRecords.openDetail(task);
    await wait(() => $('record-detail').checkVisibility(), 'Task detail did not open');
    namedButton($('record-detail'), '查看报告与证据').click();
    await wait(() => $('report').checkVisibility() && refButton(toolId), 'History did not reopen the interactive report');
    assert(titles() === expectedTopics, 'History did not restore the saved topics');
    goBack(openReference(toolId), toolId);
    checks.push('interactive-history-evidence');

    const older = structuredClone(analysis);
    older.expert_review.findings[0].evidence_ids.push('older:missing');
    delete older.expert_review.sections;
    for (const finding of older.expert_review.findings) delete finding.section;
    const host = document.createElement('div');
    DesktopReport.expert(host, older, task);
    assert(!host.querySelector('.expert-report-topic'), 'A legacy report should retain its flat findings');
    assert(host.textContent.includes('older:missing（无可定位记录）'), 'Older unresolved citation lacks fallback text');
    assert(!namedButton(host, 'older:missing'), 'Older unresolved citation exposes an unusable action');
    checks.push('failed-handoff-and-older-report-fallback');
    window.expertHandoffQA = {stage:'passed', checks};
  })().catch(error => { window.expertHandoffQA = {stage:'failed', checks, error:error.stack}; })
    .finally(() => { window.fetch = fetchRequest; });
})();
