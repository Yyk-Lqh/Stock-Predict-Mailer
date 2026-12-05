/* Run with gstack on browser_console_fixture.py --port 8948, then again after reload. */
(() => {
  const preferences = ['blue-gradient', 'lavender-grid', 'yellow-glow', 'purple-grid', 'candy-stripes', 'mist-type',
    'ocean-glow', 'rose-glow', 'lime-mint', 'pastel-cloud', 'blue-sky', 'pool-drift'];
  const newThemes = ['flame-wave', 'aurora-wash', 'ice-grid'];
  const count = preferences.length + newThemes.length + 3;
  const last = preferences.at(-1);
  const checkpoint = 'theme-gallery-reload';
  const root = document.documentElement;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const find = mode => document.querySelector(`[data-theme-choice="${mode}"]`);
  const picture = mode => `/theme-${mode}.png`;
  const pool = document.querySelector('.pool-background');
  const animated = document.querySelector('.animated-theme-background');
  const motion = $('theme-motion');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    } else if (newThemes.includes(mode)) {
      assert(animated.checkVisibility() && !pool.checkVisibility(), 'Wrong animation layer is visible');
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
    assert(location.hash === '#personalization' && $('appearance').checkVisibility() &&
      $('appearance').querySelectorAll('[data-theme-choice]').length === count, 'Independent theme gallery is missing cards');
    const link = $('personalization-nav').querySelector('[data-personalization-link="themes"]');
    const panel = $('appearance').querySelector('[data-personalization-panel="themes"]');
    assert(link.getAttribute('aria-current') === 'page' && panel.checkVisibility(), 'The theme category is not selected');
    const navBounds = $('personalization-nav').getBoundingClientRect(), panelBounds = panel.getBoundingClientRect();
    assert(innerWidth > 760 ? navBounds.right <= panelBounds.left : navBounds.bottom <= panelBounds.top,
      'Personalization navigation overlaps its content');
    link.click();
    assert(document.activeElement === $('personalization-themes') && location.hash === '#personalization',
      'The selected category did not focus its content');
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
    if (!reduced) {
      const frame = poolFrame().transform;
      const poses = actorStyles().map(style => style.transform);
      await new Promise(resolve => setTimeout(resolve, 500));
      assert(poolFrame().animationName === 'pool-drift' && poolFrame().transform !== frame, 'Pool image must drift');
      assert(new Set(actorStyles().map(style => style.animationName)).size === 3 &&
        actorStyles().every((style, index) => style.transform !== poses[index]), 'Each pool character must move independently');
      const runningLayers = () => [poolFrame(), getComputedStyle(pool, '::after'), ...actorStyles()];
      motion.click();
      assert(runningLayers().every(style => style.animationPlayState === 'paused'), 'Pause must stop water and characters');
      motion.click();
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
    for (const mode of newThemes) {
      const card = find(mode).closest('.theme-option');
      const preview = card.querySelector('.theme-preview');
      assert(getComputedStyle(preview).backgroundImage !== 'none', 'New card has no preview: ' + mode);
      card.querySelector('strong').click();
      check(mode);
      assert(localStorage.getItem(THEME_KEY) === mode, 'Animated theme choice was not persisted');
      const flameStrips = [...animated.querySelectorAll('.flame-strip')].map(layer => getComputedStyle(layer));
      const embers = [...animated.querySelectorAll('.flame-embers span')].map(layer => getComputedStyle(layer));
      const layers = mode === 'flame-wave' ? flameStrips : [getComputedStyle(animated, '::before')];
      assert(layers.every(layer => layer.backgroundImage !== 'none'), 'New theme paints no background: ' + mode);
      if (mode === 'flame-wave') {
        const source = layers[0].backgroundImage.match(/url\("(data:image\/webp;base64,[^"]+)"\)/)?.[1];
        assert(source && getComputedStyle(preview).backgroundImage.includes(source), 'Flames must use the supplied artwork');
        assert(layers.length === 4 && embers.length === 6, 'Flame artwork needs its independent flame and ember layers');
        const image = new Image();
        image.src = source;
        await image.decode();
        assert(image.naturalWidth === 892 && image.naturalHeight === 478, 'Flame artwork did not decode');
      }
      if (reduced) {
        assert([...layers, ...embers].every(layer => layer.animationName === 'none') && !motion.checkVisibility(),
          'Reduced motion must display a static scene');
        continue;
      }
      const poses = layers.map(layer => layer.transform);
      const activeLayers = mode === 'flame-wave' ? [...layers, ...embers] : layers;
      const emberPoses = embers.map(layer => layer.transform);
      await new Promise(resolve => setTimeout(resolve, 300));
      assert(layers.every((layer, index) => layer.transform !== poses[index]), 'Background must animate: ' + mode);
      if (mode === 'flame-wave') {
        assert(new Set(layers.map(layer => layer.animationDuration)).size === layers.length &&
          embers.some((layer, index) => layer.transform !== emberPoses[index]), 'Flames must flicker independently and lift embers');
      } else {
        assert(!animated.querySelector('.flame-scene').checkVisibility(), 'Flame scene must be hidden on other themes');
      }
      motion.click();
      assert(activeLayers.every(layer => layer.animationPlayState === 'paused'), 'New theme did not pause');
      motion.click();
      assert(activeLayers.every(layer => layer.animationPlayState === 'running'), 'New theme did not resume');
    }
    const transparent = panel => getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)';
    const toolsPage = document.querySelector('[data-view-pane="tools"]');
    const plugins = toolsPage.querySelector('[data-tools-tab="plugin"]');
    for (const mode of ['lavender-grid', 'ocean-glow', 'ice-grid', last]) {
      ConsoleNavigation.navigate('personalization');
      find(mode).click();
      document.querySelector('.rail-button[data-view="tools"]').click();
      plugins.click();
      check(mode);
      assert(toolsPage.checkVisibility() && plugins.getAttribute('aria-selected') === 'true', 'Plugins tab did not open');
      assert(transparent(toolsPage), `Plugins page masks the theme: ${mode}`);
    }
    const canvas = $('desktop-workflow-canvas');
    const canvasLayers = [canvas, canvas.closest('.desktop-flow-layout'), $('desktop-focus')];
    for (const mode of ['lavender-grid', 'ocean-glow', 'ice-grid', last]) {
      ConsoleNavigation.navigate('personalization');
      find(mode).click();
      ConsoleNavigation.navigate('workflow-canvas');
      check(mode);
      assert(location.hash === '#workflow-canvas' && canvas.checkVisibility(), 'Professional canvas did not open');
      assert(canvasLayers.every(transparent), `Workflow canvas masks the theme: ${mode}`);
      assert(getComputedStyle(canvas).backgroundImage.startsWith('radial-gradient'), 'Workflow canvas lost its dot grid');
    }
    const knowledgeLayout = document.querySelector('.knowledge-dify-layout');
    const checkKnowledge = mode => {
      ConsoleNavigation.navigate('personalization');
      find(mode).click();
      document.querySelector('.rail-button[data-view="knowledge"]').click();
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
    checkKnowledge('ice-grid');
    checkKnowledge(last);
    ConsoleNavigation.navigate('analysis', {analysisMode: 'standard'});
    assert(pool.checkVisibility() && waterArtwork() && actors.every(actor => actor.checkVisibility()), 'Missing workbench background');
    ConsoleNavigation.navigate('personalization');
    sessionStorage.setItem(checkpoint, '1');
    window.themeGalleryQA = {stage: 'reload'};
  })().catch(error => { window.themeGalleryQA = {stage: 'failed', error: error.stack}; });
})();
