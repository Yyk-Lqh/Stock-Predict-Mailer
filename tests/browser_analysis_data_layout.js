/* gstack /browse against the disposable browser_console_fixture.py on port 8991. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8991') throw Error('Use the disposable analysis-data fixture');
  const checks = [], assert = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(read, label) {
    for (let i = 0; i < 150; i++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error('Timed out: ' + label);
  }
  (async () => {
    await wait(() => history.state?.analysisMode && memoryKey && window.AnalysisInput, 'console boot');
    document.querySelector('#rail-modes [data-desktop-mode="hall"]').click();
    ConsoleNavigation.navigate('analysis');
    const wall = await wait(() => document.querySelector('.market-wall-head'), 'market hall');
    assert(!wall.textContent.includes('小马证券分析大厅') && wall.querySelector('.market-mode') && wall.querySelector('.market-palette'),
      'Hall heading removal obscured the market status or layout controls');
    AnalysisInput.open('input');
    const form = $('task-form'), prediction = $('prediction-editor'), sampleAction = document.querySelector('.analysis-data-toolbar button');
    prediction.open = true;
    assert($('p-subject').form === form && $('prediction-import').form === form &&
      prediction.contains($('relative-picker')) && prediction.contains($('prediction-template-label')),
      'Moving the controls disconnected their form or prediction group');

    sampleAction.click();
    await wait(() => profiles.find(profile => profile.id === AnalysisMode.model())?.provider === 'mock' &&
      $('p-subject').value === 'DEMO.SZ' && $('analysis-data-status').dataset.state === 'ready', 'offline sample');
    checks.push('hall-heading-and-offline-sample');

    $('facts-editor').open = true;
    const first = $('facts').querySelector('.fact-row');
    assert(first.querySelector('input[type="datetime-local"]').labels[0].textContent === '观测时间',
      'Fact time should have a persistent label');
    const count = facts.length;
    $('fact-add').click();
    const row = $('facts').lastElementChild, source = [...row.querySelectorAll('input')].find(input => input.labels[0].textContent === '来源');
    source.value = '隔离布局验收';
    source.dispatchEvent(new Event('input', {bubbles: true}));
    assert(JSON.parse($('task-data').value).context.facts.at(-1).source === source.value, 'Fact edits did not reach the request');
    row.querySelector('.drop').click();
    assert(facts.length === count, 'Fact removal did not update the request');
    checks.push('labeled-editable-facts');

    const upload = $('prediction-import'), input = JSON.parse($('task-data').value);
    const transfer = new DataTransfer();
    transfer.items.add(new File([JSON.stringify({...input.prediction, subject: 'LAYOUT.SZ'})], 'prediction.json', {type: 'application/json'}));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', {bubbles: true}));
    await wait(() => $('p-subject').value === 'LAYOUT.SZ' && !upload.value, 'JSON import');
    const invalid = JSON.parse($('task-data').value);
    invalid.prediction.valid_until = '2020-01-01T00:00:00Z';
    $('task-data').value = JSON.stringify(invalid);
    prediction.open = false;
    try { AnalysisInput.validate(); } catch (_) { /* expected to locate the expired field */ }
    assert(prediction.open && document.activeElement.id === 'p-valid-until' && $('p-valid-until').getAttribute('aria-invalid') === 'true',
      'Validation did not unfold the prediction and focus the expiration input');
    $('task-data').value = JSON.stringify(input);
    syncForm(true);
    $('p-valid-until').dispatchEvent(new Event('input', {bubbles: true}));
    checks.push('prediction-import-and-expiration-error-focus');
    window.analysisDataLayoutQA = {state: 'passed', checks};
  })().catch(error => { window.analysisDataLayoutQA = {state: 'failed', checks, error: error.stack}; });
})();
