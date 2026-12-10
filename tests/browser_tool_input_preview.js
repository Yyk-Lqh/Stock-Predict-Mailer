/* gstack /browse through run_workflow_browser.py --case tool-input-preview. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19595') throw Error('Use the disposable MCP preview fixture');
  const state = window.toolInputPreviewQA = {stage:'running', checks:[], expected_calls:[]};
  const tool = 'china_equity', original = window.fetch, panel = $('composer-popover');
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const status = () => panel.querySelector('[data-tool-preview]')?.textContent || '';
  const button = label => [...panel.querySelectorAll('button')].find(node => node.textContent === label);
  async function wait(read, label) {
    const until = Date.now() + 16000;
    do {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 65));
    } while (Date.now() < until);
    throw Error('Timed out: ' + label);
  }
  async function screenshot(stage) {
    state.stage = stage;
    await wait(() => window.toolInputPreviewContinue === stage, stage);
  }
  function setSubject(subject) {
    $('p-subject').value = subject;
    $('p-subject').dispatchEvent(new Event('input', {bubbles:true}));
  }

  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'console ready');
    ConsoleNavigation.navigate('analysis',{analysisMode:'standard'});
    await wait(() => AnalysisMode.active() === 'standard' && !$('composer-tools').hidden, 'ordinary mode');
    const source = await api('mcp','POST',{name:'仅沪深标的 · 本地夹具',url:'http://127.0.0.1:19596/mcp',
      allowed_tools:[tool],effects:{[tool]:'read'}});
    const discovery = await api(`mcp/${source.id}/test`,'POST',{});
    await api(`mcp/${source.id}/tool-review`,'POST',{tools:[tool], discovery_token:discovery.discovery_token});
    const binding = `${source.id}:${tool}`;
    await api('memory/tools/' + encodeURIComponent(binding),'PUT');
    settings.agents.main.tools = [binding];
    await api('settings','PUT',settings);
    const field = () => [...panel.querySelectorAll('[data-analysis-tool]')].find(input => input.dataset.analysisTool === binding);

    await Workbench.newAnalysis();
    $('load-mock').click();
    setSubject('AAPL');
    const previews = [], requests = [];
    let interceptError = true, hold = false, release;
    window.fetch = async (path, options) => {
      if (path === '/api/memory/tools/preview') {
        const payload = JSON.parse(options.body);
        previews.push(payload);
        if (interceptError) {
          interceptError = false;
          return Response.json({error:{message:'预检夹具中断'}},{status:503});
        }
        const pending = hold && payload.subject === 'AAPL';
        const response = await original(path, options);
        if (pending) await new Promise(resolve => { release = resolve; });
        return response;
      }
      const response = await original(path, options);
      if (path === '/api/tasks' && options.method === 'POST') requests.push({payload:JSON.parse(options.body), receipt:await response.clone().json()});
      return response;
    };

    $('composer-tools').click();
    await wait(() => status().includes('暂时无法预检'), 'preview failure status');
    button('重试参数预检').click();
    await wait(() => field()?.disabled && status().includes('不匹配'), 'restricted symbol');
    assert(panel.textContent.includes('不接受本轮标的') && !field().checked, 'The picker did not explain the unavailable tool');
    await screenshot('tool-input-mismatch');

    setSubject('600519.SH');
    await wait(() => status().includes('已预检') && !field()?.disabled, 'supported symbol');
    field().click();
    hold = true;
    setSubject('AAPL');
    await wait(() => release, 'held old response');
    setSubject('000001.SZ');
    await wait(() => previews.at(-1).subject === '000001.SZ' && status().includes('已预检'), 'new response');
    release(); hold = false;
    await new Promise(resolve => setTimeout(resolve, 80));
    assert(status().includes('已预检') && field().checked, 'An obsolete preview replaced the current round');
    state.checks.push('Failed previews can be retried, and slower results for a previous stock cannot override a newer stock');

    setSubject('AAPL');
    await wait(() => status().includes('不匹配') && field()?.checked, 'incompatible saved choice');
    ComposerControls.close();
    $('conversation-message').value = '查看本轮标的资料';
    $('conversation-message').dispatchEvent(new Event('input', {bubbles:true}));
    $('task-form').requestSubmit();
    const rejected = await wait(() => requests[0]?.receipt, 'server rejection');
    assert(!rejected.id && rejected.error?.code === 'INVALID_TOOL_DATA', 'Preview must not replace the server check');
    await wait(() => !pendingSubmissions.has('standard'), 'failed submission cleanup');
    setSubject('600519.SH');
    $('composer-tools').click();
    await wait(() => status().includes('已预检') && field()?.checked, 'matching draft restored');
    ComposerControls.close();
    $('task-form').requestSubmit();
    const accepted = await wait(() => requests[1]?.receipt.id, 'accepted task');
    const scope = AnalysisMode.capture();
    const task = await wait(async () => {
      const row = await api('tasks/' + accepted,'GET',undefined,undefined,scope);
      return ['completed','failed','canceled'].includes(row.status.state) && row;
    }, 'valid task completion');
    assert(task.status.state === 'completed', JSON.stringify(task.metadata));
    const activity = task.metadata.tool_activity[0];
    assert(activity.binding === binding && activity.status === 'returned' && activity.attempts === 1, 'The selected MCP tool did not execute');
    assert(previews.every(payload => Object.keys(payload).sort().join() === 'generated_at,subject'), 'Preview included other draft data');
    state.expected_calls = [{tool, arguments:{subject:'600519.SH'}}];
    state.task = {id:accepted, tools:requests[1].payload.tools, activity};
    state.previews = previews;
    state.checks.push('A mismatched selected draft is preserved, submission independently rejects it, and correction executes the selected binding once');
    state.stage = 'passed';
  })().catch(error => Object.assign(state, {stage:'failed', error:error.stack, panel:panel.textContent.slice(0,450),
    mode:AnalysisMode.active()})).finally(() => {window.fetch = original;});
})();
