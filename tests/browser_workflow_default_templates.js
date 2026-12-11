/* Run with gstack /browse on the disposable stock fixture. */
(() => {
  if (location.origin !== 'http://127.0.0.1:20196') throw Error('Use the disposable template fixture');
  const wait = async (check, message) => {
    for (let i = 0; i < 200; i++) {
      const value = check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw Error(message + ' · ' + $('desktop-workflow-message')?.textContent);
  };
  const assert = (value, message) => { if (!value) throw Error(message); };
  const button = (host, label) => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label && !item.disabled);
  const card = name => [...document.querySelectorAll('.wfcat-card')].find(item =>
    item.checkVisibility() && item.querySelector('h3')?.textContent === name);
  const picker = () => document.querySelector('dialog[aria-label="默认流程模板"][open]');
  const openPicker = () => document.querySelector('.wfcat-create [data-choose-template]').click();
  const options = () => [...(picker()?.querySelectorAll('[data-template]') || [])];
  const search = () => picker().querySelector('input[type=search]');
  const filter = value => {
    search().value = value;
    search().dispatchEvent(new Event('input', {bubbles:true}));
  };
  const inputValue = (control, value) => {
    control.value = value;
    control.dispatchEvent(new Event('input', {bubbles:true}));
  };
  const graph = () => DesktopWorkbench.canvasSnapshot();
  async function openTemplateChat(id) {
    openPicker();
    const option = await wait(() => options().find(item => item.dataset.template === id), 'Template to run missing');
    button(option, '在对话中使用').click();
    await wait(() => !picker() && location.hash === '#workflow-chat' && !$('workflow-chat-form').hidden,
      'Template did not open the live conversation');
  }
  const names = ['个股行情速览', '公告与财报研读', '研究结论人工复核'];
  const marker = 'workflow-task-link-acceptance';
  const details = $('record-detail');
  const taskAddress = id => '#records/task/' + id;
  const showsTask = id => location.hash === taskAddress(id) && !details.hidden && details.textContent.includes(id);
  window.workflowTemplateQA = {stage:'starting'};
  (async () => {
    const previous = sessionStorage.getItem(marker);
    if (previous) {
      await wait(() => showsTask(previous), 'Reload did not restore the task from its address');
      assert(AnalysisMode.active() === 'professional', 'Reload switched the task mode');
      history.back();
      await wait(() => location.hash === '#workflow-catalog', 'Back did not restore the preceding page');
      history.forward();
      await wait(() => showsTask(previous), 'Forward did not restore the same task');
      assert(button(details, '返回任务列表'), 'Task link did not offer a way back to the list');
      button(details, '返回任务列表').click();
      await wait(() => location.hash === '#records' && details.hidden, 'Returning to the list retained the task address');

      document.querySelector('#rail-modes [data-desktop-mode=hall]').click();
      await wait(() => AnalysisMode.active() === 'standard', 'Ordinary mode did not open for access check');
      location.hash = taskAddress(previous);
      await wait(() => details.textContent.includes('当前身份或模式无法打开此任务'), 'Cross-mode address did not show an access error');
      assert(AnalysisMode.active() === 'standard' && !details.textContent.includes(previous),
        'A task link switched modes or revealed task details');

      const original = AnalysisMode.capture();
      const other = await api('memory/access', 'POST', {});
      await useMemoryKey(other.key, {owner:other.owner});
      document.querySelector('#rail-modes [data-desktop-mode=focus]').click();
      await wait(() => AnalysisMode.active() === 'professional' && location.hash === '#records', 'Second professional identity was not ready');
      location.hash = taskAddress(previous);
      await wait(() => details.textContent.includes('当前身份或模式无法打开此任务'), 'Cross-identity address did not show an access error');
      assert(!details.textContent.includes(previous), 'Task details were visible to a different identity');
      await useMemoryKey(original.key);
      const restored = {...AnalysisMode.capture(), mode:'professional'};
      await api('tasks/' + previous, 'DELETE', undefined, undefined, restored);
      document.querySelector('#rail-modes [data-desktop-mode=focus]').click();
      await wait(() => AnalysisMode.active() === 'professional' && location.hash === '#records', 'Original identity was not restored');
      location.hash = taskAddress(previous);
      await wait(() => details.textContent.includes('当前身份或模式无法打开此任务'), 'Deleted task did not show an unavailable-link state');
      assert(!details.textContent.includes(previous), 'Deleted task details were still shown');
      sessionStorage.removeItem(marker);
      window.workflowTemplateQA = {stage:'passed', address:taskAddress(previous), reloaded:true, scopeChecked:true, deletionChecked:true};
      return;
    }
    await wait(() => names.every(name => card(name) && button(card(name), '在对话中使用')), 'Templates missing or unready');
    const originalFetch = window.fetch;
    try {
      window.fetch = (url, init) => String(url).startsWith('/api/workflows/definitions?')
        ? Promise.reject(Error('目录读取模拟故障')) : originalFetch(url, init);
      openPicker();
      await wait(() => picker()?.textContent.includes('目录读取模拟故障') && button(picker(), '重新读取'),
        'Template loading error did not offer retry');
    } finally { window.fetch = originalFetch; }
    button(picker(), '重新读取').click();
    await wait(() => options().length >= 6 && document.activeElement === search(), 'Retry did not load and focus templates');
    window.workflowTemplateQA = {stage:'template-picker'};
    await wait(() => window.workflowTemplateContinue === 'template-picker', 'Template picker screenshot timed out');
    filter('不存在的模板关键字');
    assert(!options().length && picker().textContent.includes('没有匹配的模板'), 'No-match state missing');
    filter('待复核结论');
    assert(options().length === 1 && options()[0].dataset.template === 'stock-research-approval' &&
      options()[0].textContent.includes('必填参数'), 'Required input was not searchable');
    filter('日线 截止日');
    assert(options().length === 1 && options()[0].dataset.template === 'stock-market-snapshot' &&
      options()[0].textContent.includes('可运行'), 'Multi-term description search or readiness status missing');
    filter('');
    assert(options().length >= 6, 'Clearing the search did not restore all templates');
    button(picker(), '关闭').click();
    await wait(() => document.activeElement?.matches('[data-choose-template]'), 'Close did not restore focus');

    const marketId = 'stock-market-snapshot', runs = '/api/workflows/definitions/' + marketId + '/runs';
    const configuration = await api('settings');
    const model = (await api('models')).find(item => item.id === configuration.default_model_id);
    assert(model?.enabled, 'Fixture default model missing');
    await api('models/' + model.id, 'PUT', {...model, enabled:false});
    try {
      openPicker();
      const filing = await wait(() => options().find(item => item.dataset.template === 'stock-filing-review'),
        'Unavailable model template disappeared from the picker');
      assert(!button(filing, '在对话中使用') && button(filing, '打开画布') && filing.textContent.includes('模型'),
        'The unavailable model did not block starting the filing template');
      assert(button(options().find(item => item.dataset.template === marketId), '在对话中使用'),
        'The deterministic market template was blocked by the disabled model');
      button(picker(), '关闭').click();
    } finally { await api('models/' + model.id, 'PUT', model); }

    const ticker = () => $('workflow-chat-input-symbol');
    const requests = [];
    let taskId;
    try {
      window.fetch = (url, init) => {
        if (url === runs && init?.method === 'POST') requests.push(JSON.parse(init.body));
        return originalFetch(url, init);
      };
      await openTemplateChat(marketId);
      await wait(() => $('workflow-chat-inputs').open && document.activeElement === ticker(),
        'Opening the template did not focus the required ticker');
      window.workflowTemplateQA = {stage:'template-run-input'};
      await wait(() => window.workflowTemplateContinue === 'template-run-input', 'Template input screenshot timed out');
      await wait(() => !$('workflow-chat-send').disabled, 'Conversation did not become ready');
      $('workflow-chat-send').click();
      assert(ticker().getAttribute('aria-invalid') === 'true' && !requests.length,
        'A missing ticker was neither identified nor blocked');
      inputValue(ticker(), '600519.SH');
      $('workflow-canvas-nav').click();
      await wait(() => card(names[2]), 'Research approval template missing from the directory');
      await openTemplateChat('stock-research-approval');
      const conclusion = $('workflow-chat-input-conclusion');
      assert(conclusion && !conclusion.value && !ticker(), 'The market draft leaked into another template');
      $('workflow-canvas-nav').click();
      await wait(() => card(names[0]), 'Market template missing after switching conversations');
      await openTemplateChat(marketId);
      assert(ticker().value === '600519.SH' && !requests.length, 'Switching templates lost the draft or started a run');
      await wait(() => !$('workflow-chat-send').disabled, 'Restored conversation did not become ready');
      $('workflow-chat-send').click();
      const messages = $('workflow-chat-messages');
      const completed = await wait(() => [...messages.querySelectorAll('[data-run]')].find(run =>
        run.querySelector('.wfchat-run-head strong')?.textContent === '已完成' && run.textContent.includes('1490.0')),
        'Template conversation did not complete with market evidence');
      assert(requests.length === 1 && requests[0].parameters.symbol === '600519.SH',
        'The recorded request did not match the selected ticker');
      const receipt = await api('workflows/definitions/' + marketId + '/runs/' + completed.dataset.run);
      assert(receipt.version === requests[0].revision && receipt.input.parameters.symbol === '600519.SH' &&
        completed.textContent.includes('样例市场'), 'The saved run did not identify the input, source and template version');
      taskId = completed.dataset.run;
      button(completed, '查看任务详情').click();
      await wait(() => showsTask(taskId),
        'Conversation did not open the exact task detail');
      window.workflowTemplateQA = {stage:'task-detail'};
      await wait(() => window.workflowTemplateContinue === 'task-detail', 'Task detail screenshot timed out');
      button(details, '打开画布快照').click();
      const taskLink = await wait(() => location.hash === '#workflow-canvas' &&
        button($('desktop-node-runtime'), '查看任务详情'), 'Task detail did not open the canvas snapshot');
      taskLink.click();
      await wait(() => showsTask(taskId),
        'Canvas snapshot did not return to the exact task');
      assert(AnalysisMode.active() === 'professional', 'Task shortcuts changed the analysis mode');
    } finally { window.fetch = originalFetch; }
    $('workflow-canvas-nav').click();
    await wait(() => card(names[0]), 'Template directory did not reopen after running in chat');
    $('wfcat-new').click();
    await wait(() => $('workflow-canvas-empty').checkVisibility(), 'Blank workflow stopped opening');
    $('workflow-canvas-nav').click();
    await wait(() => card(names[0]), 'Template directory did not reopen');
    for (const [index, node] of [[1, 'document'], [2, 'review'], [0, 'market']]) {
      openPicker();
      const option = await wait(() => options().find(item => item.querySelector('strong').textContent === names[index]),
        'Picker option missing: ' + names[index]);
      button(option, '打开画布').click();
      await wait(() => graph().definition?.name === names[index] &&
        document.querySelector('[data-workflow-node="' + node + '"]')?.checkVisibility(), 'Template did not open on the canvas');
      if (index !== 0) {
        $('workflow-canvas-nav').click();
        await wait(() => card(names[0]), 'Could not return to the directory');
      }
    }
    const original = graph().definition;
    button($('desktop-focus'), '运行流程').click();
    const form = await wait(() => document.querySelector('[data-workflow-run-form][open] form'), 'Template input missing');
    form.elements.symbol.value = '600519.SH';
    form.requestSubmit();
    await wait(() => $('desktop-node-runtime').textContent.includes('1490.0') &&
      $('desktop-node-runtime').textContent.includes('样例市场'), 'Market tool result was not displayed');
    $('workflow-canvas-nav').click();
    await wait(() => card(names[0]), 'Could not return to the directory after running');
    openPicker();
    const toCopy = await wait(() => options().find(item => item.dataset.template === original.id), 'Template to copy missing');
    button(toCopy, '另存为流程').click();
    const copy = await wait(() => document.querySelector('dialog[aria-label="保存流程"][open] form'), 'Save copy dialog missing');
    assert(copy.elements.name.value === original.name + ' 副本', 'Template was not copied independently');
    let submissions = 0;
    try {
      window.fetch = (url, init) => {
        if (url === '/api/workflows/definitions' && init?.method === 'POST') {
          submissions++;
          if (submissions === 1) return Promise.reject(Error('保存模拟失败'));
        }
        return originalFetch(url, init);
      };
      copy.requestSubmit();
      copy.requestSubmit();
      await wait(() => copy.querySelector('[role=alert]').textContent.includes('保存模拟失败') &&
        !copy.querySelector('[type=submit]').disabled, 'Copy failure did not leave a retryable form');
      assert(submissions === 1 && copy.elements.name.value === original.name + ' 副本', 'Duplicate save or failed copy lost its name');
      copy.requestSubmit();
      await wait(() => card(original.name + ' 副本'), 'Saved copy not found in the directory');
    } finally { window.fetch = originalFetch; }
    const saved = await wait(() => card(original.name + ' 副本'), 'Saved copy not found in the directory');
    assert(card(original.name) !== saved && card(original.name).textContent.includes(original.revision.slice(0, 8)),
      'Saving a copy changed the built-in template');
    location.hash = taskAddress(taskId);
    await wait(() => showsTask(taskId), 'Direct task address did not find the saved task');
    sessionStorage.setItem(marker,taskId);
    window.workflowTemplateQA = {stage:'reload'};
  })().catch(error => { window.workflowTemplateQA = {stage:'failed', error:error.message, stack:error.stack}; });
  return 'Default workflow template acceptance started';
})()
