/* Run with gstack on a disposable browser_console_fixture.py at port 18817. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18817') throw Error('Use the isolated theme fixture');
  const root = document.documentElement;
  const toggle = $('theme-toggle');
  const sun = toggle.querySelector('[data-body="sun"]');
  const moon = toggle.querySelector('[data-body="moon"]');
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const opacity = node => Number(getComputedStyle(node).opacity);
  const check = (mode, theme) => {
    assert(root.dataset.themeMode === mode && root.dataset.theme === theme && toggle.dataset.state === theme,
      'Theme preference, document and toggle disagree');
    assert(document.querySelector('[data-theme-choice="' + mode + '"]').checked, 'Appearance option did not synchronize');
    assert(toggle.getAttribute('aria-label').includes(theme === 'light' ? '切换为深色' : '切换为浅色'), 'Wrong accessible action');
  };
  const flight = () => [sun.getAnimations()[0], moon.getAnimations()[0]];
  window.themeToggleQA = {stage: 'starting'};
  (async () => {
    if (sessionStorage.getItem('theme-toggle-reload')) {
      check('dark', 'dark');
      assert(!flight().some(Boolean) && opacity(moon) === 1 && opacity(sun) === 0, 'The stored theme did not load at rest');
      sessionStorage.removeItem('theme-toggle-reload');
      window.themeToggleQA = {stage: 'passed'};
      return;
    }
    check('light', 'light');
    const day = toggle.querySelector('[data-sky="day"]');
    const night = toggle.querySelector('[data-sky="night"]');
    const rail = toggle.closest('.site-rail');
    const surfaces = [document.body, rail, document.querySelector('.office-stage'), $('analysis-composer')];
    const colors = () => surfaces.map(node => getComputedStyle(node).backgroundColor);
    const light = colors();
    toggle.click();
    check('dark', 'dark');
    const dark = colors();
    assert(light.every((color, index) => color !== dark[index]) &&
      !document.getAnimations().some(animation => ['background-color', 'color', 'border-color']
        .includes(animation.transitionProperty)), 'Page colors should switch immediately');
    await wait(330);
    const [first, second] = flight();
    assert(first && second && first.effect.getTiming().duration === 1740, 'Sun and moon did not begin the orbit');
    assert(opacity(day) > 0 && opacity(day) < 1 && opacity(night) > 0 && opacity(night) < 1, 'Sky did not cross-fade');
    assert(colors().every((color, index) => color === dark[index]), 'Page colors continued changing during the button animation');
    toggle.click();
    check('light', 'light');
    assert(flight()[0] === first && (first.pending || first.playbackRate < 0), 'Second click did not reverse the orbit');
    await wait(650);
    assert(!flight().some(Boolean) && opacity(sun) === 1 && opacity(moon) === 0, 'Reversed flight did not settle');

    // Simulate user preferences without changing the host's desktop settings.
    Object.defineProperty(THEME_MOTION, 'matches', {value: true});
    THEME_MOTION.dispatchEvent(new MediaQueryListEvent('change', {matches: true, media: THEME_MOTION.media}));
    Object.defineProperty(SYSTEM_THEME, 'matches', {value: false, configurable: true});
    const system = document.querySelector('[data-theme-choice="system"]');
    system.click();
    check('system', 'light');
    Object.defineProperty(SYSTEM_THEME, 'matches', {value: true});
    SYSTEM_THEME.dispatchEvent(new Event('change'));
    check('system', 'dark');
    toggle.click();
    check('light', 'light');
    SYSTEM_THEME.dispatchEvent(new Event('change'));
    check('light', 'light');
    toggle.click();
    check('dark', 'dark');
    assert(!flight().some(Boolean), 'Reduced motion started a theme flight');
    assert(localStorage.getItem(THEME_KEY) === 'dark', 'Fixed theme was not persisted');
    sessionStorage.setItem('theme-toggle-reload', 'true');
    window.themeToggleQA = {stage: 'reload'};
  })().catch(error => { window.themeToggleQA = {stage: 'failed', error: error.message, stack: error.stack}; });
  return 'Theme toggle checks started';
})();
