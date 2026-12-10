/* gstack /browse through run_workflow_browser.py --case tool-runtime. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19550') throw Error('Use the disposable tool runtime fixture');
  const result = window.toolRuntimeQA = {stage:'running', checks:[], tasks:{}};
  const uri = 'fixture://runtime/calls';
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  async function wait(read, label) {
    const until = Date.now() + 16000;
    do {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 65));
    } while (Date.now() < until);
    throw Error('Timed out: ' + label);
  }
  const scope = () => ({...AnalysisMode.capture(), mode:'standard'});
  const getTask = id => api('tasks/' + id, 'GET', undefined, undefined, scope());
  const terminal = id => wait(async () => {
    const task = await getTask(id);
    return ['completed','failed','canceled'].includes(task.status.state) && task;
  }, 'task ' + id);
  const states = task => task.metadata.tool_activity.map(item => [item.status,item.attempts]);
  const row = binding => [...$('record-detail').querySelectorAll('[data-tool-activity] li')].find(item => item.dataset.binding === binding);
  async function stage(name) {
    result.stage = name;
    await wait(() => window.toolRuntimeContinue === name, 'screenshot ' + name);
  }
  async function openRecord(id) {
    ConsoleNavigation.navigate('records', {analysisMode:'standard'});
    const back = [...$('record-detail').querySelectorAll('button')]
      .find(button => button.textContent === '返回任务列表' && button.checkVisibility());
    back?.click();
    await DesktopRecords.refresh();
    const item = await wait(() => [...$('record-list').querySelectorAll('[data-task-id]')]
      .find(task => task.dataset.taskId === id && task.checkVisibility()), 'task in records');
    item.click();
    await wait(() => $('record-detail').checkVisibility() && $('record-detail').textContent.includes(id), 'task detail');
  }

  (async () => {
    await wait(() => memoryKey && consoleConfigState === 'ready', 'console configuration');
    const names = ['empty_context','delayed_context','closes'];
    const source = await api('mcp','POST',{name:'本地运行回执夹具', url:'http://127.0.0.1:19551/mcp',
      timeout_seconds:15, allowed_tools:names, allowed_resources:[uri],
      effects:Object.fromEntries(names.map(name => [name,'read']))});
    const discovery = await api(`mcp/${source.id}/test`,'POST',{});
    await api(`mcp/${source.id}/tool-review`,'POST',{tools:names,discovery_token:discovery.discovery_token});
    const [empty,delayed,closes] = names.map(name => source.id + ':' + name);
    for (const binding of [empty,delayed,closes]) await api('memory/tools/' + encodeURIComponent(binding),'PUT');
    const settings = await api('settings');
    settings.agents.main.tools = [empty,delayed,closes];
    await api('settings','PUT',settings);
    const {prediction} = sample();
    const submit = tools => api('tasks','POST',{prediction,complexity:'simple',tool_selection:'installed',tools},undefined,scope());
    const observed = async () => {
      const {contents} = await api(`mcp/${source.id}/read`,'POST',{uri});
      return JSON.parse(contents[0].text);
    };
    const actuallyStarted = count => wait(async () => (await observed()).filter(item => item.tool === 'delayed_context').length === count,
      `tool server received delayed call ${count}`);

    const emptyTask = await terminal((await submit([empty])).id);
    assert(emptyTask.status.state === 'completed' && JSON.stringify(states(emptyTask)) === '[["empty",1]]',
      'Empty result must show one dispatch without evidence');
    assert(emptyTask.artifacts[0].parts[0].data.analysis.facts.length === 0, 'Empty result contributed a fact');
    await openRecord(emptyTask.id);
    await wait(() => row(empty)?.textContent.includes('无结果') && row(empty).textContent.includes('已发起 1 次'), 'empty receipt in task detail');
    result.tasks.empty = {id:emptyTask.id, activity:emptyTask.metadata.tool_activity};
    result.checks.push('Valid empty MCP result persisted as one dispatch without facts');

    const revokedId = (await submit([delayed,closes])).id;
    await actuallyStarted(1);
    settings.agents.main.tools = [empty,delayed];
    await api('settings','PUT',settings);
    const revoked = await terminal(revokedId);
    assert(revoked.status.state === 'completed' && JSON.stringify(states(revoked)) === '[["returned",1],["before_dispatch_failed",0]]',
      'Revoked second tool should fail before sending a request');
    assert(revoked.metadata.tool_activity[1].code === 'PERMISSION_DENIED', 'Missing permission outcome');
    assert(!(await observed()).some(item => item.tool === 'closes'), 'Revoked tool reached the MCP service');
    await openRecord(revokedId);
    await wait(() => row(closes)?.textContent.includes('调用前失败') && row(closes).textContent.includes('已发起 0 次'), 'revoked receipt in task detail');
    result.tasks.revoked = {id:revoked.id, activity:revoked.metadata.tool_activity};
    await stage('revoked');
    result.checks.push('Revocation during the first tool blocked the second before dispatch and retained the first result');

    const cancelId = (await submit([delayed,empty])).id;
    await actuallyStarted(2);
    await openRecord(cancelId);
    await wait(() => row(delayed)?.textContent.includes('已发起，等候回执'), 'in-flight dispatch in task detail');
    const cancel = [...$('record-detail').querySelectorAll('button')].find(button => button.textContent === '取消运行');
    assert(cancel, 'Cancel action is missing from task detail');
    cancel.click();
    const canceled = await terminal(cancelId);
    assert(canceled.status.state === 'canceled' && !canceled.artifacts.length
      && JSON.stringify(states(canceled)) === '[["canceled",1],["not_called",0]]',
    'Canceled task must distinguish the dispatched tool from the untouched selection');
    await wait(() => row(delayed)?.textContent.includes('任务取消时未取得回执') && row(empty)?.textContent.includes('未调用'),
      'canceled and untouched tools in task detail');
    result.tasks.canceled = {id:canceled.id, activity:canceled.metadata.tool_activity};
    result.checks.push('Cancel action kept the dispatched attempt, did not send the other tool and created no report');
    await stage('canceled');

    settings.limits.timeout_seconds = 5;
    await api('settings','PUT',settings);
    const timeoutId = (await submit([delayed,empty])).id;
    await actuallyStarted(3);
    const expired = await terminal(timeoutId);
    assert(expired.status.state === 'failed' && expired.metadata.error.code === 'TASK_TIMEOUT' && !expired.artifacts.length
      && JSON.stringify(states(expired)) === '[["interrupted",1],["not_called",0]]',
    'A timed-out task must retain the attempt without creating a tool result');
    await openRecord(timeoutId);
    await wait(() => row(delayed)?.textContent.includes('任务结束时未取得回执') && row(empty)?.textContent.includes('未调用'),
      'timed-out tools in task detail');
    const calls = await observed();
    assert(calls.map(item => item.tool).join() === 'empty_context,delayed_context,delayed_context,delayed_context'
      && calls.every(item => JSON.stringify(item.arguments) === JSON.stringify({subject:prediction.subject})),
    'Tool server observations do not match recorded attempts');
    result.tasks.timeout = {id:expired.id, activity:expired.metadata.tool_activity};
    result.calls = calls;
    result.checks.push('A timed-out task kept the dispatched attempt and exposed the untouched selection without a report');
    await stage('timed-out');
    result.stage = 'passed';
  })().catch(error => Object.assign(result, {stage:'failed',error:error.stack}));
})();
