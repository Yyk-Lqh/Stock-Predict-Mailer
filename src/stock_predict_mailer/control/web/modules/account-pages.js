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
