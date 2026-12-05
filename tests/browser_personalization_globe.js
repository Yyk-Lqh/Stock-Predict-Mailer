/* Run with gstack /browse on the disposable browser_console_fixture.py. */
(() => {
  const route = '#personalization/globe';
  const checkpoint = 'personalization-globe-reload';
  const panel = document.querySelector('[data-personalization-panel="globe"]');
  const link = document.querySelector('[data-personalization-link="globe"]');
  const spin = document.getElementById('globe-spin');
  const reset = document.getElementById('globe-reset');
  const featuredCities = [
    ['beijing', '北京'], ['macau', '澳门'], ['hong-kong', '香港'],
    ['guangzhou', '广州'], ['shanghai', '上海'],
  ];
  const fallback = new URLSearchParams(location.search).has('globe-fallback');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const wait = async (condition, message) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (condition()) return;
      await delay(50);
    }
    throw new Error(message);
  };

  function checkPanel() {
    assert(location.hash === route && panel.checkVisibility() && link.getAttribute('aria-current') === 'page',
      'The selected globe route, panel and navigation entry must agree');
    const canvas = document.getElementById('globe-canvas');
    const rect = canvas.getBoundingClientRect();
    assert(canvas.checkVisibility() && canvas.tabIndex >= 0 && rect.width > 180 && rect.height > 180,
      'The globe canvas must be visible and keyboard accessible');
    assert(panel.contains(spin) && panel.contains(reset) && document.documentElement.scrollWidth === innerWidth,
      'The globe controls must remain within the page at this width');
    for (const [id, name] of featuredCities) {
      assert(panel.querySelector(`[data-globe-city="${id}"]`)?.textContent === name, `City shortcut is missing: ${name}`);
    }
    assert(panel.querySelectorAll('[data-globe-city]').length === 9 + featuredCities.length &&
      panel.querySelectorAll('[data-globe-route]').length === 2, 'The cities and route arcs are incomplete');
  }

  function observeCanvas() {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 48;
    const context = sample.getContext('2d', {willReadFrequently: true});
    const undo = [];
    const backends = new Set();
    let fingerprint = 0, frames = 0, queued = false;
    function didDraw(canvas, backend) {
      if (!panel.contains(canvas)) return;
      backends.add(backend);
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (!canvas.width || !canvas.height) return;
        context.clearRect(0, 0, 48, 48);
        context.drawImage(canvas, 0, 0, 48, 48);
        const pixels = context.getImageData(0, 0, 48, 48).data;
        let hash = 2166136261, opaque = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] > 100) opaque++;
          for (let channel = 0; channel < 4; channel++) hash = Math.imul(hash ^ pixels[i + channel], 16777619);
        }
        if (opaque > 100) fingerprint = hash;
        frames++;
      });
    }
    for (const [type, methods] of [
      [window.WebGLRenderingContext, ['drawArrays', 'drawElements']],
      [window.WebGL2RenderingContext, ['drawArrays', 'drawElements']],
      [window.CanvasRenderingContext2D, ['putImageData', 'fillRect', 'drawImage', 'fill', 'stroke']]
    ]) {
      for (const name of methods) {
        const original = type?.prototype?.[name];
        if (!original) continue;
        type.prototype[name] = function (...args) {
          const result = original.apply(this, args);
          didDraw(this.canvas, type === window.CanvasRenderingContext2D ? '2d' : 'webgl');
          return result;
        };
        undo.push(() => { type.prototype[name] = original; });
      }
    }
    if (fallback) {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
        return kind.includes('webgl') ? null : original.call(this, kind, ...options);
      };
      undo.push(() => { HTMLCanvasElement.prototype.getContext = original; });
    }
    return {fingerprint: () => fingerprint, frames: () => frames, backends, stop: () => undo.forEach(restore => restore())};
  }

  function drag(canvas) {
    // Synthetic PointerEvents do not register an active browser pointer for capture.
    // Replace only the capture calls while driving the real pointer event listeners.
    const capture = Object.getOwnPropertyDescriptor(canvas, 'setPointerCapture');
    Object.defineProperty(canvas, 'setPointerCapture', {configurable: true, value() {}});
    try {
      const rect = canvas.getBoundingClientRect();
      const event = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerType: 'mouse', pointerId: 81, isPrimary: true, button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: rect.left + rect.width / 2 + x, clientY: rect.top + rect.height / 2 + y
      }));
      event('pointerdown', 0, 0);
      event('pointermove', 54, 19);
      event('pointermove', 105, 47);
      event('pointerup', 105, 47);
    } finally {
      if (capture) Object.defineProperty(canvas, 'setPointerCapture', capture);
      else delete canvas.setPointerCapture;
    }
  }

  window.personalizationGlobeQA = {stage: 'starting'};
  (async () => {
    assert(panel && link && spin && reset, 'Globe navigation and controls were not rendered');
    const backend = sessionStorage.getItem(checkpoint);
    if (backend) {
      checkPanel();
      sessionStorage.removeItem(checkpoint);
      window.personalizationGlobeQA = {stage: 'passed', route: location.hash, width: innerWidth, backend};
      return;
    }

    const trace = observeCanvas();
    try {
      const drawer = document.getElementById('sidebar-toggle');
      if (drawer.checkVisibility() && drawer.getAttribute('aria-expanded') !== 'true') drawer.click();
      document.getElementById('account-toggle').click();
      document.getElementById('account-personalization').click();
      assert(location.hash === '#personalization', 'The avatar menu must still open the theme category first');
      link.click();
      await wait(() => document.getElementById('globe-canvas')?.checkVisibility(), 'Globe canvas did not open');
      checkPanel();
      assert(document.activeElement === document.getElementById('personalization-globe'),
        'Navigating to the globe did not focus its heading');
      await wait(trace.fingerprint, 'The globe did not render visible pixels');
      if (fallback) assert(trace.backends.has('2d') && !trace.backends.has('webgl'), 'The WebGL fallback did not render in Canvas 2D');

      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) assert(!spin.checked, 'Auto-rotation must be off when reduced motion is preferred');
      if (!spin.checked) spin.click();
      let before = trace.fingerprint();
      await wait(() => trace.fingerprint() !== before, 'Auto-rotation does not change the globe');
      spin.click();
      await delay(240);
      before = trace.fingerprint();
      await delay(300);
      assert(trace.fingerprint() === before, 'The globe kept rotating when paused');

      const canvas = document.getElementById('globe-canvas');
      canvas.focus();
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown']) {
        canvas.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
      }
      await wait(() => trace.fingerprint() !== before, 'Arrow keys did not rotate the globe');
      before = trace.fingerprint();
      drag(canvas);
      await wait(() => trace.fingerprint() !== before, 'Dragging did not rotate the globe');
      await delay(350);
      before = trace.fingerprint();
      reset.click();
      await wait(() => trace.fingerprint() !== before, 'Reset did not return the globe to its initial position');

      const city = panel.querySelector('[data-globe-city="tokyo"]');
      before = trace.fingerprint();
      city.click();
      assert(city.getAttribute('aria-pressed') === 'true', 'City selection did not update');
      await wait(() => trace.fingerprint() !== before, 'City selection did not change the globe view');
      for (const [id, name] of featuredCities) {
        const shortcut = panel.querySelector(`[data-globe-city="${id}"]`);
        shortcut.click();
        assert(panel.querySelector('[aria-pressed="true"][data-globe-city]') === shortcut &&
          document.getElementById('globe-status').textContent === `已定位到${name}。`, `City selection failed: ${name}`);
        const label = [...panel.querySelectorAll('.globe-label')].find(item => item.textContent === name);
        await wait(() => label && !label.hidden && label.style.left === '50%' && label.style.top === '50%',
          `City label did not move to the globe center: ${name}`);
      }
      const arc = panel.querySelector('[data-globe-route="sf-tokyo"]');
      before = trace.fingerprint();
      arc.click();
      assert(arc.getAttribute('aria-pressed') === 'true', 'Route selection did not update');
      await wait(() => trace.fingerprint() !== before, 'Route selection did not change the globe view');

      if (!spin.checked) spin.click();
      const visibility = Object.getOwnPropertyDescriptor(document, 'hidden');
      Object.defineProperty(document, 'hidden', {configurable: true, value: true});
      try {
        document.dispatchEvent(new Event('visibilitychange'));
        const frames = trace.frames();
        await delay(300);
        assert(trace.frames() === frames, 'The globe kept rendering while the tab was hidden');
      } finally {
        if (visibility) Object.defineProperty(document, 'hidden', visibility);
        else delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      }
      document.querySelector('[data-personalization-link="themes"]').click();
      assert(panel.hidden && location.hash === '#personalization', 'Navigating away did not hide the globe');
      await delay(220);
      const frames = trace.frames();
      await delay(320);
      assert(trace.frames() === frames, 'The globe kept rendering after leaving its panel');
      history.back();
      await wait(() => location.hash === route && panel.checkVisibility(), 'Back did not restore the globe panel');
      sessionStorage.setItem(checkpoint, [...trace.backends].join(','));
    } finally {
      trace.stop();
    }
    window.personalizationGlobeQA = {stage: 'reload'};
  })().catch(error => { window.personalizationGlobeQA = {stage: 'failed', error: error.stack}; });
})();
