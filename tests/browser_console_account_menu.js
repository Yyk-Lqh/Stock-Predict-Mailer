/* Run with gstack and the isolated browser_console_fixture.py on port 18821. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18821') throw Error('Use the disposable console fixture');
  const trigger = $('account-toggle'), menu = $('account-menu'), editor = $('account-profile');
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  const image = trigger.querySelector('img'), initial = trigger.querySelector('span');
  const status = $('account-profile-status'), file = editor.querySelector('[type="file"]');
  const save = editor.querySelector('[type="submit"]'), message = '头像已保存。';
  const search = $('settings-search'), panel = name => $('settings-nav').querySelector(`[data-panel="${name}"]`);
  const fieldResults = $('settings-field-results');
  const fieldMatch = id => fieldResults.querySelector(`button[data-setting-field="${id}"]`);
  const key = 'test-account-avatar-reload';
  const opened = () => menu.matches(':popover-open');
  const assert = (test, failure) => { if (!test) throw Error(failure); };
  const wait = async (test, failure) => {
    for (let i = 0; i < 100; i++) {
      if (await test()) return;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error(failure);
  };
  const stage = async name => {
    window.accountMenuQA = {stage: name};
    await wait(() => window.accountMenuContinue === name, 'Timed out at ' + name);
  };
  const choose = index => {
    const drawer = $('sidebar-toggle');
    if (drawer.checkVisibility() && !document.body.classList.contains('sidebar-open')) drawer.click();
    trigger.click();
    assert(opened(), 'Menu did not open');
    items[index].click();
  };
  const validImage = () => !image.hidden && image.naturalWidth === 80 && image.naturalHeight === 40;
  const dayRows = () => [...$('profile-day-list').querySelectorAll('.task-row')];
  const selectMode = mode => document.querySelector(`#rail-modes [data-desktop-mode="${mode}"]`).click();
  function searchSettings(query) {
    search.focus({preventScroll: true});
    search.value = query;
    search.dispatchEvent(new Event('input', {bubbles: true}));
  }
  function searchKey(key, options = {}) {
    search.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...options}));
  }
  function selectDay(day) {
    const picker = $('profile-day-picker');
    picker.value = day;
    picker.dispatchEvent(new Event('change', {bubbles: true}));
  }
  async function upload(color) {
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 40;
    const context = canvas.getContext('2d');
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'test-avatar.png', {type: 'image/png'}));
    file.files = transfer.files;
    file.dispatchEvent(new Event('change', {bubbles: true}));
    await wait(() => status.textContent.includes('已生成预览'), 'Image preview did not render');
  }
  window.accountMenuQA = {stage: 'starting'};
  (async () => {
    await wait(() => memoryKey && document.body.dataset.view, 'Console did not initialize');
    if (sessionStorage.getItem(key)) {
      await wait(validImage, 'Saved avatar did not restore after reload');
      assert(document.documentElement.dataset.themeMode === 'dark', 'Theme preference was lost on reload');
      choose(0);
      await wait(() => $('profile-display-name').textContent === '本机研报员', 'Saved name did not restore after reload');
      $('profile-edit').click();
      await wait(() => !$('account-remove').disabled, 'Saved avatar was not loaded in the editor');
      $('account-remove').click(); save.click();
      await wait(() => status.textContent === '头像已移除。' && image.hidden && !initial.hidden, 'Remove did not restore the initial');
      $('account-profile-close').click();
      const identity = await api('memory/profile');
      assert(identity.avatar === null, 'Removal was not persisted');
      choose(4);
      assert($('account-exit').open && $('account-exit').textContent.includes('需要账号登录服务'), 'Missing local identity explanation');
      $('account-exit').querySelector('button').click();
      assert((await api('memory/profile')).name === identity.name, 'Exit explanation changed identity');
      sessionStorage.removeItem(key);
      window.accountMenuQA = {stage: 'passed'};
      return;
    }
    selectMode('hall');
    await wait(() => initial.checkVisibility() && initial.textContent === '本', 'Default initial missing');
    const firstKey = memoryKey;
    await useMemoryKey('');
    assert(trigger.querySelector('svg').checkVisibility() && initial.hidden, 'Missing default avatar icon without a name');
    await useMemoryKey(firstKey);
    await wait(() => initial.textContent === '本', 'Identity was not restored');
    assert(!document.querySelector('.rail-nav :is([data-view="settings"], [data-view="overview"])'), 'Settings or guide still appears in the primary navigation');
    assert(items.map(item => item.textContent.trim()).join('|') === '个人资料|设置|个性化|使用指引|退出登入', 'Wrong menu order');
    await stage('keyboard');
    assert(location.hash === '#profile' && document.activeElement === $('profile-heading'), 'Keyboard did not open the dedicated profile');
    await wait(() => !$('profile-edit').disabled && !$('profile-activity-content').hidden, 'Profile did not finish loading');
    $('profile-edit').click();
    await wait(() => editor.open && !file.disabled, 'Profile editor did not open');
    const originalName = $('account-name').textContent;
    await upload('#176ec2');
    save.click();
    await wait(() => status.textContent === message && image.naturalWidth === 80, 'Avatar was not saved');
    assert(validImage() && getComputedStyle(image).objectFit === 'cover', 'Avatar did not keep its proportions');
    const original = image.src;
    await stage('saved-avatar');
    await upload('#f07828');
    const originalFetch = window.fetch;
    window.fetch = (url, options) => url === '/api/memory/profile' && options?.method === 'PUT'
      ? Promise.resolve(Response.json({error: {message: '模拟写入失败'}}, {status: 400}))
      : originalFetch(url, options);
    try {
      save.click();
      await wait(() => status.textContent.includes('模拟写入失败') && !save.disabled, 'Save error was not shown');
      assert(image.src === original && validImage(), 'Save error replaced the saved avatar');
    } finally { window.fetch = originalFetch; }
    $('account-profile-close').click();
    $('profile-edit').click();
    $('account-display-name').value = '本机研报员';
    $('account-display-name').dispatchEvent(new Event('input', {bubbles: true}));
    save.click();
    await wait(() => $('profile-display-name').textContent === '本机研报员' && validImage(), 'Name-only save did not update the profile and keep the avatar');
    $('account-profile-close').click();
    const professional = {...AnalysisMode.capture(), mode: 'professional'};
    const flow = await api('workflows/definitions', 'POST', {name: '资料活动验收', graph: {version: 2, nodes: [
      {id: 'start', data: {type: 'input', label: '输入', config: {fields: []}}},
      {id: 'reply', data: {type: 'answer', label: '回复', config: {template: '{{start.message}}'}}}
    ], edges: [{source: 'start', target: 'reply'}]}}, undefined, professional);
    const runs = new Set();
    for (let index = 0; index < 11; index++) {
      const task = await api(`workflows/definitions/${flow.id}/runs`, 'POST', {
        revision: flow.revision, key: crypto.randomUUID(), message: `任务活动验收 ${index + 1}`, parameters: {}, conversation: false
      }, undefined, professional);
      runs.add(task.id);
      await wait(async () => (await api(`tasks/${task.id}`, 'GET', undefined, undefined, professional)).status.state === 'completed',
        'Fixture workflow did not complete');
    }
    selectMode('focus');
    await wait(() => !$('profile-timeline').hidden && $('profile-task-total').textContent === '11', 'Professional task activity did not load');
    assert($('profile-activity-mode').textContent === '专业模式' && $('profile-activity-days').children.length === 28,
      'Profile did not render the mode and activity timeline');

    const dayButton = $('profile-activity-days').querySelector('button[data-day]');
    assert(dayButton && /^\d{4}-\d{2}-\d{2}$/.test(dayButton.dataset.day), 'Active chart day is not a selectable UTC date');
    const day = dayButton.dataset.day, picker = $('profile-day-picker'), more = $('profile-day-more');
    const emptyDay = [...picker.options].map(option => option.value).find(value => value && value !== day);
    assert(picker.options.length === 29 && emptyDay, 'Date picker is missing the 28 chart days');
    dayButton.focus();
    assert(document.activeElement === dayButton, 'Active chart day cannot receive keyboard focus');
    dayButton.click();
    await wait(() => picker.value === day && dayRows().length === 10 && more.checkVisibility(), 'First day page did not show 10 tasks and pagination');
    more.click();
    await wait(() => dayRows().length === runs.size && !more.checkVisibility(), 'Load more did not reach the last page');
    assert(new Set(dayRows().map(row => row.dataset.taskId)).size === runs.size &&
      dayRows().every(row => runs.has(row.dataset.taskId)), 'Date pagination returned duplicate or unrelated tasks');

    const selected = dayRows()[0].dataset.taskId;
    dayRows()[0].click();
    await wait(() => location.hash === '#records/task/' + selected && $('record-detail').checkVisibility() &&
      $('record-detail').textContent.includes(selected), 'Day task did not open the existing record detail');
    history.back();
    await wait(() => location.hash === '#profile' && picker.value === day &&
      dayRows().some(row => row.dataset.taskId === selected), 'Back did not restore the day and its task list');

    const empty = () => picker.value === emptyDay && dayRows().length === 0 &&
      /暂无|没有|0\s*条/.test($('profile-day-status').textContent);
    selectDay(emptyDay);
    await wait(empty, 'Date picker did not show an empty day');
    let releaseDay;
    window.fetch = (url, options) => {
      const request = typeof url === 'string' && new URL(url, location.origin);
      if (request && request.pathname === '/api/tasks/records' && request.searchParams.get('day') === day) {
        assert(options.headers['X-Analysis-Mode'] === 'professional', 'Day request did not send the active mode');
        return originalFetch(url, options).then(async response => {
          const buffered = Response.json(await response.json(), {status: response.status});
          return new Promise(resolve => { releaseDay = () => resolve(buffered); });
        });
      }
      return originalFetch(url, options);
    };
    try {
      selectDay(day);
      await wait(() => releaseDay, 'The day request was not issued');
      selectDay(emptyDay);
      await wait(empty, 'An in-flight request blocked a second date selection');
      releaseDay();
      await new Promise(resolve => setTimeout(resolve, 100));
      assert(empty(), 'A late day response replaced the newer date selection');
    } finally {
      releaseDay?.();
      window.fetch = originalFetch;
    }
    selectDay(day);
    await wait(() => dayRows().length === 10, 'Returning to the populated day failed');
    await stage('profile');
    selectMode('hall');
    await wait(() => !$('profile-activity-content').hidden && $('profile-task-total').textContent === '0' &&
      dayRows().length === 0 && picker.value !== day,
      'Professional activity leaked into the ordinary profile');
    selectMode('focus');
    await wait(() => picker.value === day && dayRows().length === 10, 'Switching back did not restore the professional day');
    const other = await api('memory/access', 'POST', {});
    window.fetch = (url, options) => url === '/api/memory/profile' && options?.headers?.['X-Memory-Key'] === other.key
      ? Promise.resolve(Response.json({name: ' · amy', avatar: null}))
      : originalFetch(url, options);
    try {
      await useMemoryKey(other.key);
      selectMode('focus');
      await wait(() => initial.checkVisibility() && initial.textContent === 'A', 'English initial was not normalized for the new identity');
      assert(image.hidden, 'Another identity got the previous avatar');
      await wait(() => !$('profile-activity-content').hidden && $('profile-task-total').textContent === '0' &&
        dayRows().length === 0 && picker.value !== day, 'The new identity inherited the prior owner\'s activity drilldown');
    } finally { window.fetch = originalFetch; }
    assert((await api('memory/profile')).name !== originalName, 'Profile name did not follow the identity');
    await api('memory/profile', 'PUT', {avatar: {mime: 'image/png', data: 'iVBORw0KGgo='}});
    await useMemoryKey(firstKey);
    await wait(validImage, 'Switching back did not restore the saved avatar');
    selectMode('focus');
    await wait(() => picker.value === day && dayRows().length === 10, 'Switching back did not restore the first owner\'s day');
    await useMemoryKey(other.key);
    await wait(() => image.complete && !image.naturalWidth && initial.checkVisibility(), 'Broken image did not fall back to the initial');
    await useMemoryKey(firstKey);
    await wait(validImage, 'First identity lost its avatar');
    selectMode('hall');
    trigger.click();
    showView('analysis');
    assert(!opened(), 'Page navigation did not close the menu');
    choose(1);
    assert(document.body.dataset.view === 'settings' && $('settings-heading') === document.activeElement, 'Settings target did not receive focus');
    searchSettings('SMTP');
    assert(!panel('delivery').hidden && panel('models').hidden, 'Search did not match the mail category keyword');
    searchKey('Enter');
    assert($('mail-transport').checkVisibility() && panel('delivery').getAttribute('aria-current') === 'location', 'Search did not select the mail category');
    searchKey('Escape');
    assert(!panel('models').hidden && search.value === '', 'Escape did not clear search');
    searchSettings('不存在的设置 7d93');
    assert(fieldResults.hidden && !$('settings-search-empty').hidden, 'An unmatched query did not show the empty state');
    searchKey('Escape');
    assert(search.value === '' && $('settings-search-empty').hidden && !panel('models').hidden,
      'Escape did not restore the category list after an unmatched query');
    const temperature = $('global-temperature'), initialValue = temperature.value;
    const limit = $('limit-max_calls'), initialLimit = limit.value;
    panel('limits').click();
    limit.value = '51';
    limit.dispatchEvent(new Event('input', {bubbles: true}));
    panel('delivery').click();
    $('settings-form').requestSubmit();
    await wait(() => limit.checkVisibility() && limit.getAttribute('aria-invalid') === 'true',
      'Invalid input in another settings category was not revealed');
    limit.value = initialLimit;
    limit.dispatchEvent(new Event('input', {bubbles: true}));
    panel('settings').click();
    temperature.value = '0.4';
    temperature.dispatchEvent(new Event('input', {bubbles: true}));
    searchSettings('费用预算');
    const budget = fieldMatch('limit-budget_usd');
    assert(budget?.checkVisibility() && budget.textContent.includes('费用预算') && budget.textContent.includes('运行边界'),
      'Fee budget did not match its label and category');
    searchKey('Enter', {isComposing: true});
    assert(document.activeElement === search && budget.checkVisibility() &&
      panel('settings').getAttribute('aria-current') === 'location', 'IME Enter activated a field prematurely');
    budget.click();
    assert(document.activeElement === $('limit-budget_usd') && fieldResults.hidden && search.value === '' &&
      temperature.value === '0.4' && settingsDirty, 'Budget lookup lost focus or changed the settings draft');

    const modelTimeout = $('model-timeout'), advancedModel = modelTimeout.closest('details');
    assert(advancedModel, 'The model timeout was not in the advanced settings');
    advancedModel.open = false;
    searchSettings('超时（秒）');
    assert(fieldMatch('model-timeout')?.checkVisibility(), 'The collapsed model timeout was not searchable');
    searchKey('Enter');
    assert(advancedModel.open && document.activeElement === modelTimeout &&
      panel('models').getAttribute('aria-current') === 'location' && fieldResults.hidden,
      'Enter did not expand and focus the advanced model timeout');

    const guidance = $('settings-search-location'), provider = $('model-provider');
    assert(provider.value === 'mock', 'The model search fixture must start with Mock');
    searchSettings('输出单价');
    assert(fieldMatch('model-price-out')?.checkVisibility(), 'The second price input in a shared label was not searchable');
    searchKey('Enter');
    assert(document.activeElement === provider && provider.value === 'mock' && guidance.textContent.includes('OpenAI'),
      'Locating a remote-only field changed its model provider');
    provider.value = 'openai_compatible';
    provider.dispatchEvent(new Event('change', {bubbles: true}));
    searchSettings('输出单价');
    searchKey('Enter');
    assert(document.activeElement === $('model-price-out') && guidance.hidden, 'Enabled output price did not receive focus');
    provider.value = 'mock';
    provider.dispatchEvent(new Event('change', {bubbles: true}));

    const transport = $('mail-transport'), host = $('mail-host');
    assert(transport.value === 'file', 'The conditional search fixture must start with file transport');
    searchSettings('SMTP 主机');
    assert(fieldMatch(host.id)?.checkVisibility(), 'The unavailable SMTP host did not match');
    searchKey('Enter');
    assert(transport.value === 'file' && document.activeElement === transport && host.disabled &&
      guidance.checkVisibility() && guidance.textContent.includes('SMTP') && fieldResults.hidden,
      'Searching for a disabled SMTP host changed transport or skipped the condition');
    transport.value = 'smtp';
    transport.dispatchEvent(new Event('change', {bubbles: true}));
    searchSettings('SMTP 主机');
    fieldMatch(host.id).click();
    assert(document.activeElement === host && transport.value === 'smtp' && guidance.hidden &&
      fieldResults.hidden && temperature.value === '0.4', 'The enabled SMTP host did not receive focus or retain the draft');
    transport.value = 'file';
    transport.dispatchEvent(new Event('change', {bubbles: true}));
    panel('delivery').click();
    assert(!temperature.checkVisibility() && temperature.value === '0.4', 'Settings category switch discarded the draft');
    const settingsForm = $('settings-form'), settingsSave = settingsForm.querySelector('[type="submit"]');
    settingsForm.requestSubmit();
    await wait(() => !settingsSave.disabled && !settingsDirty && settings.global_temperature === 0.4,
      'Save from another category did not write the shared draft');
    panel('settings').click();
    temperature.value = initialValue;
    temperature.dispatchEvent(new Event('input', {bubbles: true}));
    settingsForm.requestSubmit();
    await wait(() => !settingsSave.disabled && !settingsDirty && settings.global_temperature === Number(initialValue),
      'Fixture settings did not restore');
    const memoryRecent = $('memory-recent');
    const memorySave = $('memory-settings-actions').querySelector('button');
    searchSettings('保留近期轮数');
    assert(fieldMatch('memory-recent')?.checkVisibility(), 'Memory fields were missing from settings search');
    searchKey('Enter');
    await wait(() => document.activeElement === memoryRecent, 'Memory strategy did not load and receive focus');
    assert(location.hash === '#settings/memory' && panel('memory').getAttribute('aria-current') === 'location' &&
      document.activeElement === memoryRecent && !settingsForm.checkVisibility(), 'Search did not focus the memory setting in its own panel');
    const priorTurns = (await api('memory/settings')).recent_turns;
    for (const turns of [priorTurns === 6 ? 5 : priorTurns + 1, priorTurns]) {
      memoryRecent.value = turns;
      memorySave.click();
      await wait(async () => !memorySave.disabled && (await api('memory/settings')).recent_turns === turns,
        'Memory settings did not save from the settings panel');
    }
    panel('settings').click();
    await stage('settings');
    search.value = '插件';
    search.dispatchEvent(new Event('input', {bubbles: true}));
    $('settings-nav').querySelector('[data-tools-section="plugin"]').click();
    assert(location.hash === '#tools' && document.querySelector('[data-tools-tab="plugin"]').getAttribute('aria-selected') === 'true', 'Plugin shortcut did not open the existing list');
    history.back();
    await wait(() => location.hash === '#settings' && panel('settings').getAttribute('aria-current') === 'location' && !panel('settings').hidden,
      'Back navigation did not restore the category after leaving search');
    for (const [code, category, field] of [
      ['BUDGET_EXHAUSTED', 'limits', 'limit-budget_usd'],
      ['DEPTH_LIMIT', 'limits', 'limit-max_depth'],
      ['STEP_LIMIT', 'limits', 'limit-max_calls'],
      ['PERMISSION_DENIED', 'delivery', 'mail-allowlist']
    ]) {
      showView('analysis');
      renderReport({status: {state: 'failed'}, metadata: {error: {code, message: 'Fixture failure'}}});
      $('report').querySelector('button').click();
      assert(location.hash === '#settings' && panel(category).getAttribute('aria-current') === 'location' &&
        $(field).checkVisibility(), `Recovery shortcut for ${code} did not open the matching field`);
    }
    choose(3);
    assert(!opened() && location.hash === '#overview' && $('guide-heading') === document.activeElement, 'Guide target did not receive focus');
    await wait(() => !$('guide-readiness').textContent.includes('正在读取'), 'Guide status did not load');
    choose(2);
    const settingsPage = document.querySelector('[data-view-pane="settings"]');
    assert(location.hash === '#personalization' && $('appearance').checkVisibility() && settingsPage.hidden &&
      !$('appearance').querySelector('#settings-nav, #settings-form') && !settingsPage.querySelector('[data-theme-choice], [data-panel="appearance"]') &&
      $('personalization-heading') === document.activeElement && $('account-personalization').getAttribute('aria-current') === 'page',
    'Personalization did not open independently of settings');
    history.back();
    await wait(() => location.hash === '#overview' && $('appearance').hidden, 'Back navigation did not leave personalization');
    history.forward();
    await wait(() => location.hash === '#personalization' && $('appearance').checkVisibility(), 'Forward navigation did not restore personalization');
    document.querySelector('[data-theme-choice="dark"]').click();
    assert(document.documentElement.dataset.theme === 'dark', 'Appearance did not immediately apply the selected theme');
    await useMemoryKey(other.key);
    assert(document.documentElement.dataset.themeMode === 'dark', 'Changing identity lost the browser theme');
    await useMemoryKey(firstKey);
    await wait(validImage, 'Switching back did not restore the saved avatar in dark mode');
    await stage('dark-menu');
    sessionStorage.setItem(key, '1');
    window.accountMenuQA = {stage: 'reload'};
  })().catch(error => { window.accountMenuQA = {stage: 'failed', error: error.message, stack: error.stack}; });
  return 'Account menu checks started';
})();
