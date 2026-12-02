/* Run with gstack and the isolated browser_console_fixture.py on port 18821. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18821') throw Error('Use the disposable console fixture');
  const trigger = $('account-toggle'), menu = $('account-menu'), editor = $('account-profile');
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  const image = trigger.querySelector('img'), initial = trigger.querySelector('span');
  const status = $('account-profile-status'), file = editor.querySelector('[type="file"]');
  const save = editor.querySelector('[type="submit"]'), message = '头像已保存。';
  const key = 'test-account-avatar-reload';
  const opened = () => menu.matches(':popover-open');
  const assert = (test, failure) => { if (!test) throw Error(failure); };
  const wait = async (test, failure) => {
    for (let i = 0; i < 100; i++) {
      if (test()) return;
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
    await wait(() => initial.checkVisibility() && initial.textContent === '本', 'Default initial missing');
    const firstKey = memoryKey;
    await useMemoryKey('');
    assert(trigger.querySelector('svg').checkVisibility() && initial.hidden, 'Missing default avatar icon without a name');
    await useMemoryKey(firstKey);
    await wait(() => initial.textContent === '本', 'Identity was not restored');
    assert(!document.querySelector('.rail-nav :is([data-view="settings"], [data-view="overview"])'), 'Settings or guide still appears in the primary navigation');
    assert(items.map(item => item.textContent.trim()).join('|') === '个人资料|设置|个性化|使用指引|退出登入', 'Wrong menu order');
    await stage('keyboard');
    await wait(() => editor.open && !file.disabled, 'Keyboard did not open the personal profile');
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
    const other = await api('memory/access', 'POST', {});
    window.fetch = (url, options) => url === '/api/memory/profile' && options?.headers?.['X-Memory-Key'] === other.key
      ? Promise.resolve(Response.json({name: ' · amy', avatar: null}))
      : originalFetch(url, options);
    try {
      await useMemoryKey(other.key);
      await wait(() => initial.checkVisibility() && initial.textContent === 'A', 'English initial was not normalized for the new identity');
      assert(image.hidden, 'Another identity got the previous avatar');
    } finally { window.fetch = originalFetch; }
    assert((await api('memory/profile')).name !== originalName, 'Profile name did not follow the identity');
    await api('memory/profile', 'PUT', {avatar: {mime: 'image/png', data: 'iVBORw0KGgo='}});
    await useMemoryKey(firstKey);
    await wait(validImage, 'Switching back did not restore the saved avatar');
    await useMemoryKey(other.key);
    await wait(() => image.complete && !image.naturalWidth && initial.checkVisibility(), 'Broken image did not fall back to the initial');
    await useMemoryKey(firstKey);
    await wait(validImage, 'First identity lost its avatar');
    trigger.click();
    showView('analysis');
    assert(!opened(), 'Page navigation did not close the menu');
    choose(1);
    assert(document.body.dataset.view === 'settings' && $('settings-heading') === document.activeElement, 'Settings target did not receive focus');
    choose(3);
    assert(!opened() && location.hash === '#overview' && $('guide-heading') === document.activeElement, 'Guide target did not receive focus');
    await wait(() => $('guide-readiness').textContent.includes('默认模型'), 'Guide content did not load');
    choose(2);
    assert(!$('appearance').hidden && document.querySelector('[data-panel="appearance"]').getAttribute('aria-pressed') === 'true', 'Appearance target did not select its panel');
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
