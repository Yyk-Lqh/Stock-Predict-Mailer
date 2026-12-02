/* Run with the disposable gstack browser console fixture on port 18773. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18773') throw Error('Use the disposable workflow console fixture');
  const wait = async (check, message) => {
    for (let attempt = 0; attempt < 220; attempt++) {
      const result = check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error(message);
  };
  const ui = suffix => $('workflow-chat-' + suffix);
  const action = (host, label) => [...(host?.querySelectorAll('button') || [])]
    .find(button => button.textContent.trim() === label && !button.disabled);
  const article = id => ui('messages').querySelector('[data-run="' + id + '"]');
  const history = id => ui('history').querySelector('[data-run="' + id + '"]');
  const flyout = () => document.querySelector('.wfcat-context-menu:popover-open');
  function openActions(host) {
    const button = host.querySelector('button[aria-haspopup="menu"]');
    if (!button?.checkVisibility()) throw Error('Visible actions button missing');
    button.focus();
    button.click();
    const menu = flyout();
    const bounds = menu?.getBoundingClientRect();
    if (!bounds || bounds.right > innerWidth || bounds.bottom > innerHeight || button.getAttribute('aria-expanded') !== 'true') {
      throw Error('Actions menu did not open within the viewport');
    }
    menu.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
    if (flyout() || document.activeElement !== button || button.getAttribute('aria-expanded') !== 'false') {
      throw Error('Escape did not close the menu and restore focus');
    }
    button.click();
    return flyout();
  }
  const status = id => article(id)?.querySelector('.wfchat-run-head strong')?.textContent;
  const stateKey = 'workflow-recovery-fixture';
  window.workflowRecoveryQA = {stage:'starting'};
  (async () => {
    await wait(() => memoryKey && ui('nav'), 'Console did not initialize');
    const saved = JSON.parse(sessionStorage.getItem(stateKey) || 'null');
    if (saved) {
      await wait(() => action(article(saved.run), '确认并继续'), 'Reload without the local index did not restore confirmation');
      if (!ui('send').disabled) throw Error('Another run was permitted while the restored run waited');
      document.querySelector('.rail-nav [data-view="records"]').click();
      const row = await wait(() => $('record-list').querySelector('[data-task-id="' + saved.run + '"]'), 'Active task record missing');
      row.click();
      (await wait(() => action($('record-detail'), '打开流程运行'), 'Task record entry missing')).click();
      (await wait(() => action(article(saved.run), '取消运行'), 'Task record opened a read-only active run')).click();
      await wait(() => status(saved.run) === '已取消', 'Cancel did not restore the terminal state');
      if (action(article(saved.run), '确认并继续') || !ui('form').hidden) throw Error('Terminal history remained interactive');
      sessionStorage.removeItem(stateKey);
      window.workflowRecoveryQA = {stage:'passed', pausePolls:saved.pausePolls};
      return;
    }
    DesktopWorkbench.setMode('focus');
    const context = {...AnalysisMode.capture(), mode:'professional'};
    const base = 'workflows/definitions';
    const flow = await api(base, 'POST', {name:'对话恢复验收', graph:{version:2, nodes:[
      {id:'start', data:{type:'input', label:'输入', config:{fields:[]}}},
      {id:'check', data:{type:'human', label:'审核', config:{prompt:'确认恢复测试', fields:[], wait_seconds:300,
        channel:'webapp', actions:[{id:'confirm', label:'确认并继续', style:'primary'}]}}},
      {id:'reply', data:{type:'answer', label:'回复', config:{template:'{{start.message}}'}}},
    ], edges:[{source:'start', target:'check'}, {source:'check', target:'reply', output:'confirm'}]}}, undefined, context);
    const runsPath = base + '/' + flow.id + '/runs';
    const start = (message, conversation = true) => api(runsPath, 'POST',
      {revision:flow.revision, key:crypto.randomUUID(), message, parameters:{}, conversation}, undefined, context);
    const initial = await start('从服务端恢复的活动运行');
    const canvas = await start('独立画布运行', false);
    $('workflow-canvas-nav').click();
    const card = await wait(() => [...document.querySelectorAll('.wfcat-card')].find(node => node.querySelector('h3')?.textContent === flow.name), 'New flow missing');
    const originalFetch = window.fetch;
    let release, requested;
    const hold = new Promise(resolve => { release = resolve; });
    window.fetch = async (url, options) => {
      if (url === '/api/' + runsPath && options?.method === 'GET') { requested = true; await hold; }
      return originalFetch(url, options);
    };
    try {
      action(openActions(card), '在对话中使用').click();
      await wait(() => requested, 'History was not checked on opening the conversation');
      if (!ui('send').disabled) throw Error('Send enabled before receiving server history');
      ui('form').requestSubmit();
    } finally {
      release(); window.fetch = originalFetch;
    }
    await wait(() => action(article(initial.id), '确认并继续'), 'Active history did not populate the conversation');
    const page = await api(runsPath, 'GET', undefined, undefined, context);
    if (page.items.length !== 2) throw Error('Submission created an extra run while recovery was checking');
    if (article(canvas.id) || !history(canvas.id)) throw Error('Active canvas run was not kept in history');
    const pausePolls = {seconds:10, receipts:0, events:0};
    const isEventRead = url => String(url).startsWith('/api/tasks/' + initial.id + '/events?');
    window.fetch = (url, options) => {
      if (options?.method === 'GET' && url === '/api/' + runsPath + '/' + initial.id) pausePolls.receipts++;
      if (options?.method === 'GET' && isEventRead(url)) pausePolls.events++;
      return originalFetch(url, options);
    };
    try {
      await new Promise(resolve => setTimeout(resolve, pausePolls.seconds * 1000));
    } finally {
      window.fetch = originalFetch;
    }
    if (!pausePolls.events || pausePolls.events > 6 || pausePolls.receipts > 6) {
      throw Error('Unexpected pause polling over 10 seconds: ' + JSON.stringify(pausePolls));
    }
    let interrupted = false;
    window.fetch = (url, options) => {
      if (!interrupted && isEventRead(url)) {
        interrupted = true;
        return Promise.reject(TypeError('模拟进度断线'));
      }
      return originalFetch(url, options);
    };
    try {
      if (!ui('aside').open) ui('aside').querySelector('summary').click();
      action(openActions(history(initial.id).parentElement), '查看本次运行').click();
      (await wait(() => action(article(initial.id), '重新读取进度'), 'Interrupted progress did not offer retry')).click();
      await wait(() => !article(initial.id).textContent.includes('模拟进度断线'), 'Retry did not clear the disconnection');
    } finally {
      window.fetch = originalFetch;
    }
    (await wait(() => action(article(initial.id), '确认并继续'), 'Active history could not be acted on')).click();
    await wait(() => status(initial.id) === '已完成' && article(initial.id).textContent.includes('从服务端恢复的活动运行'),
      'Recovered run did not complete');
    ui('live').click();
    await wait(() => !ui('send').disabled, 'Completed run continued to block the composer');
    await api('tasks/' + canvas.id + '/cancel', 'POST', {}, undefined, context);
    ui('message').value = '刷新后继续等待确认';
    ui('message').dispatchEvent(new Event('input', {bubbles:true}));
    ui('form').requestSubmit();
    const second = await wait(() => {
      const run = [...ui('messages').querySelectorAll('.wfchat-run')].find(node => node.dataset.run !== initial.id);
      return action(run, '确认并继续') && run;
    }, 'Second run did not start through the composer');
    sessionStorage.setItem(stateKey, JSON.stringify({run:second.dataset.run, pausePolls}));
    window.addEventListener('pagehide', () => AnalysisMode.write('workflow-chat.flow.' + flow.id, null, 'professional'), {once:true});
    window.workflowRecoveryQA = {stage:'reload', run:second.dataset.run, pausePolls};
  })().catch(error => { window.workflowRecoveryQA = {stage:'failed', error:error.message, stack:error.stack}; });
  return 'Workflow recovery checks started';
})()
