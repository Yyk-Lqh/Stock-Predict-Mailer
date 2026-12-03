/* Run via gstack browse on browser_console_fixture.py --port 8946. Re-run after stage reload. */
(async () => {
  const $ = id => document.getElementById(id);
  const checkpoint = 'standard-console-recovery-checkpoint';
  const firstDraft = '甲会话刷新后继续追问';
  const secondDraft = '乙会话独立保存的草稿';
  const notice = () => $('notice').textContent;
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const wait = async (condition, message) => {
    for (let attempt = 0; attempt < 250; attempt++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw Error(`${message} · ${notice()}`);
  };
  const set = (id, value) => {
    const input = $(id);
    input.value = value;
    input.dispatchEvent(new Event('input', {bubbles:true}));
    input.dispatchEvent(new Event('change', {bubbles:true}));
  };
  const create = async () => {
    const previous = $('conversation-id').value;
    $('new-analysis').click();
    await wait(() => $('conversation-id').value && $('conversation-id').value !== previous && !$('new-analysis').disabled,
      '新建会话失败');
    return $('conversation-id').value;
  };
  const select = async id => {
    const row = () => $('sidebar-sessions').querySelector(`[data-conversation="${id}"]`);
    if (!row()) $('sessions-refresh').click();
    await wait(row, '会话列表缺少指定会话');
    row().click();
    await wait(() => $('conversation-id').value === id && !$('task-form').inert, '会话恢复失败');
  };
  const realFetch = window.fetch;
  let gate, release, received, held, armed;
  const holdOne = () => {
    gate = new Promise(resolve => { release = resolve; });
    received = ''; held = false; armed = true;
  };
  window.standardRecoveryQA = {stage:'starting'};
  try {
    assert(location.port === '8946', '请使用一次性测试服务');
    await wait(() => consoleConfigState === 'ready' && memoryKey && history.state?.analysisMode === AnalysisMode.active(),
      '控制台未就绪');
    const saved = JSON.parse(sessionStorage.getItem(checkpoint) || 'null');
    if (saved) {
      await wait(() => AnalysisMode.active() === 'standard' && $('conversation-id').value === saved.first &&
        !$('task-form').inert && Workbench.result()?.id === saved.followup, '刷新未恢复甲会话及最新任务');
      assert($('conversation-message').value === firstDraft, '甲会话草稿在刷新后丢失');
      await select(saved.second);
      assert($('conversation-message').value === secondDraft && !Workbench.result(), '乙会话在刷新后串用了甲会话的草稿或任务');
      await select(saved.first);
      assert($('conversation-message').value === firstDraft && Workbench.result()?.id === saved.followup, '回到甲会话时定位或草稿改变');
      sessionStorage.removeItem(checkpoint);
      window.standardRecoveryQA = {...saved, stage:'passed'};
      return;
    }
    document.querySelector('[data-desktop-mode="hall"]').click();
    $('sidebar').querySelector('[data-view="analysis"]').click();
    await wait(() => AnalysisMode.active() === 'standard' && document.body.dataset.view === 'analysis', '进入普通模式失败');
    const first = await create();
    $('desktop-sample').click();
    await wait(() => $('task-data').value.includes('console-mock') && !$('desktop-sample').disabled, '未准备离线示例');
    const second = await create();
    set('conversation-message', secondDraft);
    await select(first);
    window.fetch = async (url, options) => {
      if (!armed || url !== '/api/tasks' || options?.method !== 'POST') return realFetch(url, options);
      armed = false;
      held = true;
      await gate;
      const response = await realFetch(url, options);
      received = (await response.clone().json()).id;
      return response;
    };
    holdOne();
    set('conversation-message', '甲会话先停住创建请求，再从乙会话返回');
    $('analysis-send').click();
    await wait(() => held, '未截获任务创建请求');
    await select(second);
    assert($('conversation-message').value === secondDraft, '切换时改写了乙会话草稿');
    await select(first);
    assert(!Workbench.result(), '服务端创建前不应出现任务');
    release();
    await wait(() => !pendingSubmissions.has('standard') && received && Workbench.result()?.id === received,
      '返回甲会话后未应用迟到的任务回执');
    assert(!$('conversation-message').value, '甲会话已发送输入仍在草稿');
    const initial = received;
    await wait(() => Workbench.result()?.status.state === 'completed' && $('conversation-turns').children.length === 1,
      '第一轮报告未完成');

    holdOne();
    set('conversation-message', '甲会话第二轮发送时回看旧报告');
    $('analysis-send').click();
    await wait(() => held, '未截获追问任务创建请求');
    const revision = Workbench.revision('standard');
    $('conversation-turns').querySelector('button').click();
    await wait(() => Workbench.revision('standard') > revision && AnalysisInput.pane() === 'report', '旧报告未打开');
    release();
    await wait(() => !pendingSubmissions.has('standard') && received && $('conversation-turns').children.length === 2,
      '迟到追问未追加历史');
    assert(Workbench.result()?.id === initial, '迟到任务覆盖了主动回看的旧报告');
    const followup = received;
    set('conversation-message', firstDraft);
    await select(second);
    assert($('conversation-message').value === secondDraft, '第二轮回执改写了乙会话草稿');
    await select(first);
    assert($('conversation-message').value === firstDraft && Workbench.result()?.id === followup, '重选甲会话未定位到最新任务');
    const evidence = {first, second, initial, followup};
    sessionStorage.setItem(checkpoint, JSON.stringify(evidence));
    window.standardRecoveryQA = {...evidence, stage:'reload'};
  } catch (error) {
    window.standardRecoveryQA = {stage:'failed', error:error.message, stack:error.stack};
  } finally {
    release?.();
    window.fetch = realFetch;
  }
})();
