/* Dedicated account pages keep the existing settings form and local identity. */
window.SettingsNavigation = (() => {
  const nav = $('settings-nav'), search = $('settings-search');
  const buttons = [...nav.querySelectorAll('button')];
  const panels = [...document.querySelectorAll('.settings-content > .panel')];
  const groups = [...$('settings-form').querySelectorAll('[data-settings-group]')];
  const controls = new Map(buttons.filter(button => button.dataset.panel).map(button => [button.dataset.panel, button]));
  let active = 'models';

  function resolve(id) { return controls.has(id) ? id : active; }
  function show(id) {
    active = resolve(id);
    const current = controls.get(active), group = current.dataset.configGroup;
    for (const panel of panels) panel.hidden = panel.id !== (group ? 'settings' : active);
    for (const section of groups) section.hidden = section.dataset.settingsGroup !== group;
    for (const [key, button] of controls) {
      button.classList.toggle('active', key === active);
      if (key === active) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
    $('settings-panel-heading').textContent = current.textContent.trim();
    $('settings-panel-description').textContent = current.dataset.summary;
    window.ConsoleNavigation?.panelChanged(active);
  }

  function filter() {
    const terms = search.value.normalize('NFKC').trim().toLowerCase().split(/\s+/);
    for (const button of buttons) {
      const content = `${button.textContent} ${button.dataset.keywords}`.toLowerCase();
      button.hidden = !terms.every(term => content.includes(term));
    }
    for (const group of nav.children) group.hidden = !group.querySelector('button:not([hidden])');
    $('settings-search-empty').hidden = buttons.some(button => !button.hidden);
  }
  function clearSearch() {
    if (!search.value) return;
    search.value = '';
    filter();
  }
  search.addEventListener('input', filter);
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && search.value) {
      event.preventDefault();
      clearSearch();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      buttons.find(button => !button.hidden)?.click();
    }
  });
  for (const [id, button] of controls) button.onclick = () => {
    show(id);
    const heading = $('settings-panel-heading');
    heading.focus({preventScroll: true});
    heading.scrollIntoView({block: 'start', behavior: 'instant'});
  };
  for (const button of document.querySelectorAll('[data-console-link]')) button.onclick = () => {
    window.ConsoleNavigation.navigate(button.dataset.consoleLink, {focus: true});
    const tab = button.dataset.toolsSection;
    if (tab) document.querySelector(`[data-tools-tab="${tab}"]`)?.click();
  };
  function reveal(field) {
    const group = field.closest('[data-settings-group]')?.dataset.settingsGroup;
    if (group) show(group === 'defaults' ? 'settings' : group);
  }
  return {resolve, show, reveal, clearSearch};
})();

window.ProfilePage = (() => {
  const modes = {standard: '普通模式', professional: '专业模式', legacy: '历史兼容模式'};
  const face = document.querySelector('.profile-avatar'), edit = $('profile-edit');
  const identityStatus = $('profile-identity-status'), activityStatus = $('profile-activity-status');
  const content = $('profile-activity-content');
  const chart = $('profile-activity-days');
  let controller;

  function identity(value, missing = '暂时无法读取个人资料。') {
    AccountMenu.draw(face, value?.name, value?.avatar);
    $('profile-display-name').textContent = value?.name || '本机用户';
    identityStatus.textContent = value ? '资料仅在本机工作区显示' : missing;
    edit.disabled = !value;
  }
  function render(value) {
    const days = value.days;
    const counts = days.map(day => day.count);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const peak = Math.max(...counts, 1);
    $('profile-task-total').textContent = total;
    $('profile-task-completed').textContent = value.completed;
    $('profile-task-running').textContent = value.running;
    $('profile-task-days').textContent = counts.filter(Boolean).length;
    chart.replaceChildren(...days.map(day => {
      const label = `${day.date} · ${day.count} 个任务`;
      const bar = document.createElement('li');
      bar.title = label;
      bar.setAttribute('aria-label', label);
      bar.style.setProperty('--activity-height', `${Math.round(100 * day.count / peak)}%`);
      bar.toggleAttribute('data-empty', day.count === 0);
      return bar;
    }));
    for (const [id, day] of [['profile-activity-start', days[0]], ['profile-activity-end', days.at(-1)]]) {
      $(id).dateTime = day.date;
      $(id).textContent = day.date;
    }
    $('profile-timeline').hidden = !total;
    content.hidden = false;
    activityStatus.textContent = total ? '' : '这段时间暂无任务记录。';
  }
  function view(visible) {
    controller?.abort();
    if (!visible) return;
    controller = new AbortController();
    const scope = AnalysisMode.capture(), signal = controller.signal;
    const current = () => !signal.aborted && AnalysisMode.current(scope);
    identity(null, '正在读取个人资料…');
    AccountMenu.refresh().then(value => { if (current()) identity(value); });
    $('profile-activity-mode').textContent = modes[scope.mode];
    content.hidden = true;
    if (!scope.key) {
      activityStatus.textContent = '工作区身份尚未就绪。';
      return;
    }
    activityStatus.textContent = '正在读取任务活动…';
    api('memory/profile/activity', 'GET', undefined, AbortSignal.any([signal, AbortSignal.timeout(8000)]), scope)
      .then(value => { if (current()) render(value); })
      .catch(() => { if (current()) activityStatus.textContent = '任务活动读取失败，重新打开此页可重试。'; });
  }
  edit.onclick = AccountMenu.showProfileEditor;
  return {view, identity};
})();
