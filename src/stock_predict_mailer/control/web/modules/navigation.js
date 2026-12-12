/* The rail uses the existing workbench and workflow state. The URL identifies the visible page. */
window.ConsoleNavigation = (() => {
  const rail = $('sidebar'), drawer = $('sidebar-toggle'), main = $('main-content');
  const sessions = $('session-menu'), summary = sessions.querySelector('summary');
  const tooltip = $('rail-tooltip'), narrow = matchMedia('(max-width: 640px)');
  const pages = new Set(['analysis', 'knowledge', 'records', 'tools', 'settings', 'profile', 'personalization', 'overview']);
  const accountPages = {settings: 'account-settings', profile: 'account-personal',
    personalization: 'account-personalization', overview: 'account-guide'};
  const personalLinks = [...$('personalization-nav').querySelectorAll('[data-personalization-link]')];
  const personalPanels = new Map([...$('appearance').querySelectorAll('[data-personalization-panel]')]
    .map(panel => [panel.dataset.personalizationPanel, panel]));
  const defaultPersonalPanel = personalLinks[0].dataset.personalizationLink;
  const surfaces = {'workflow-chat': 'chat', 'workflow-catalog': 'directory', 'workflow-canvas': 'canvas'};
  const workflowRoutes = {chat: 'workflow-chat', directory: 'workflow-catalog', canvas: 'workflow-canvas'};
  const modes = {standard: 'hall', professional: 'focus', legacy: 'legacy'};
  const settingsSections = new Set(['models', 'roles', 'memory', 'experts']);
  const taskPath = /^(task|legacy-task)\/([A-Za-z0-9_-]{1,64})$/;
  const documentPath = /^document\/(local|private)\/(default|[a-f0-9]{32})\/([a-f0-9]{32})$/;
  let ready = false, applying = false, route, routeHash, routeResource, tipAnchor;

  function hideTooltip() {
    tipAnchor = null;
    if (tooltip.matches(':popover-open')) tooltip.hidePopover();
  }
  function placePopup(popup, anchor, align) {
    const viewport = window.visualViewport;
    const {width, height, offsetLeft = 0, offsetTop = 0} = viewport || {width: innerWidth, height: innerHeight};
    const rect = anchor.getBoundingClientRect(), gap = 8;
    const x = Math.max(offsetLeft + gap, rect.right + gap);
    popup.style.maxWidth = `${Math.max(0, offsetLeft + width - x - gap)}px`;
    popup.style.maxHeight = `${Math.max(0, height - 2 * gap)}px`;
    const y = align === 'end' ? rect.bottom - popup.offsetHeight : rect.top + (rect.height - popup.offsetHeight) / 2;
    popup.style.left = `${x}px`;
    popup.style.top = `${Math.max(offsetTop + gap, Math.min(y, offsetTop + height - popup.offsetHeight - gap))}px`;
  }
  function showTooltip(anchor) {
    const label = anchor.dataset.railLabel || anchor.getAttribute('aria-label');
    if (narrow.matches || !label || anchor === summary && sessions.open || anchor.getAttribute('aria-expanded') === 'true') return;
    tipAnchor = anchor;
    tooltip.textContent = label;
    if (!tooltip.matches(':popover-open')) tooltip.showPopover();
    placePopup(tooltip, anchor);
  }
  for (const button of rail.querySelectorAll('.rail-button')) {
    button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') showTooltip(button); });
    button.addEventListener('pointerleave', () => { if (tipAnchor === button) hideTooltip(); });
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) showTooltip(button); });
    button.addEventListener('blur', () => { if (tipAnchor === button) hideTooltip(); });
  }
  rail.addEventListener('click', hideTooltip);
  rail.addEventListener('scroll', hideTooltip);
  function updatePopupPosition() {
    if (tipAnchor) placePopup(tooltip, tipAnchor);
    if (sessions.open) rail.style.setProperty('--rail-session-top', `${summary.getBoundingClientRect().top}px`);
  }
  window.addEventListener('resize', updatePopupPosition);
  window.visualViewport?.addEventListener('resize', updatePopupPosition);
  window.visualViewport?.addEventListener('scroll', updatePopupPosition);
  sessions.addEventListener('toggle', () => {
    updatePopupPosition();
    if (sessions.open) AccountMenu.close();
  });

  const drawerOpen = () => document.body.classList.contains('sidebar-open');
  function focusEntry(entry) {
    (narrow.matches && !drawerOpen() ? drawer : entry).focus({preventScroll: true});
  }
  function setDrawer(open, restore = false) {
    const visible = narrow.matches && open;
    document.body.classList.toggle('sidebar-open', visible);
    main.inert = visible;
    $('report-inspector').inert = visible;
    rail.inert = narrow.matches && !visible;
    drawer.setAttribute('aria-expanded', String(visible));
    drawer.setAttribute('aria-label', visible ? '关闭导航' : '打开导航');
    if (!visible) {
      sessions.open = false;
      AccountMenu.close();
      hideTooltip();
      if (restore && narrow.matches) drawer.focus({preventScroll: true});
    }
  }
  drawer.onclick = () => {
    const open = !drawerOpen();
    setDrawer(open, !open);
    if (open) (rail.querySelector('.rail-button[aria-current="page"], .account-page-active') || $('new-analysis')).focus();
  };
  $('rail-backdrop').onclick = () => setDrawer(false, true);
  narrow.addEventListener('change', () => setDrawer(false, rail.contains(document.activeElement)));
  document.addEventListener('keydown', event => {
    if (event.key === 'Tab' && drawerOpen() && !document.querySelector('dialog[open], #account-menu:popover-open')) {
      const controls = [drawer, ...rail.querySelectorAll('button, summary, input, select, a[href]')].filter(control =>
        control.tabIndex >= 0 && !control.disabled && control.checkVisibility() &&
        (!control.closest('details') || control.matches('summary') || control.closest('details').open));
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0]).focus();
      }
      return;
    }
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (sessions.open || drawerOpen() || tipAnchor) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (sessions.open) { sessions.open = false; focusEntry(summary); }
      else if (drawerOpen()) setDrawer(false, true);
      hideTooltip();
    }
  }, true);

  function syncSelection() {
    const id = {
      'workflow-chat': 'workflow-chat-nav',
      'workflow-catalog': 'workflow-canvas-nav',
      'workflow-canvas': 'workflow-canvas-nav'
    }[route] || accountPages[route];
    const selected = id ? $(id) : rail.querySelector(`[data-view="${route}"]`);
    for (const item of rail.querySelectorAll('[data-view], #workflow-chat-nav, #workflow-canvas-nav, #account-menu [role="menuitem"]')) {
      if (item === selected) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    $('account-toggle').classList.toggle('account-page-active', Object.hasOwn(accountPages, route));
  }
  function commit(value, replace = false, panel = null, resource = '', guideContext = null) {
    const hasSection = value === 'personalization' && panel !== defaultPersonalPanel ||
      value === 'settings' && settingsSections.has(panel) || value === 'overview' && panel !== 'start';
    const section = resource ? '/' + resource : hasSection && panel ? '/' + panel : '';
    const nextHash = '#' + value + section, {mode:analysisMode, workspace, owner} = AnalysisMode.capture();
    const prior = history.state;
    const changed = location.hash !== nextHash || prior?.analysisMode !== analysisMode;
    const state = {analysisMode, panel, workspace, owner};
    if (guideContext) state.guide = guideContext;
    if (replace || !changed && panel !== history.state?.panel) history.replaceState(state, '', nextHash);
    else if (changed) history.pushState(state, '', nextHash);
    route = value;
    routeHash = nextHash;
    routeResource = resource;
    syncSelection();
  }
  function focusPage(value) {
    const target = {
      'workflow-chat': $('workflow-chat-thread'),
      'workflow-catalog': document.querySelector('.workflow-catalog'),
      settings: $('settings-heading'),
      profile: $('profile-heading'),
      personalization: $('personalization-heading'),
      overview: $('guide-heading')
    }[value] || main;
    target?.focus({preventScroll: true});
  }
  function showPersonalPanel(id) {
    for (const link of personalLinks) {
      if (link.dataset.personalizationLink === id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    for (const [key, panel] of personalPanels) panel.hidden = key !== id;
  }
  function navigate(value, {analysisMode, panel, resource = '', replace = false, focus = false, guideContext} = {}) {
    if (value === 'memory') { value = 'settings'; panel = 'memory'; }
    if (value === 'settings' && panel === 'appearance') value = 'personalization';
    if (!pages.has(value) && !Object.hasOwn(surfaces, value)) return;
    const task = value === 'records' && taskPath.test(resource);
    const source = value === 'knowledge' && documentPath.exec(resource);
    const surface = surfaces[value], nextMode = surface ? 'professional' : task || source ? undefined : analysisMode;
    let activePanel = null;
    if (value === 'settings') activePanel = window.SettingsNavigation.resolve(panel);
    if (value === 'personalization') activePanel = personalPanels.has(panel) ? panel : defaultPersonalPanel;
    if (value === 'overview') activePanel = window.ConsoleGuide.resolve(panel);
    if (!replace && route === 'overview' && routeHash === location.hash &&
        (value !== 'overview' || activePanel !== history.state?.panel || nextMode && nextMode !== AnalysisMode.active())) {
      window.ConsoleGuide.saveReadingContext();
    }
    const shouldFocus = focus || drawerOpen();
    applying = true;
    try {
      setDrawer(false);
      if (Object.hasOwn(modes, nextMode) && nextMode !== AnalysisMode.active()) {
        window.DesktopWorkbench.setMode(modes[nextMode]);
      }
      if (value === 'analysis' || surface) window.WorkflowChat?.navigate(surface || 'canvas');
      commit(value, replace, activePanel, task || source ? resource : '', guideContext);
      if (value === 'overview') window.ConsoleGuide.showChapter(activePanel);
      showView(surface ? 'analysis' : value);
      if (value === 'overview' && guideContext !== undefined) window.ConsoleGuide.restoreReadingContext(guideContext);
      if (value === 'settings') showPanel(activePanel);
      if (value === 'personalization') showPersonalPanel(activePanel);
      window.WorkflowChat?.syncView();
      if (shouldFocus) focusPage(value);
      if (source) {
        const [, scope, library, id] = source, destination = routeHash;
        window.KnowledgeUI?.openLinkedDocument({scope, library, id}, () => routeHash === destination && location.hash === destination);
      } else if (value === 'knowledge') window.KnowledgeUI?.closeLinkedDocument();
    } finally { applying = false; }
  }
  function viewChanged(name) {
    if (applying || !ready) return;
    const shouldFocus = drawerOpen();
    setDrawer(false);
    if (name === 'analysis') window.WorkflowChat?.navigate('canvas');
    const panel = name === 'personalization' ? defaultPersonalPanel : name === 'overview' ? 'start' : null;
    if (name === 'personalization') showPersonalPanel(panel);
    if (name === 'overview') window.ConsoleGuide.showChapter(panel);
    if (name === 'knowledge') window.KnowledgeUI?.closeLinkedDocument();
    commit(name, false, panel);
    if (shouldFocus) focusPage(name);
  }
  function restore() {
    const hash = location.hash.slice(1);
    const alias = {mcp: 'tools', models: 'settings', collab: 'settings', appearance: 'personalization'};
    const personal = /^personalization(?:\/([^/]+))?$/.exec(hash);
    const guide = /^overview(?:\/([^/]+))?$/.exec(hash);
    const section = hash.startsWith('settings/') && hash.slice('settings/'.length);
    const [base] = hash.split('/');
    const suffix = hash.slice(base.length + 1);
    const linked = base === 'records' && taskPath.test(suffix) || base === 'knowledge' && documentPath.test(suffix);
    const saved = history.state;
    const {workspace, owner} = AnalysisMode.capture();
    const state = !saved?.workspace || saved.workspace === workspace && saved.owner === owner ? saved : null;
    const initial = !hash && AnalysisMode.active() === 'professional' ? workflowRoutes[window.WorkflowChat?.surface()] : null;
    const value = linked ? base : personal ? 'personalization' : guide ? 'overview' : settingsSections.has(section) ? 'settings' :
      Object.hasOwn(alias, hash) ? alias[hash] : hash === 'memory' ? 'memory' :
      pages.has(hash) || Object.hasOwn(surfaces, hash) ? hash : initial;
    if (hash && !value) return location.replace('/404');
    const panel = personal ? personal[1] : guide ? guide[1] : settingsSections.has(section) ? section :
      {models: 'models', collab: 'settings'}[hash] || state?.panel;
    ready = true;
    navigate(value || 'analysis', {analysisMode: !hash ? undefined : state?.analysisMode, panel, resource: linked ? suffix : '',
      replace: true, guideContext: value === 'overview' ? state?.guide ?? null : undefined});
  }
  function historyChanged() {
    if (ready && (location.hash !== routeHash || history.state?.analysisMode !== AnalysisMode.active())) restore();
  }
  window.addEventListener('popstate', historyChanged);
  window.addEventListener('hashchange', historyChanged);
  for (const link of personalLinks) link.addEventListener('click', event => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const panel = link.dataset.personalizationLink;
    navigate('personalization', {panel});
    personalPanels.get(panel)?.querySelector('[tabindex="-1"]')?.focus();
  });
  rail.querySelectorAll('[data-view]').forEach(item => { item.onclick = () => navigate(item.dataset.view); });
  $('workflow-chat-nav').onclick = () => navigate('workflow-chat');
  $('workflow-canvas-nav').onclick = () => navigate('workflow-catalog');
  for (const control of $('rail-modes').querySelectorAll('[data-desktop-mode]')) {
    control.onclick = () => {
      const mode = control.dataset.desktopMode === 'focus' ? 'professional' : 'standard';
      const onAnalysis = document.body.dataset.view === 'analysis';
      if (mode === AnalysisMode.active()) { if (drawerOpen()) setDrawer(false, true); return; }
      const value = onAnalysis && mode === 'professional' ? workflowRoutes[window.WorkflowChat.surface()] :
        onAnalysis ? 'analysis' : route || 'analysis';
      navigate(value, {analysisMode: mode, panel: value === 'personalization' || value === 'overview' ? history.state?.panel : undefined});
    };
  }
  setDrawer(false);
  return {navigate, restore, viewChanged, placePopup, focusEntry, hideTooltip,
    recordRoute() {
      const task = route === 'records' && taskPath.exec(routeResource);
      return task ? {id: task[2], legacy: task[1] === 'legacy-task'} : null;
    },
    recordChanged(id, legacy = false, replace = false) {
      const resource = id ? `${legacy ? 'legacy-task' : 'task'}/${id}` : '';
      if (resource && !taskPath.test(resource)) return;
      if (route === 'records') commit('records', replace, null, resource);
      else navigate('records', {resource, replace});
    },
    documentChanged(resource = '', replace = false) {
      if (route === 'knowledge' && (!resource || documentPath.test(resource))) commit('knowledge', replace, null, resource);
    },
    modeChanged() {
      if (!applying && ready && Object.hasOwn(surfaces, route) && AnalysisMode.active() !== 'professional') {
        commit('analysis', true);
      }
    },
    identityChanged() {
      if (!ready) return;
      const surface = AnalysisMode.active() === 'professional' ? workflowRoutes[window.WorkflowChat?.surface()] : 'analysis';
      const page = route === 'analysis' || Object.hasOwn(surfaces, route) ? surface || 'analysis' : route;
      navigate(page, {replace:true, panel: page === 'personalization' || page === 'overview' ? history.state?.panel : undefined});
    },
    workflowChanged(surface) { if (!applying && ready) commit(workflowRoutes[surface]); },
    panelChanged(panel) {
      if (!applying && route === 'settings') commit('settings', false, panel);
    }
  };
})();
