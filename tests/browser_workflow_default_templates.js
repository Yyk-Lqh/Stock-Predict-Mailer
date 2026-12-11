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
      assert(conclusion && !conclusion.value && ticker()?.value === '' && !$('workflow-chat-input-benchmark'),
        'The market draft leaked into another template');
      $('workflow-canvas-nav').click();
      await wait(() => card(names[0]), 'Market template missing after switching conversations');
      await openTemplateChat(marketId);
      assert(ticker().value === '600519.SH' && !requests.length, 'Switching templates lost the draft or started a run');
      inputValue($('workflow-chat-input-window'), '5');
      inputValue($('workflow-chat-input-benchmark'), '000001.SZ');
      await wait(() => !$('workflow-chat-send').disabled, 'Restored conversation did not become ready');
      $('workflow-chat-send').click();
      const messages = $('workflow-chat-messages');
      const completed = await wait(() => [...messages.querySelectorAll('[data-run]')].find(run =>
        run.querySelector('.wfchat-run-head strong')?.textContent === '已完成' && run.textContent.includes('1490.0')),
        'Template conversation did not complete with market evidence');
      assert(requests.length === 1 && requests[0].parameters.symbol === '600519.SH' &&
        requests[0].parameters.window === '5' && requests[0].parameters.benchmark === '000001.SZ',
        'The recorded request did not match the selected ticker, window and benchmark');
      const receipt = await api('workflows/definitions/' + marketId + '/runs/' + completed.dataset.run);
      assert(receipt.version === requests[0].revision && receipt.input.parameters.symbol === '600519.SH' &&
        completed.textContent.includes('个股区间表现强于对照') && completed.textContent.includes('000001.SZ'),
        'The saved run did not identify the input, market comparison and template version');
      window.workflowTemplateQA = {stage:'market-comparison'};
      await wait(() => window.workflowTemplateContinue === 'market-comparison', 'Market comparison screenshot timed out');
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
    await wait(() => card(names[1]), 'Filing template was not available from the directory');
    const scope = {...AnalysisMode.capture(), knowledgeScope:'local', knowledgeLibrary:'default'};
    const files = [];
    for (const [filename, data] of [['current-filing.txt', 'Current cash flow 120.'],
      ['prior-filing.txt', 'Prior cash flow 100.']]) {
      files.push(await api('knowledge/documents', 'POST', {filename, data:btoa(data), metadata:{}}, undefined, scope));
    }
    for (let i = 0; i < 60; i++) {
      const {items} = await api('knowledge/documents', 'GET', undefined, undefined, scope);
      if (files.every(file => items.some(item => item.id === file.id && item.status === 'ready'))) break;
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    await openTemplateChat('stock-filing-review');
    inputValue($('workflow-chat-knowledge'), 'local');
    for (const [index, name] of ['filing', 'comparison'].entries()) {
      const field = await wait(() => {
        const input = $('workflow-chat-input-' + name);
        return input && !input.disabled && [...input.options].some(option => option.value === files[index].id && !option.disabled) && input;
      }, 'Processed filing not selectable: ' + name);
      inputValue(field, files[index].id);
    }
    inputValue($('workflow-chat-input-focus'), '逐项核对原文');
    inputValue($('workflow-chat-message'), '比较两期经营现金流');
    await wait(() => !$('workflow-chat-send').disabled, 'Filing conversation is not ready');
    $('workflow-chat-send').click();
    const filingRun = await wait(() => [...$('workflow-chat-messages').querySelectorAll('[data-run]')].find(run =>
      ['已完成', '失败'].includes(run.querySelector('.wfchat-run-head strong')?.textContent)), 'Filing did not reach a terminal state');
    if (!filingRun.textContent.includes('样例公告对照研读') || !filingRun.textContent.includes('[B] prior-filing.txt')) {
      const task = await api('tasks/' + filingRun.dataset.run);
      const trace = await api('tasks/' + filingRun.dataset.run + '/events');
      throw Error('Filing response missing: ' + JSON.stringify({
        error:task.metadata?.error,
        failures:trace.events.filter(event => event.status === 'failed').map(({step, code, reason}) => ({step, code, reason}))
      }));
    }
    window.workflowTemplateQA = {stage:'filing-comparison'};
    await wait(() => window.workflowTemplateContinue === 'filing-comparison', 'Filing comparison screenshot timed out');

    $('workflow-canvas-nav').click();
    await wait(() => card(names[2]), 'Approval template was not available from the directory');
    await openTemplateChat('stock-research-approval');
    for (const [name, value] of Object.entries({conclusion:'样例研究草稿', symbol:'600519.SH',
      as_of:'2025-11-26', evidence:'样例三季报', risk:'对照口径待确认'})) {
      inputValue($('workflow-chat-input-' + name), value);
    }
    await wait(() => !$('workflow-chat-send').disabled, 'Approval conversation is not ready');
    $('workflow-chat-send').click();
    const review = await wait(() => $('workflow-chat-messages').querySelector('.workflow-human-action'),
      'The checklist did not open');
    assert(review.textContent.includes('样例三季报') && review.querySelectorAll('select').length === 2,
      'The checklist did not show the source and confirmation fields');
    window.workflowTemplateQA = {stage:'review-checklist'};
    await wait(() => window.workflowTemplateContinue === 'review-checklist', 'Checklist screenshot timed out');
    review.querySelector('textarea').value = '补上同比口径';
    button(review, '要求补证').click();
    await wait(() => $('workflow-chat-messages').textContent.includes('本轮待补证') &&
      $('workflow-chat-messages').textContent.includes('补上同比口径'), 'The supplement decision was not recorded');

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
