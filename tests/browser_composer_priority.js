/* gstack /browse against browser_console_fixture.py on port 8987. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8987') throw Error('Use the disposable priority fixture');
  const realFetch = window.fetch, checks = [], requests = [];
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  async function wait(read, label) {
    for (let i = 0; i < 180; i++) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error(`Timeout: ${label}`);
  }
  const open = () => { $('composer-effort').click(); return $('composer-priority'); };
  async function pick(model) {
    ComposerControls.close();
    open();
    $('composer-effort-model').click();
    [...document.querySelectorAll('.composer-model-list button')].find(button => button.textContent === model.name).click();
    await wait(() => AnalysisMode.model() === model.id, 'model selection');
  }
  async function submit(message) {
    const previous = currentTask;
    $('try-sample').click();
    await wait(() => !$('try-sample').disabled && $('task-data').value.includes('console-mock'), 'offline sample');
    $('conversation-message').value = message;
    $('conversation-message').dispatchEvent(new Event('input', {bubbles: true}));
    await wait(() => !$('analysis-send').disabled, 'send button');
    $('analysis-send').click();
    const tid = await wait(() => currentTask && currentTask !== previous && currentTask, 'accepted task');
    await wait(async () => (await api(`tasks/${tid}`)).status.state === 'completed', 'completed task');
    return (await api(`tasks/${tid}/events?after=0`)).events;
  }
  (async () => {
    await wait(() => history.state?.analysisMode && memoryKey && ComposerControls.prioritySupported(), 'console session capability');
    document.querySelector('#rail-modes [data-desktop-mode="hall"]').click();
    ConsoleNavigation.navigate('analysis');
    const mock = await api('models', 'POST', {name: 'Mock 极速验收', provider: 'mock'});
    const unsupported = await api('models', 'POST', {name: '无优先档的验收模型', provider: 'openai_compatible',
      base_url: 'http://127.0.0.1:1/v1', model: 'offline-placeholder', api_key: 'fixture-only',
      input_usd_per_million: 0, output_usd_per_million: 0});
    await refresh();
    await pick(unsupported);
    let lightning = open();
    lightning.focus();
    assert(lightning.getAttribute('aria-disabled') === 'true' && $('composer-priority-tip').checkVisibility(), 'Unsupported model needs a focus explanation');
    lightning.click();
    assert(!ComposerControls.prioritySelection(), 'Unsupported model could enable priority');
    ComposerControls.close();
    checks.push('unsupported-model-explains-availability');

    await pick(mock);
    lightning = open();
    const effort = $('task-effort').value;
    lightning.click();
    assert(lightning.getAttribute('aria-pressed') === 'true' && $('task-effort').value === effort, 'Priority did not toggle independently of effort');
    assert(!$('composer-effort').querySelector('.composer-priority-badge').hidden, 'Toolbar did not show the armed state');
    const panel = $('composer-popover'), slider = panel.querySelector('input[type="range"]');
    const fill = panel.querySelector('.composer-effort-fill');
    assert(panel.dataset.priority === 'true' && fill, 'Active priority should paint the filled rail');
    slider.value = '3.64';
    slider.dispatchEvent(new Event('input', {bubbles: true}));
    await wait(() => panel.dataset.effort === 'ultra', 'Ultra drag preview');
    assert(slider.value === '3.64' && $('task-effort').value === effort, 'Preview committed the choice before release');
    assert($('composer-ultra-hint').checkVisibility() && slider.getAttribute('aria-describedby') === 'composer-ultra-hint', 'Ultra should explain its budget during preview');
    slider.dispatchEvent(new Event('change', {bubbles: true}));
    assert(slider.value === '4' && $('task-effort').value === 'ultra' && $('composer-effort').dataset.effort === 'ultra', 'Release did not snap and update the toolbar');
    const animation = getComputedStyle(fill, '::after').animationName;
    assert((animation === 'none') === matchMedia('(prefers-reduced-motion: reduce)').matches, 'Rail motion did not respect reduced-motion preferences');
    $('composer-effort-model').click();
    assert(panel.querySelector('.selected')?.textContent === mock.name, 'Model list lost the selected model');
    $('composer-model-back').click();
    assert(panel.dataset.effort === 'ultra' && document.activeElement.id === 'composer-effort-model', 'Back did not restore the effort view and focus');
    $('composer-effort-reset').click();
    assert($('task-effort').value === '' && $('composer-priority').getAttribute('aria-pressed') === 'true', 'Effort reset should preserve the explicit priority choice');
    const resetSlider = panel.querySelector('input[type="range"]');
    resetSlider.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}));
    assert(resetSlider.getAttribute('aria-valuetext') === '轻度' && !$('composer-ultra-hint').checkVisibility(), 'Keyboard effort selection did not clear Ultra feedback');
    $('composer-effort-reset').click();
    checks.push('continuous-effort-ultra-limit-model-back-and-reset');
    lightning = $('composer-priority');
    lightning.click();
    assert(lightning.getAttribute('aria-pressed') === 'false', 'A second click did not turn priority off');
    lightning.click();
    ComposerControls.close();
    await pick(unsupported);
    await pick(mock);
    assert(!ComposerControls.prioritySelection(), 'A pending preference leaked across model switches');
    lightning = open(); lightning.click(); ComposerControls.close();
    checks.push('independent-toggle-and-model-switch');

    window.fetch = (url, options) => {
      if (String(url) === '/api/tasks' && options?.method === 'POST') requests.push(JSON.parse(options.body));
      return realFetch(url, options);
    };
    const first = await submit('请用离线样例验证本轮优先处理');
    assert(requests[0]?.priority_processing === true && requests[0]?.model_id === mock.id, 'The toggle did not reach the task API');
    assert(first.some(event => event.kind === 'model' && event.label.includes('模拟优先处理')), 'The Mock backend did not record the choice');
    assert(!ComposerControls.prioritySelection(), 'An accepted submission did not consume the choice');
    const second = await submit('请再次用离线样例分析');
    assert(requests.length === 2 && !Object.hasOwn(requests[1], 'priority_processing'), 'Priority leaked into a subsequent task');
    assert(!second.some(event => event.label?.includes('模拟优先处理')), 'Second run unexpectedly used priority');
    checks.push('actual-mock-run-and-one-submission-scope');

    ConsoleNavigation.navigate('settings', {panel: 'models'});
    editModel(unsupported);
    $('model-price-in').value = '1'; $('model-price-out').value = '2';
    $('model-priority-in').value = '2';
    $('model-form').requestSubmit();
    assert($('model-priority-out').getAttribute('aria-invalid') === 'true', 'One priority price was accepted');
    $('model-priority-out').value = '4';
    $('model-form').requestSubmit();
    await wait(() => profiles.find(item => item.id === unsupported.id)?.priority_pricing?.output_usd_per_million === 4,
      'saved provider priority pricing');
    ConsoleNavigation.navigate('analysis');
    await pick(unsupported);
    lightning = open();
    assert(lightning.getAttribute('aria-disabled') === 'false', 'Saved priority pricing did not enable the lightning');
    ComposerControls.close();
    await pick(mock);
    checks.push('priority-prices-validate-and-activate-the-model-control');
    window.composerPriorityQA = {state: 'passed', checks};
  })().catch(error => { window.composerPriorityQA = {state: 'failed', checks, error: error.stack}; })
    .finally(() => { window.fetch = realFetch; });
})();
