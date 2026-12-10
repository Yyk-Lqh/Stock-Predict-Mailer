/* gstack /browse against the disposable console on port 19540. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19540') throw Error('Use the disposable OpenAPI fixture');
  window.openApiQA = {stage:'running'};
  const name = 'OpenAPI 摘要验收';
  const wait = async (read, label) => {
    for (let i = 0; i < 120; i++) {
      const result = read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error('Timed out: ' + label);
  };
  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'console configuration');
    document.querySelector('[data-tools-action="custom"]').click();
    const dialog = await wait(() => document.querySelector('.tools-dialog-custom[open]'), 'OpenAPI editor');
    dialog.querySelector('input[type=text]').value = name;
    [...dialog.querySelectorAll('button')].find(button => button.textContent === '填入示例').click();
    const preview = dialog.querySelector('.tools-preview-table');
    if (!preview?.textContent.includes('GET /weather')) throw Error('The example endpoint was not parsed');
    dialog.querySelector('form').requestSubmit();
    await wait(() => !dialog.open, 'saved summary');
    document.querySelector('[data-tools-tab="custom"]').click();
    const card = await wait(() => [...$('tools-resource-grid').children].find(item => item.textContent.includes(name)), 'summary card');
    if (!card.textContent.includes('可查看接口') || [...card.querySelectorAll('button')].some(button => button.textContent === '安装')) {
      throw Error('OpenAPI summary was presented as an executable tool');
    }
    const catalog = await api('memory/tools');
    if (catalog.tools.some(item => item.name === name)) throw Error('OpenAPI summary appeared in the ordinary tool catalog');
    window.openApiQA = {stage:'passed', preview:'GET /weather', ordinary:false};
  })().catch(error => { window.openApiQA = {stage:'failed', error:error.stack}; });
})();
