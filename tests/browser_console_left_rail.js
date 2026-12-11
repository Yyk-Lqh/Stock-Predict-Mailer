/* gstack /browse against tests/browser_console_fixture.py on disposable port 18864. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18864') throw Error('Use the disposable left-rail fixture');
  const byId = id => document.getElementById(id);
  const rail = byId('sidebar');
  const nav = rail.querySelector('.rail-nav');
  const page = name => nav.querySelector(`[data-view="${name}"]`);
  const mode = name => rail.querySelector(`[data-desktop-mode="${name}"]`);
  const catalog = byId('workflow-canvas-nav'), chat = byId('workflow-chat-nav');
  const account = byId('account-toggle'), drawer = byId('sidebar-toggle');
  const stateKey = 'fixture-left-rail';
  const checks = [];
  const assert = (value, message) => { if (!value) throw Error(message); };
  const visible = node => node?.checkVisibility() && node.getClientRects().length;
  const current = node => node?.getAttribute('aria-current') === 'page';
  const label = node => node?.getAttribute('aria-label');
  const button = (host, text) => [...(host?.querySelectorAll('button') || [])].find(item => item.textContent.trim() === text);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(check, message) {
    for (let turn = 0; turn < 300; turn++) {
      const result = check();
      if (result) return result;
      await delay(80);
    }
    throw Error(message);
  }
  async function stage(name) {
    window.railQA = {stage: name, checks: [...checks]};
    await wait(() => window.railQAContinue === name, 'Harness did not continue ' + name);
  }
  async function openPage(name) {
    const item = page(name);
    assert(visible(item), 'Missing visible left-rail entry ' + name);
    item.click();
    await wait(() => location.hash === '#' + name && document.body.dataset.view === name && current(item), 'Incorrect active entry or route for ' + name);
    assert(nav.querySelectorAll('[aria-current="page"]').length === 1, 'Multiple active page links');
  }
  async function openAccountItem(text) {
    account.click();
    const menu = byId('account-menu');
    assert(menu.matches(':popover-open'), 'Account menu did not open');
    withinContent(menu, 'Account menu must open to the right of the left rail');
    const item = button(menu, text);
    assert(visible(item), 'Account menu is missing ' + text);
    item.click();
    assert(!menu.matches(':popover-open'), 'Account menu did not close after ' + text);
  }
  function withinContent(node, message) {
    const surface = node?.getBoundingClientRect(), boundary = rail.getBoundingClientRect().right;
    assert(visible(node) && surface.left >= boundary - 1 && surface.right <= innerWidth + 1 && surface.width > 0, message);
  }
  const visibleCatalog = () => visible(document.querySelector('.workflow-catalog'));
  const customCard = name => [...document.querySelectorAll('.wfcat-card')].find(card => card.getAttribute('aria-label') === name);
  const activeCanvas = () => current(catalog) && !current(chat) && !current(page('analysis')) &&
    location.hash === '#workflow-canvas' && visible(byId('desktop-workflow-canvas'));
  const context = () => ({...AnalysisMode.capture(), mode: 'professional'});

  window.railQA = {stage: 'starting'};
  (async () => {
    await wait(() => memoryKey && document.body.dataset.view && window.WorkflowChat && mode('hall') && mode('focus'), 'Console did not initialize');
    const saved = JSON.parse(sessionStorage.getItem(stateKey) || 'null');
    if (!saved) {
      assert(rail.matches('.site-rail') && innerWidth >= 1100, 'Use left-rail fixture at desktop width');
      const bounds = rail.getBoundingClientRect();
      assert(Math.abs(bounds.left) <= 1 && bounds.width >= 52 && bounds.width <= 72, 'Left rail has the wrong position or width');
      assert(!visible(drawer), 'Desktop rail unexpectedly requires a drawer');
      for (const name of ['analysis', 'knowledge', 'records', 'tools']) {
        const entry = page(name);
        assert(label(entry) && visible(entry.querySelector('svg')), 'Missing accessible rail icon for ' + name);
      }
      assert(!page('memory'), 'Memory must not have a separate left-rail entry');
      mode('hall').click();
      await wait(() => AnalysisMode.active() === 'standard' && mode('hall').getAttribute('aria-pressed') === 'true', 'Ordinary mode did not apply');
      assert(!visible(chat) && !visible(catalog), 'Professional entries remained visible in ordinary mode');
      await openPage('analysis');
      await openPage('knowledge');
      await openPage('records');
      history.back();
      await wait(() => document.body.dataset.view === 'knowledge' && current(page('knowledge')), 'Back did not restore the knowledge highlight');
      history.forward();
      await wait(() => document.body.dataset.view === 'records' && current(page('records')), 'Forward did not restore the records highlight');
      await openPage('tools');
      await openAccountItem('设置');
      const memoryTab = byId('settings-nav').querySelector('[data-panel="memory"]');
      const onMemory = () => location.hash === '#settings/memory' && document.body.dataset.view === 'settings' &&
        memoryTab.getAttribute('aria-current') === 'location' && visible(byId('memory-details')) && current(byId('account-settings'));
      memoryTab.click();
      await wait(onMemory, 'Memory did not open within settings');
      history.back();
      await wait(() => location.hash === '#settings/models' && visible(byId('models')) && !visible(byId('memory')), 'Back did not restore the model settings');
      history.forward();
      await wait(onMemory, 'Forward did not restore memory within settings');
      history.back();
      await wait(() => location.hash === '#settings/models' && visible(byId('models')), 'Settings did not restore before leaving');
      const previous = byId('conversation-id').value;
      byId('new-analysis').click();
      await wait(() => byId('conversation-id').value && byId('conversation-id').value !== previous && current(page('analysis')), 'New analysis did not open a fresh conversation and workbench');
      const sessions = byId('session-menu');
      sessions.querySelector('summary').click();
      await wait(() => sessions.open && visible(sessions.querySelector('.session-menu-content')), 'Analysis sessions did not open from the rail');
      withinContent(sessions.querySelector('.session-menu-content'), 'Analysis sessions flyout must open to the right of the left rail');
      sessions.querySelector('summary').click();
      await openAccountItem('设置');
      await wait(() => document.body.dataset.view === 'settings' && !byId('models').hidden, 'Settings did not open the model panel');
      await openAccountItem('个性化');
      await wait(() => location.hash === '#personalization' && visible(byId('appearance')) &&
        current(byId('account-personalization')) && !current(byId('account-settings')), 'Personalization did not open its own page');
      await openAccountItem('使用指引');
      await wait(() => location.hash === '#overview' && visible(byId('guide-heading')), 'Guide did not open');
      await openAccountItem('个人资料');
      await wait(() => location.hash === '#profile' && visible(byId('profile-heading')) && !byId('profile-edit').disabled, 'Profile did not open');
      byId('profile-edit').click();
      assert(byId('account-profile').open, 'Profile editor did not open');
      byId('account-profile-close').click();
      await openAccountItem('退出登入');
      assert(byId('account-exit').open, 'Exit explanation did not open');
      byId('account-exit').querySelector('button').click();
      checks.push('ordinary mode, left-side pages, back/forward, fresh workbench, session flyout and all account entries');
      await stage('desktop-keyboard');

      mode('focus').click();
      await wait(() => AnalysisMode.active() === 'professional' && mode('focus').getAttribute('aria-pressed') === 'true', 'Professional mode did not apply');
      await wait(() => visible(catalog) && visible(chat), 'Professional entries did not appear');
      const name = '导航验收流程 ' + crypto.randomUUID().slice(0, 6);
      const node = (id, type, label, config, x) => ({id, position: {x, y: 120}, data: {type, label, config}});
      const flow = await api('workflows/definitions', 'POST', {name, graph: {
        version: 2,
        nodes: [node('rail_input', 'input', '验收输入', {fields: []}, 80),
          node('rail_answer', 'answer', '验收输出', {template: '{{rail_input.message}}'}, 430)],
        edges: [{source: 'rail_input', target: 'rail_answer'}],
      }}, undefined, context());
      catalog.click();
      await wait(() => visibleCatalog() && current(catalog) && location.hash === '#workflow-catalog', 'Flow directory did not open from the rail');
      (await wait(() => customCard(name), 'New flow did not appear in the directory')).click();
      await wait(activeCanvas, 'Opening the flow card did not keep directory active on canvas');
      withinContent(byId('desktop-workflow-canvas'), 'Canvas overlaps the left rail');
      history.back();
      await wait(() => visibleCatalog() && current(catalog) && location.hash === '#workflow-catalog', 'Back from canvas did not restore the directory');
      history.forward();
      await wait(activeCanvas, 'Forward did not restore the flow canvas');
      sessionStorage.setItem(stateKey, JSON.stringify({id: flow.id, name, checks}));
      window.railQA = {stage: 'reload', checks};
      return;
    }
    checks.push(...saved.checks);
    await wait(() => activeCanvas() && visible(document.querySelector('[data-workflow-node="rail_input"]')), 'Reload did not restore the selected flow canvas');
    document.querySelector('[data-workflow-node="rail_input"]').click();
    await wait(() => visible(byId('desktop-workflow-inspector')), 'Node inspector did not open');
    withinContent(byId('desktop-workflow-inspector'), 'Canvas inspector overlaps the left rail');
    chat.click();
    await wait(() => current(chat) && visible(byId('workflow-chat')) && location.hash === '#workflow-chat', 'Flow chat did not open from the rail');
    catalog.click();
    const card = await wait(() => visibleCatalog() && customCard(saved.name), 'Could not return to the selected flow in the directory');
    button(card, '在对话中使用').click();
    const input = byId('workflow-chat-message'), form = byId('workflow-chat-form');
    await wait(() => visible(form) && !byId('workflow-chat-send').disabled, 'Flow composer did not become ready');
    withinContent(form, 'Chat composer overlaps the left rail');
    const message = '左栏导航运行验收';
    input.value = message;
    input.dispatchEvent(new Event('input', {bubbles: true}));
    form.requestSubmit();
    const run = await wait(() => byId('workflow-chat-messages').querySelector('.wfchat-output')?.closest('.wfchat-run'), 'Flow did not return output');
    assert(run.textContent.includes(message), 'Flow output did not match submitted text');
    const id = run.dataset.run;
    const row = await wait(() => byId('workflow-chat-history').querySelector(`[data-run="${id}"]`), 'Run did not appear in chat history');
    withinContent(byId('workflow-chat-aside'), 'Chat history overlaps the left rail');
    row.click();
    await wait(() => byId('workflow-chat-history').querySelector(`[data-run="${id}"][aria-pressed="true"]`), 'Historical chat run did not open');
    await openPage('records');
    window.DesktopRecords.selectTab('tasks');
    const record = await wait(() => byId('record-list').querySelector(`[data-task-id="${id}"]`), 'Chat run did not appear in task records');
    record.click();
    (await wait(() => button(byId('record-detail'), '打开流程运行'), 'Task record did not expose the workflow run')).click();
    await wait(() => current(chat) && byId('workflow-chat-messages').querySelector(`[data-run="${id}"]`), 'Task record did not open the matching run and highlight flow chat');
    checks.push('professional directory, selected canvas with back/forward and reload, node inspector, live chat run, history and matching task detail');
    await stage('narrow');

    assert(innerWidth === 390 && visible(drawer), 'Harness did not switch to the narrow drawer');
    assert(!document.body.classList.contains('sidebar-open') && drawer.getAttribute('aria-expanded') === 'false', 'Narrow drawer did not start closed');
    drawer.click();
    await wait(() => document.body.classList.contains('sidebar-open') && drawer.getAttribute('aria-expanded') === 'true', 'Narrow drawer did not open');
    const mobileRail = rail.getBoundingClientRect();
    assert(Math.abs(mobileRail.left) <= 1 && mobileRail.right <= innerWidth, 'Narrow drawer must open at the left viewport edge');
    byId('theme-toggle').click();
    await wait(() => document.documentElement.dataset.theme === 'dark', 'Theme control in the drawer did not apply dark theme');
    page('knowledge').click();
    await wait(() => current(page('knowledge')) && !document.body.classList.contains('sidebar-open'), 'Narrow page navigation did not close the drawer');
    assert(document.activeElement === byId('main-content') || byId('main-content')?.contains(document.activeElement), 'Narrow navigation did not move focus into the target page');
    assert(document.documentElement.scrollWidth <= innerWidth, 'Narrow main content has horizontal overflow');
    await stage('narrow-keyboard');
    checks.push('390px dark drawer, left edge, page focus and keyboard dismissal');
    sessionStorage.removeItem(stateKey);
    window.railQA = {stage: 'passed', checks};
  })().catch(error => { window.railQA = {stage: 'failed', error: error.message, stack: error.stack, checks}; });
  return 'Left-rail checks started';
})();
