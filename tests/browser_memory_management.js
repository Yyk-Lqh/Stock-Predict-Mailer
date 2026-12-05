/* Run with gstack browse eval on the disposable browser_console_fixture.py at port 18766 or 18767. */
(() => {
  if (location.hostname !== '127.0.0.1' || !['18766', '18767'].includes(location.port)) throw Error('Use the disposable console fixture');
  const check = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(test, message) {
    for (let attempt = 0; attempt < 200; ++attempt) {
      if (await test()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error(message);
  }
  const includes = (id, value) => $(id).textContent.includes(value);
  const button = (label, host = $('memory-entries')) => [...host.querySelectorAll('button')]
    .find(node => node.textContent === label);
  const mode = name => document.querySelector(`#rail-modes [data-desktop-mode="${name}"]`).click();
  const entry = i => ({kind: 'user_statement', content: `铜价观察 ${i} ${'长中文内容和标的观察。'.repeat(20)}`, tags: ['合成']});
  const realFetch = window.fetch;
  const chooseSettings = () => {
    $('account-toggle').click();
    $('account-settings').click();
    $('settings-nav').querySelector('[data-panel=memory]').click();
  };
  const stages = [];
  window.memoryManagementQA = {stage: 'starting', stages};
  (async () => {
    await wait(() => AnalysisMode.capture().owner && document.body.dataset.view, 'Console failed to open');
    mode('hall');
    chooseSettings();
    check(location.hash === '#settings/memory', 'Avatar → Settings → Memory navigation');
    const first = await api('memory/access', 'POST', {});
    const second = await api('memory/access', 'POST', {});
    const model = await api('models', 'POST', {name: 'Memory QA Mock', provider: 'mock'});
    await useMemoryKey(first.key, {owner: first.owner});
    mode('hall');
    async function run(modeName, message, remember) {
      const scope = {...AnalysisMode.capture(), mode: modeName};
      const {id: conversation_id} = await api('conversations', 'POST', {}, undefined, scope);
      const {id} = await api('tasks', 'POST', {
        conversation_id, prediction: sample().prediction, model_id: model.id, message, remember,
        ...(modeName === 'professional' ? {workflow: {mode: 'system', key: crypto.randomUUID().replaceAll('-', '')}} : {})
      }, undefined, scope);
      let task;
      await wait(async () => {
        task = await api('tasks/' + id, 'GET', undefined, undefined, scope);
        return ['completed', 'canceled', 'failed'].includes(task.status.state);
      }, 'Mock analysis never finished');
      check(task.status.state === 'completed', JSON.stringify(task.status));
      return task.artifacts[0].parts[0].data.analysis;
    }
    await run('standard', '请记住我偏好简版报告');
    await run('standard', '这是普通模式的原始输入', Array.from({length: 10}, (_, i) => entry(i)));
    await run('standard', '普通模式第二批', Array.from({length: 10}, (_, i) => entry(i + 10)));
    await run('professional', '专用来源', [{kind: 'user_statement', tags: ['专业'], content: '专业模式专用条目'}]);
    await useMemoryKey(second.key, {owner: second.owner});
    await run('standard', '独立身份', [{kind: 'user_statement', tags: ['独立'], content: '另一个身份的专用条目'}]);
    await useMemoryKey(first.key, {owner: first.owner});
    mode('hall');
    check((await run('standard', '生成报告')).report_format === 'brief', 'Brief preference was not recalled');
    await wait(() => includes('memory-list-status', '20 条'), 'List did not page 21 real entries');
    $('memory-next').click();
    await wait(() => includes('memory-list-status', '第 2 页'), 'Next page did not load');
    const source = button('查看来源');
    source.click();
    await wait(() => includes('memory-dialog-body', '请记住我偏好简版报告'), 'Original source did not load');
    $('memory-dialog-close').click();
    await wait(() => document.activeElement === source, 'Source close did not restore keyboard focus');
    const remove = button('删除');
    remove.click();
    check(document.activeElement === $('memory-dialog-close'), 'Confirm did not focus cancellation');
    $('memory-dialog-close').click();
    await wait(() => document.activeElement === remove, 'Cancel did not restore keyboard focus');
    check(includes('memory-entries', '偏好简版报告'), 'Cancel removed the item');
    button('更正').click();
    $('memory-dialog-body').querySelector('textarea').value = '历史上曾偏好简版，当前采用标准版';
    $('memory-dialog-body').querySelector('select').value = 'standard';
    $('memory-dialog-form').requestSubmit();
    await wait(() => includes('memory-list-feedback', '更正已保存') && includes('memory-entries', '当前采用标准版'), 'Correction did not round trip');
    ConsoleNavigation.navigate('analysis');
    check((await run('standard', '生成报告')).report_format === 'standard', 'Correction did not affect a new analysis');
    chooseSettings();
    await wait(() => !$('memory-policy-fields').disabled, 'Strategy did not reload on return to settings');
    stages.push('source-cancel-correction-and-recall');

    const policy = $('memory-policy');
    let saves = 0;
    let releaseSave;
    window.fetch = (url, options) => {
      if (url !== '/api/memory/settings' || options?.method !== 'PUT') return realFetch(url, options);
      saves++;
      return new Promise(resolve => { releaseSave = () => resolve(Response.json({error: {message: '合成保存失败'}}, {status: 500})); });
    };
    $('memory-recent').value = 7;
    policy.requestSubmit();
    check(saves === 0 && $('memory-recent').validity.rangeOverflow, 'Invalid retention was submitted');
    $('memory-recent').value = 4;
    $('memory-enabled').checked = false;
    $('memory-enabled').dispatchEvent(new Event('input', {bubbles: true}));
    policy.requestSubmit();
    policy.requestSubmit();
    check(saves === 1, 'Duplicate policy saves were sent');
    releaseSave();
    await wait(() => includes('memory-policy-feedback', '合成保存失败'), 'Policy error missing');
    check($('memory-recent').value === '4' && !$('memory-enabled').checked, 'Save failure discarded draft');
    window.fetch = realFetch;
    policy.requestSubmit();
    await wait(() => includes('memory-policy-state', '已关闭'), 'Policy did not save');
    stages.push('policy-failure-retry');

    const search = query => { $('memory-query').value = query; $('memory-filters').requestSubmit(); };
    search('铜价');
    await wait(() => includes('memory-list-status', '20 条'), 'Chinese search did not find all entries');
    let releaseSearch;
    window.fetch = (url, options) => String(url).includes('/api/memory?') && String(url).includes('q=stale')
      ? new Promise(resolve => { releaseSearch = () => resolve(Response.json({items: [entry(-1)], next_before: null})); })
      : realFetch(url, options);
    search('stale');
    search('无匹配');
    await wait(() => includes('memory-list-status', '没有匹配'), 'No results state missing');
    releaseSearch();
    window.fetch = realFetch;
    await new Promise(resolve => setTimeout(resolve, 100));
    check($('memory-entries').childElementCount === 0, 'Late search repainted the list');
    window.fetch = (url, options) => String(url).includes('/api/memory?')
      ? Promise.resolve(Response.json({error: {message: '合成列表故障'}}, {status: 500})) : realFetch(url, options);
    search('');
    await wait(() => includes('memory-list-status', '合成列表故障'), 'List failure missing');
    check(!$('memory-policy-fields').disabled, 'List failure disabled the strategy');
    window.fetch = realFetch;
    $('memory-refresh').click();
    await wait(() => includes('memory-entries', '当前采用标准版'), 'List retry did not recover');
    stages.push('search-pagination-empty-error-retry');

    const delayed = [];
    window.fetch = (url, options) => String(url).startsWith('/api/memory?')
      ? new Promise(resolve => delayed.push(() => realFetch(url, {...options, signal: undefined}).then(resolve)))
      : realFetch(url, options);
    mode('focus');
    check($('memory-entries').childElementCount === 0, 'Standard entries remained during professional switch');
    mode('hall');
    await useMemoryKey(second.key, {owner: second.owner});
    check($('memory-entries').childElementCount === 0, 'Previous owner entries remained during identity switch');
    mode('hall');
    delayed.at(-1)();
    await wait(() => includes('memory-entries', '另一个身份的专用条目'), 'Second owner did not load');
    delayed.slice(0, -1).reverse().forEach(release => release());
    await new Promise(resolve => setTimeout(resolve, 150));
    check($('memory-entries').childElementCount === 1 && includes('memory-entries', '另一个身份的专用条目'), 'Old scope repainted current owner');
    window.fetch = realFetch;
    await useMemoryKey(first.key, {owner: first.owner});
    mode('focus');
    await wait(() => includes('memory-entries', '专业模式专用条目'), 'Professional entry did not load');
    check($('memory-entries').childElementCount === 1 && includes('memory-policy-state', '已关闭'), 'Professional scope or shared policy was wrong');
    mode('hall');
    await wait(() => includes('memory-entries', '当前采用标准版'), 'Standard entries did not reload');
    const corrected = [...$('memory-entries').children].find(node => node.textContent.includes('当前采用标准版'));
    button('删除', corrected).click();
    $('memory-dialog-form').requestSubmit();
    await wait(() => includes('memory-list-feedback', '记忆已删除') && !includes('memory-entries', '当前采用标准版'), 'Deletion did not round trip');
    stages.push('identity-mode-late-response-and-delete');

    window.memoryManagementQA = {stage: 'passed', stages};
  })().catch(error => {
    window.fetch = realFetch;
    window.memoryManagementQA = {stage: 'failed', stages, error: error.message};
  });
})();
