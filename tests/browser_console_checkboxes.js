/* gstack /browse eval against the disposable console fixture on port 8988. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8988') throw Error('Use the disposable checkbox fixture');
  const checks = [];
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(read, description) {
    for (let i = 0; i < 150; i++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error('Timed out: ' + description);
  }
  function checkBox(input, name) {
    const style = getComputedStyle(input);
    const {width, height} = input.getBoundingClientRect();
    assert(style.appearance === 'auto' && style.padding === '0px' && width === height && width >= 14 && width <= 16,
      `${name}: expected a square native checkbox with no text-field padding, got ${width}×${height}, appearance ${style.appearance}, padding ${style.padding}`);
    assert(style.accentColor !== 'auto', name + ': missing theme accent');
    const original = input.checked;
    input.labels[0].click();
    assert(input.checked !== original, name + ': clicking the label did not toggle the checkbox');
    input.labels[0].click();
    assert(input.checked === original, name + ': the checkbox did not return to its original state');
    checks.push(name);
  }
  const visible = input => input?.checkVisibility() && !input.matches(':disabled') && input;
  (async () => {
    await wait(() => history.state?.analysisMode && memoryKey, 'console boot');
    applyTheme('light', {animate: false});
    await DesktopWorkbench.setMode('hall');
    ConsoleNavigation.navigate('settings', {panel: 'memory'});
    const memory = await wait(() => visible($('memory-enabled')), 'memory settings');
    checkBox(memory, 'memory-settings-light');
    applyTheme('dark', {animate: false});
    checkBox(memory, 'memory-settings-dark');

    ConsoleNavigation.navigate('analysis');
    AnalysisInput.open('input');
    const synthetic = $('p-synthetic');
    synthetic.closest('details').open = true;
    checkBox(await wait(() => visible(synthetic), 'synthetic prediction'), 'standard-analysis');
    Workbench.inspector(false);

    ConsoleNavigation.navigate('tools');
    document.querySelector('[data-tools-action="mcp"]').click();
    const mcp = await wait(() => visible(document.querySelector('dialog[open] .tools-switch input')), 'MCP setup');
    checkBox(mcp, 'tools-center');
    mcp.closest('dialog').close();

    await DesktopWorkbench.setMode('focus');
    $('workflow-canvas-nav').click();
    const create = await wait(() => visible($('wfcat-new')), 'workflow catalog');
    create.click();
    $('workflow-canvas-empty').click();
    const start = await wait(() => $('workflow-node-library').querySelector('[data-node-type="input"]:not(:disabled)'), 'node library');
    start.click();
    const panel = $('desktop-node-config');
    const addField = await wait(() => [...panel.querySelectorAll('button')].find(node => node.textContent === '添加字段'), 'input node editor');
    addField.click();
    const field = panel.querySelector('.workflow-config-row:last-child');
    field.open = true;
    checkBox(await wait(() => visible(field.querySelector('input[type="checkbox"]')), 'workflow input field'), 'professional-workflow');
    window.checkboxQA = {state: 'passed', checks};
  })().catch(error => { window.checkboxQA = {state: 'failed', checks, error: error.stack}; });
})();
