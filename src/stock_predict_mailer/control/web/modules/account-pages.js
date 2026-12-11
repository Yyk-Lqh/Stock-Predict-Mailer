/* Dedicated account pages keep the existing settings form and local identity. */
window.SettingsNavigation = (() => {
  const nav = $('settings-nav'), search = $('settings-search');
  const buttons = [...nav.querySelectorAll('button')];
  const panels = [...document.querySelectorAll('.settings-content > .panel')];
  const groups = [...$('settings-form').querySelectorAll('[data-settings-group]')];
  const controls = new Map(buttons.filter(button => button.dataset.panel).map(button => [button.dataset.panel, button]));
  const results = $('settings-field-results'), matches = $('settings-field-matches');
  const guidance = $('settings-search-location');
  const normalize = value => value.normalize('NFKC').trim().toLowerCase();
  const categoryName = button => button.textContent.replace('↗', '').trim();
  let active = 'models', located, selection = 0;

  function resolve(id) { return controls.has(id) ? id : active; }
  function show(id) {
    ++selection;
    located?.classList.remove('settings-located');
    located = null;
    guidance.hidden = true;
    guidance.textContent = '';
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
    window.MemoryManagement?.view(active === 'memory');
    if (active === 'experts') window.ExpertSettings?.refresh();
    window.ConsoleNavigation?.panelChanged(active);
  }

  function fieldMatches(query, terms) {
    const entries = [];
    for (const panel of panels) {
      for (const field of panel.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
        const wrapper = field.labels?.[0] || field.closest('label');
        if (!wrapper || field.closest('.model-library-filters')) continue;
        const role = field.closest('.role-row')?.querySelector('h3').textContent;
        if (field.id === 'role-main-endpoint_id' || (field.id.endsWith('-tools') && field.disabled)) continue;
        const label = field.getAttribute('aria-label') || wrapper.querySelector(':scope > span')?.textContent || wrapper.textContent;
        const title = [role, label.trim()].filter(Boolean).join(' · ');
        const group = field.closest('[data-settings-group]')?.dataset.settingsGroup;
        const category = group === 'defaults' ? 'settings' : group || panel.id;
        const caption = categoryName(controls.get(category));
        const name = normalize(title);
        const transport = wrapper.dataset.desktopConditional || '';
        const searchable = normalize(`${title} ${caption} ${transport}`);
        if (!terms.every(term => searchable.includes(term))) continue;
        const rank = name === query ? 0 : name.startsWith(query) ? 1 : terms.every(term => name.includes(term)) ? 2 : 3;
        entries.push({field, title, category, caption, rank});
      }
    }
    return entries.sort((left, right) => left.rank - right.rank);
  }

  async function locate(entry) {
    const field = entry.field.id ? $(entry.field.id) : entry.field;
    if (!field?.isConnected) return;
    clearSearch();
    show(entry.category);
    if (entry.category === 'memory') {
      const selected = selection, scope = AnalysisMode.capture();
      await window.MemoryManagement?.policyReady();
      if (selected !== selection || document.body.dataset.view !== 'settings' || !AnalysisMode.current(scope)) return;
    }
    for (let node = field.parentElement; node; node = node.parentElement)
      if (node.tagName === 'DETAILS') node.open = true;

    let target = field, message = '';
    if (field.disabled) {
      const transport = field.closest('[data-desktop-conditional]')?.dataset.desktopConditional;
      if (transport) {
        target = $('mail-transport');
        message = `在投递方式中选择 ${transport === 'smtp' ? 'SMTP' : 'MCP 邮件工具'} 后可设置「${entry.title}」。`;
      } else if (field.closest('.desktop-model-remote') || field.id === 'model-workflow-capabilities') {
        target = $('model-provider');
        message = `选择 OpenAI 兼容 API 服务后可设置「${entry.title}」。`;
      } else if (field.closest('.role-row')) {
        target = field.closest('.role-row').querySelector('select');
        message = '请选择支持温度设置的模型。';
      }
    }
    if (target.matches(':disabled') || target.closest('[inert]') || !target.checkVisibility()) {
      target = $('settings-panel-heading');
      message = `「${entry.title}」当前不可编辑。`;
    }
    guidance.textContent = message;
    guidance.hidden = !message;
    located = target;
    target.classList.add('settings-located');
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'center', behavior: 'instant'});
  }

  function filter() {
    const query = normalize(search.value);
    const terms = query.split(/\s+/);
    for (const button of buttons) {
      const content = `${button.textContent} ${button.dataset.keywords}`.toLowerCase();
      button.hidden = !terms.every(term => content.includes(term));
    }
    for (const group of nav.children) group.hidden = !group.querySelector('button:not([hidden])');
    const categoryMatch = buttons.some(button => normalize(categoryName(button)) === query);
    const found = query && !categoryMatch ? fieldMatches(query, terms) : [];
    matches.replaceChildren();
    for (const entry of found.slice(0, 8)) {
      const button = text(matches, 'button', '', 'settings-field-match');
      button.type = 'button';
      button.dataset.settingField = entry.field.id || entry.field.name;
      text(button, 'span', entry.title);
      text(button, 'small', entry.caption, 'hint');
      button.onclick = () => locate(entry);
    }
    results.hidden = !found.length;
    $('settings-field-more').hidden = found.length <= 8;
    $('settings-search-empty').hidden = Boolean(found.length) || buttons.some(button => !button.hidden);
  }
  function clearSearch() {
    if (!search.value) return;
    search.value = '';
    filter();
  }
  search.addEventListener('input', filter);
  search.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && search.value) {
      event.preventDefault();
      clearSearch();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      (matches.querySelector('button') || buttons.find(button => !button.hidden))?.click();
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
  const chart = $('profile-activity-days'), picker = $('profile-day-picker'), section = $('profile-day-section');
  const list = $('profile-day-list'), count = $('profile-day-count'), status = $('profile-day-status');
  const more = $('profile-day-more'), retry = $('profile-day-retry');
  const utcTime = new Intl.DateTimeFormat('zh-CN', {timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  let controller, activityScope, dayView;

  function identity(value, missing = '暂时无法读取个人资料。') {
    AccountMenu.draw(face, value?.name, value?.avatar);
    $('profile-display-name').textContent = value?.name || '本机用户';
    identityStatus.textContent = value ? '资料仅在本机工作区显示' : missing;
    edit.disabled = !value;
  }
  function resetDay() {
    dayView?.read?.abort();
    dayView = null;
    list.replaceChildren();
    count.textContent = status.textContent = '';
    section.hidden = more.hidden = retry.hidden = true;
  }
  function chooseDay(day) {
    if (!activityScope || !AnalysisMode.current(activityScope) ||
        ![...picker.options].some(option => option.value === day) || day === dayView?.day) return;
    resetDay();
    picker.value = day;
    for (const button of chart.querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.dataset.day === day));
    AnalysisMode.write('profile-day', day || null, activityScope);
    if (!day) return;
    $('profile-day-heading').textContent = `${day} 的任务`;
    section.hidden = false;
    dayView = {day, scope: activityScope, ids: new Set(), before: null};
    loadDay(dayView);
  }

  async function loadDay(view) {
    if (view !== dayView || view.read || !AnalysisMode.current(view.scope)) return;
    const request = new AbortController();
    const current = () => view === dayView && AnalysisMode.current(view.scope);
    view.read = request;
    const trigger = document.activeElement;
    more.disabled = retry.disabled = true;
    status.textContent = '正在读取当日任务…';
    const query = new URLSearchParams({day: view.day, mode: view.scope.mode, limit: '10'});
    if (view.before) query.set('before', view.before);
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
      const page = await api('tasks/records?' + query, 'GET', undefined, signal, view.scope);
      if (!current()) return;
      const rows = [];
      for (const task of page.items) {
        if (taskMode(task) !== view.scope.mode || view.ids.has(task.id)) continue;
        view.ids.add(task.id);
        const row = recordRow(task);
        row.querySelector('.when').textContent = utcTime.format(new Date(task.status.timestamp)) + ' UTC';
        row.onclick = () => {
          if (current() && window.DesktopRecords.useRange(view.scope.mode)) window.DesktopRecords.openDetail(task);
        };
        rows.push(row);
      }
      list.append(...rows);
      view.before = page.next_before;
      more.hidden = !view.before;
      retry.hidden = true;
      count.textContent = `共 ${page.counts.all} 条 · 已载入 ${view.ids.size} 条`;
      status.textContent = view.ids.size ? '' : '当天暂无任务记录。';
      if ([more, retry].includes(trigger) && [trigger, document.body].includes(document.activeElement))
        rows[0]?.focus({preventScroll: true});
    } catch (_) {
      if (!current()) return;
      status.textContent = '当日任务读取失败，可重试。';
      retry.hidden = false;
    } finally {
      if (current()) {
        view.read = null;
        more.disabled = retry.disabled = false;
      }
    }
  }

  function render(value, scope) {
    const days = value.days;
    const counts = days.map(day => day.count);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const peak = Math.max(...counts, 1);
    $('profile-task-total').textContent = total;
    $('profile-task-completed').textContent = value.completed;
    $('profile-task-running').textContent = value.running;
    $('profile-task-days').textContent = counts.filter(Boolean).length;
    picker.replaceChildren(new Option('选择日期', ''), ...days.map(day => new Option(`${day.date} · ${day.count} 条`, day.date)));
    chart.replaceChildren(...days.map(day => {
      const label = `${day.date} · ${day.count} 个任务`;
      const bar = document.createElement('li');
      bar.title = label;
      if (day.count) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.day = day.date;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-controls', section.id);
        button.style.setProperty('--activity-height', `${Math.round(100 * day.count / peak)}%`);
        button.onclick = () => chooseDay(day.date);
        bar.append(button);
      } else bar.setAttribute('aria-hidden', 'true');
      return bar;
    }));
    for (const [id, day] of [['profile-activity-start', days[0]], ['profile-activity-end', days.at(-1)]]) {
      $(id).dateTime = day.date;
      $(id).textContent = day.date;
    }
    $('profile-timeline').hidden = !total;
    content.hidden = false;
    activityStatus.textContent = total ? '' : '这段时间暂无任务记录。';
    activityScope = scope;
    const saved = AnalysisMode.read('profile-day', scope);
    if (total && saved) chooseDay(saved);
  }
  function view(visible) {
    window.MagicCalendar.view(visible);
    controller?.abort();
    activityScope = null;
    resetDay();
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
      .then(value => { if (current()) render(value, scope); })
      .catch(() => { if (current()) activityStatus.textContent = '任务活动读取失败，重新打开此页可重试。'; });
  }
  edit.onclick = AccountMenu.showProfileEditor;
  picker.onchange = () => chooseDay(picker.value);
  more.onclick = retry.onclick = () => { if (dayView) loadDay(dayView); };
  return {view, identity};
})();
