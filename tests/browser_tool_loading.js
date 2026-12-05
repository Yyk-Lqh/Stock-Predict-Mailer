/* gstack /browse eval against the disposable fixture on port 8952 with --agent-provider-port 8953 --agent-prediction. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8952') throw Error('Use the disposable tool-loading fixture');
  const realFetch = window.fetch;
  const realConfirm = window.confirm;
  const checks = [];
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const byText = (host, caption) => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === caption);
  const mode = name => document.querySelector(`#rail-modes [data-desktop-mode="${name}"]`).click();
  async function wait(test, description) {
    for (let i = 0; i < 320; i++) {
      const found = await test();
      if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Timed out: ' + description);
  }
  const json = (body, status = 200) => Response.json(body, {status});
  window.toolLoadingQA = {stage: 'running', checks};
  (async () => {
    await wait(() => consoleConfigState === 'ready' && AnalysisMode.capture().owner && $('hall-plugins-open'), 'console bootstrap');
    mode('hall');
    const profile = (await api('mcp')).find(item => item.name === '演示资料');
    assert(profile, 'Missing local read-only MCP fixture');
    const binding = profile.id + ':get_context';
    const inactive = await api('mcp', 'POST', {name: '暂停的只读服务', url: 'http://127.0.0.1:9/mcp', enabled: false,
      allowed_tools: ['context'], effects: {context: 'read'}});
    const setup = await api('settings');
    setup.agents.main.tools = [binding, inactive.id + ':context'];
    await api('settings', 'PUT', setup);
    await window.refreshConsole();
    assert(AnalysisMode.tools().join() === binding, 'Ordinary mode must filter a disabled service');
    assert(Object.keys((await api('workflows/tools/mcp')).bindings).join() === binding, 'Professional catalog must agree');
    ConsoleNavigation.navigate('analysis');
    $('analysis-data-open').click();
    await wait(() => byText(document, '连接器'), 'ordinary connector menu').then(button => button.click());
    const group = await wait(() => [...document.querySelectorAll('fieldset')].find(node =>
      node.querySelector('legend')?.textContent === '本模式的上下文工具'), 'ordinary tool choices');
    const rows = [...group.querySelectorAll('label')];
    assert(rows[0].querySelector('input').checked && rows[1].querySelector('input').disabled &&
      rows[1].textContent.includes('服务已停用'), 'Disabled grant must be explained beside the active selection');
    rows[0].querySelector('input').click();
    assert(AnalysisMode.tools().length === 0, 'An explicit empty selection must not inherit tools');
    byText(document, '恢复主 Agent 默认工具').click();
    assert(AnalysisMode.tools().join() === binding && AnalysisMode.read('tools') === null, 'Default tool selection was not restored');
    ComposerControls.close();

    const model = await api('models', 'POST', {name: '本地工具验收 Mock', provider: 'mock'});
    async function task(modeName, workflow) {
      const scope = {...AnalysisMode.capture(), mode: modeName};
      const {id: conversation_id} = await api('conversations', 'POST', {}, undefined, scope);
      const {prediction} = sample();
      // The MCP fixture supplies a synthetic curve for a directional prediction.
      delete prediction.value;
      delete prediction.value_unit;
      const {id} = await api('tasks', 'POST', {conversation_id, model_id: model.id, prediction,
        ...(workflow ? {workflow} : {})}, undefined, scope);
      const done = await wait(async () => {
        const result = await api('tasks/' + id, 'GET', undefined, undefined, scope);
        return ['completed', 'failed', 'canceled'].includes(result.status.state) && result;
      }, 'task completed');
      assert(done.status.state === 'completed', JSON.stringify(done.status));
      return (await api('tasks/' + id + '/events', 'GET', undefined, undefined, scope)).events;
    }
    const ordinary = await task('standard');
    assert(ordinary.some(event => event.kind === 'tool' && event.status === 'completed'),
      'Ordinary task did not complete the fixture MCP: ' +
      JSON.stringify(ordinary.filter(event => event.kind === 'tool' || event.kind === 'adjustment')));
    checks.push('ordinary-active-selection-actual-mcp-and-reset');

    mode('focus');
    const nodes = ['input', 'validation', 'retrieval', 'analysis', 'report'].map((type, i) => ({
      id: ['input', 'validate', 'mcp', 'main', 'report'][i], position: {x: 40 + i * 235, y: 140},
      data: {type, label: type, config: {}}
    }));
    const graph = {version: 2, nodes, edges: nodes.slice(1).map((node, i) => ({
      source: nodes[i].id, target: node.id, condition: 'always'
    }))};
    const flow = await api('workflows/definitions', 'POST', {name: '工具加载验收', graph, model_id: model.id},
      undefined, AnalysisMode.capture());
    DesktopWorkbench.useDefinition(flow);
    WorkflowChat.showCanvas();
    const contextNode = await wait(() => document.querySelector('[data-workflow-node=mcp]'), 'professional retrieval node');
    let failRead = true;
    window.fetch = (path, options) => path === '/api/workflows/tools/mcp' && failRead
      ? Promise.resolve(json({error: {message: '合成工具目录读取失败'}}, 503)) : realFetch(path, options);
    contextNode.click();
    $('workflow-node-config-tab').click();
    await wait(() => document.querySelector('[data-mcp-status]')?.textContent.includes('合成工具目录读取失败'), 'actionable professional error');
    failRead = false;
    document.querySelector('[data-reload-mcp]').click();
    await wait(() => [...document.querySelectorAll('#workflow-mcp-tools option')].some(option => option.value === binding), 'professional tool retry');
    const professional = await task('professional', {mode: 'custom', key: 'shared-tools-acceptance', graph});
    assert(professional.some(event => event.kind === 'tool' && event.step === 'mcp' && event.status === 'completed'),
      'Professional retrieval node did not call the fixture MCP');
    checks.push('professional-picker-retry-and-actual-inherited-mcp');

    const existing = await api('plugins');
    const synthetic = {id: 'gstack_fixture_export', label: '合成 CSV 导出插件', kind: 'exporter', available: true,
      capabilities: ['csv'], requires: [], extra: '', problems: [], github_url: 'https://github.com/example/fixture',
      manifest_sha256: 'demo'};
    let installed = false, reads = 0;
    window.fetch = (path, options) => {
      if (path === '/api/plugins') {
        reads++;
        return Promise.resolve(json({...existing, plugins: [...existing.plugins, ...(installed ? [synthetic] : [])]}));
      }
      if (path === '/api/plugins/github' && options?.method === 'POST') {
        installed = true;
        return Promise.resolve(json(synthetic, 201));
      }
      if (path === '/api/plugins/github/' + synthetic.id && options?.method === 'DELETE') {
        installed = false;
        return Promise.resolve(json({status: 'deleted'}));
      }
      return realFetch(path, options);
    };
    ConsoleNavigation.navigate('tools');
    document.querySelector('[data-tools-tab=plugin]').click();
    await wait(() => document.querySelector('[data-resource-type=plugin]'), 'shared plugin inventory');
    await Promise.all([PonyPluginBoard.catalog(true), PonyPluginBoard.catalog(true)]);
    const before = reads;
    await Promise.all([PonyPluginBoard.catalog(true), PonyPluginBoard.catalog(true)]);
    assert(reads === before + 1, 'Parallel catalog reads did not share one request');
    ToolsCenter.openAction('plugin');
    const dialog = await wait(() => document.querySelector('.tools-dialog-plugin[open]'), 'install dialog');
    dialog.querySelector('input[type=url]').value = synthetic.github_url;
    dialog.querySelector('form').requestSubmit();
    await wait(() => !dialog.open && $('tools-resource-grid').textContent.includes(synthetic.label), 'plugin installation readback');

    mode('hall');
    ConsoleNavigation.navigate('analysis');
    $('hall-plugins-open').click();
    await wait(() => $('plugin-board-hall').textContent.includes(synthetic.label), 'ordinary plugin panel follows install');
    window.confirm = () => false;
    byText($('plugin-board-hall').querySelector(`[data-plugin-id="${synthetic.id}"]`), '移除').click();
    assert(installed, 'Canceling plugin removal changed workspace inventory');
    $('plugin-board-hall').closest('dialog').close();
    mode('focus');
    ConsoleNavigation.navigate('workflow-canvas');
    const proPlugin = await wait(() => document.querySelector('button[aria-label="打开插件管理"]'), 'professional plugin button');
    proPlugin.click();
    await wait(() => $('plugin-board-focus').textContent.includes(synthetic.label), 'professional plugin panel follows install');
    const renderers = [...$('plugin-board-focus').querySelectorAll('[data-kind=report_renderer]')];
    const renderer = renderers.find(item => byText(item, '应用到流程'));
    const rendererId = renderer.dataset.pluginId;
    byText(renderer, '应用到流程').click();
    await wait(() => !$('plugin-board-focus').closest('dialog').open &&
      DesktopWorkbench.canvasSnapshot().graph.nodes.some(node => node.data.type === 'report' && node.data.config.renderer === rendererId),
    'Professional renderer did not apply to the current draft');
    ConsoleNavigation.navigate('tools');
    const added = await wait(() => [...$('tools-resource-grid').children].find(item => item.textContent.includes(synthetic.label)), 'installed card');
    window.confirm = () => true;
    byText(added, '移除').click();
    await wait(() => !installed && !$('tools-resource-grid').textContent.includes(synthetic.label), 'plugin deletion readback');
    mode('hall');
    ConsoleNavigation.navigate('analysis');
    $('hall-plugins-open').click();
    await wait(() => !$('plugin-board-hall').textContent.includes(synthetic.label), 'ordinary panel follows deletion');
    $('plugin-board-hall').closest('dialog').close();
    ConsoleNavigation.navigate('tools');
    checks.push('plugin-shared-read-install-and-remove-across-modes');
    document.querySelector('[data-tools-tab=workflow]').click();
    const check = await wait(() => [...$('tools-resource-grid').children]
      .find(item => item.textContent.includes('预测检查') && byText(item, '加入工作流')), 'prediction check card');
    byText(check, '加入工作流').click();
    await wait(() => location.hash === '#workflow-canvas' &&
      DesktopWorkbench.canvasSnapshot().graph.nodes.some(node => node.data.config?.tool === 'prediction_check'),
    'Tool center did not add the built-in check on canvas');
    DesktopWorkbench.useDefinition(null, {empty: true});
    const variableDraft = JSON.stringify(DesktopWorkbench.canvasSnapshot().graph);
    assert(!DesktopWorkbench.useRenderer('report', rendererId) && !DesktopWorkbench.addBuiltinTool('prediction_check') &&
      JSON.stringify(DesktopWorkbench.canvasSnapshot().graph) === variableDraft, 'Applying an incompatible tool changed the variable workflow');
    ConsoleNavigation.navigate('tools');
    document.querySelector('[data-tools-tab=mcp]').click();
    await wait(() => $('tools-resource-grid').textContent.includes('1 个可用于分析'), 'MCP capability counts');
    checks.push('renderer-application-canvas-tool-and-incompatible-draft');
    window.toolLoadingQA = {stage: 'passed', checks};
  })().catch(error => {
    window.toolLoadingQA = {stage: 'failed', checks, error: error.stack};
  }).finally(() => {
    window.fetch = realFetch;
    window.confirm = realConfirm;
  });
})();
