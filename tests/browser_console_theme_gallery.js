/* Run with gstack on browser_console_fixture.py --port 8948, then again after reload. */
(() => {
  const preferences = ['blue-gradient', 'lavender-grid', 'yellow-glow', 'purple-grid', 'candy-stripes', 'mist-type',
    'ocean-glow', 'rose-glow', 'lime-mint', 'pastel-cloud', 'blue-sky', 'pool-drift'];
  const count = preferences.length + 5;
  const last = preferences.at(-1);
  const checkpoint = 'theme-gallery-reload';
  const root = document.documentElement;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const find = mode => document.querySelector(`[data-theme-choice="${mode}"]`);
  const picture = mode => `/theme-${mode}.png`;
  const pool = document.querySelector('.pool-background');
  const poolFrame = () => getComputedStyle(pool, '::before');
  const actors = Array.from(pool.querySelectorAll('.pool-character'));
  const actorStyles = () => actors.map(actor => getComputedStyle(actor));
  const waterArtwork = () => poolFrame().backgroundImage.match(/url\("(data:image\/webp;base64,[^"]+)"\)/)?.[1];
  const check = mode => {
    assert(root.dataset.theme === (mode === 'ocean-glow' ? 'dark' : 'light') && root.dataset.themeMode === mode,
      `Incorrect resolved theme: ${mode}`);
    assert(find(mode)?.checked && find(mode).closest('.theme-option').classList.contains('is-selected'), 'Selected card mismatch');
    if (mode === last) {
      assert(pool.checkVisibility() && waterArtwork() && actors.length === 3, 'Missing layered pool background');
    } else {
      assert(getComputedStyle(document.body).backgroundImage.includes(picture(mode)), 'Missing page background');
    }
  };
  window.themeGalleryQA = {stage: 'starting'};
  (async () => {
    assert(location.origin === 'http://127.0.0.1:8948', 'Use the isolated theme gallery fixture');
    const account = document.getElementById('account-toggle');
    const drawer = document.getElementById('sidebar-toggle');
    if (drawer.checkVisibility() && drawer.getAttribute('aria-expanded') !== 'true') drawer.click();
    account.click();
    [...document.querySelectorAll('#account-menu button')].find(button => button.textContent === '个性化').click();
    assert(!$('appearance').hidden && document.querySelectorAll('[data-theme-choice]').length === count, 'Theme gallery card count changed');
    if (sessionStorage.getItem(checkpoint)) {
      check(last);
      assert(document.documentElement.scrollWidth === innerWidth, 'Theme gallery overflows its viewport');
      sessionStorage.removeItem(checkpoint);
      window.themeGalleryQA = {stage: 'passed', viewport: innerWidth, count, restored: root.dataset.themeMode};
      return;
    }
    for (const mode of preferences) {
      const asset = await fetch(picture(mode));
      assert(asset.ok && asset.headers.get('content-type') === 'image/png', `Unavailable asset: ${mode}`);
      const bitmap = await createImageBitmap(await asset.blob());
      assert(bitmap.width > 900 && bitmap.height > 400, 'Invalid image dimensions');
      bitmap.close();
      assert(getComputedStyle(find(mode).nextElementSibling).backgroundImage.includes(picture(mode)), 'Preview uses wrong image');
      const caption = find(mode).closest('.theme-option').querySelector('strong');
      caption.scrollIntoView({block: 'nearest', behavior: 'instant'});
      const bounds = caption.getBoundingClientRect();
      assert(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2) === caption,
        'The radio must not cover the theme name');
      caption.click();
      check(mode);
      assert(localStorage.getItem(THEME_KEY) === mode, 'Theme choice was not persisted');
    }
    const artwork = document.getElementById('pool-character-art').getAttribute('href');
    const water = waterArtwork();
    assert(artwork?.startsWith('data:image/webp;base64,') && water && artwork !== water, 'Pool actors need separate water artwork');
    assert(getComputedStyle(find(last).nextElementSibling).backgroundImage.includes(artwork), 'Pool thumbnail fallback is missing');
    for (const source of [artwork, water]) {
      const image = new Image();
      image.src = source;
      await image.decode();
      assert(image.naturalWidth === 1180 && image.naturalHeight === 681, 'Pool layer did not decode');
    }
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const frame = poolFrame().transform;
      const poses = actorStyles().map(style => style.transform);
      await new Promise(resolve => setTimeout(resolve, 500));
      assert(poolFrame().animationName === 'pool-drift' && poolFrame().transform !== frame, 'Pool image must drift');
      assert(new Set(actorStyles().map(style => style.animationName)).size === 3 &&
        actorStyles().every((style, index) => style.transform !== poses[index]), 'Each pool character must move independently');
      const runningLayers = () => [poolFrame(), getComputedStyle(pool, '::after'), ...actorStyles()];
      $('theme-motion').click();
      assert(runningLayers().every(style => style.animationPlayState === 'paused'), 'Pause must stop water and characters');
      $('theme-motion').click();
      assert(runningLayers().every(style => style.animationPlayState === 'running'), 'Play must resume water and characters');
      const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
      Object.defineProperty(document, 'hidden', {value: true, configurable: true});
      document.dispatchEvent(new Event('visibilitychange'));
      assert(runningLayers().every(style => style.animationPlayState === 'paused'), 'Hidden tabs must pause all layers');
      if (hidden) Object.defineProperty(document, 'hidden', hidden); else delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    } else {
      assert([poolFrame(), ...actorStyles()].every(style => style.animationName === 'none'),
        'Reduced motion must keep the water and characters static');
    }
    const knowledgeLayout = document.querySelector('.knowledge-dify-layout');
    const checkKnowledge = mode => {
      ConsoleNavigation.navigate('settings', {panel: 'appearance'});
      find(mode).click();
      document.querySelector('.rail-button[data-view="knowledge"]').click();
      const transparent = panel => getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)';
      const canvases = [knowledgeLayout, ...knowledgeLayout.querySelectorAll('.knowledge-dify-main')];
      assert(knowledgeLayout.checkVisibility() && canvases.every(transparent), 'Knowledge layout masks the theme');
      for (const [button, panel] of [['#knowledge-create-landing', '.knowledge-create-main'],
        ['#knowledge-connect-landing', '.knowledge-connect-main']]) {
        document.querySelector(button).click();
        const surface = document.querySelector(panel);
        assert(surface.checkVisibility() && transparent(surface), `Knowledge surface masks the theme: ${panel}`);
        surface.querySelector('.knowledge-step-head > button, [data-knowledge-back]').click();
      }
    };
    checkKnowledge('lavender-grid');
    checkKnowledge(last);
    ConsoleNavigation.navigate('analysis', {analysisMode: 'standard'});
    assert(pool.checkVisibility() && waterArtwork() && actors.every(actor => actor.checkVisibility()), 'Missing workbench background');
    ConsoleNavigation.navigate('settings', {panel: 'appearance'});
    sessionStorage.setItem(checkpoint, '1');
    window.themeGalleryQA = {stage: 'reload'};
  })().catch(error => { window.themeGalleryQA = {stage: 'failed', error: error.stack}; });
})();
