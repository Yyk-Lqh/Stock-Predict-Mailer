/* Run with browser_console_fixture.py --stock-fixture on port 20189. */
(() => {
  if (location.origin !== 'http://127.0.0.1:20189') throw Error('Use the disposable workflow fixture');
  const wait = async (check, problem) => {
    for (let i = 0; i < 220; i++) {
      const found = check();
      if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error(problem);
  };
  const state = stage => { window.workflowCardMenuQA = {stage}; };
  const capture = async name => {
    state(name);
    await wait(() => window.workflowCardMenuContinue === name, 'Screenshot gate timed out');
  };
  const card = name => [...document.querySelectorAll('.wfcat-card')].find(item => item.querySelector('h3')?.textContent === name);
  const menu = () => document.querySelector('.wfcat-context-menu:popover-open');
  const button = (root, label) => [...root.querySelectorAll('button')].find(item => item.textContent.trim() === label);
  const rightClick = item => item.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles:true, cancelable:true, button:2, clientX:innerWidth - 5, clientY:innerHeight - 5,
  }));
  state('starting');
  (async () => {
    await wait(() => memoryKey && window.WorkflowChat, 'Console did not load');
    DesktopWorkbench.setMode('focus');
    const scope = {...AnalysisMode.capture(), mode:'professional'};
    const prior = JSON.parse(sessionStorage.getItem('deleted-workflow-test') || 'null');
    if (prior) {
      const catalog = await api('workflows/definitions', 'GET', undefined, undefined, scope);
      if (catalog.items.some(item => item.id === prior.flow)) throw Error('Deleted workflow reappeared after reload');
      const task = await api('tasks/' + prior.task, 'GET', undefined, undefined, scope);
      await WorkflowChat.openTask(task);
      await wait(() => $('workflow-chat-messages').textContent.includes('保留的验收回答'), 'Deleted workflow run could not be reopened');
      sessionStorage.removeItem('deleted-workflow-test'); state('passed'); return;
    }
    const flow = await api('workflows/definitions', 'POST', {name:'右键菜单验收', graph:{version:2, nodes:[
      {id:'start', data:{type:'input', label:'问题输入', config:{fields:[]}}},
      {id:'reply', data:{type:'answer', label:'验收回答', config:{template:'{{start.message}}'}}},
    ], edges:[{source:'start', target:'reply'}]}}, undefined, scope);
    const task = await api('workflows/definitions/' + flow.id + '/runs', 'POST', {
      revision:flow.revision, key:crypto.randomUUID(), message:'保留的验收回答', parameters:{},
    }, undefined, scope);
    const directory = () => $('workflow-canvas-nav').click();
    directory();
    const initial = await wait(() => card(flow.name), 'Custom workflow card missing');
    for (const label of ['打开画布', '编辑卡片']) {
      if (button(initial, label)) throw Error('Card still displays a button for ' + label);
    }
    if (!button(initial, '在对话中使用')) throw Error('Conversation entry missing');
    rightClick(initial);
    const popup = await wait(menu, 'Right click did not open the menu');
    const rect = popup.getBoundingClientRect();
    if (rect.right > innerWidth || rect.bottom > innerHeight) throw Error('Menu extends past viewport');
    for (const label of ['打开画布', '编辑卡片', '版本记录', '在对话中使用', '删除']) {
      if (!button(popup, label)) throw Error('Missing menu item: ' + label);
    }
    await capture('menu');
    button(popup, '编辑卡片').click();
    const edit = document.querySelector('dialog[aria-label="编辑流程卡片"][open]');
    if (!edit) throw Error('Edit card dialog did not open');
    const name = '已编辑的验收流程';
    edit.querySelector('[name="name"]').value = name;
    button(edit, '保存卡片').click();
    rightClick(await wait(() => card(name), 'Edited card not shown'));
    button(menu(), '打开画布').click();
    await wait(() => document.body.classList.contains('workflow-mobile-canvas') &&
      document.querySelector('[data-workflow-node="reply"]'), 'Canvas did not open');
    directory();
    const builtin = await wait(() => card('股票综合研究'), 'Built-in card missing');
    if (button(builtin, '打开画布')) throw Error('Built-in card still shows the canvas button');
    rightClick(builtin);
    if (button(menu(), '删除')) throw Error('Built-in workflow offered deletion');
    const trigger = card(name);
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', {key:'F10', shiftKey:true, bubbles:true, cancelable:true}));
    menu().dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true, cancelable:true}));
    if (document.activeElement.textContent !== '删除') throw Error('Menu keyboard navigation failed');
    document.activeElement.click();
    const confirmation = () => document.querySelector('dialog[aria-label="删除流程"][open]');
    await capture('confirm');
    button(confirmation(), '取消').click();
    if (!card(name) || confirmation()) throw Error('Cancel did not preserve the workflow');
    rightClick(card(name));
    button(menu(), '删除').click();
    button(confirmation(), '确认删除').click();
    await wait(() => !card(name), 'Deleted workflow still appears');
    sessionStorage.setItem('deleted-workflow-test', JSON.stringify({flow:flow.id,task:task.id}));
    state('reload');
  })().catch(error => { window.workflowCardMenuQA = {stage:'failed', error:error.message}; });
})();
