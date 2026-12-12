/* gstack on the disposable console with delayed Mock responses. */
(async () => {
  const $ = id => document.getElementById(id);
  let panel, toolbar;
  const evidence = {width: innerWidth, menus: {}};
  window.standardComposerNarrowQA = {stage: 'starting'};
  const assert = (value, message) => { if (!value) throw Error(message); };
  async function wait(check, message) {
    for (let i = 0; i < 160; i++) {
      const result = check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error(message);
  }
  function rail(selector) {
    if ($('sidebar-toggle').getAttribute('aria-expanded') === 'false') $('sidebar-toggle').click();
    $('sidebar').querySelector(selector).click();
  }
  function measure() {
    const region = toolbar.getBoundingClientRect();
    return [...toolbar.querySelectorAll('button')].filter(button => button.getClientRects().length).map(button => {
      const {left, right, top, bottom} = button.getBoundingClientRect();
      assert(left >= region.left - 1 && right <= region.right + 1, `${button.id} 宽度超出工具栏`);
      assert(button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)), `${button.id} 被遮挡`);
      return {id: button.id, x: Math.round(left), right: Math.round(right), row: Math.round(top)};
    });
  }
  function menu(id, heading) {
    $(id).click();
    assert(!panel.hidden && panel.getAttribute('aria-label') === heading, `无法打开${heading}`);
    const {left, right, top, bottom} = panel.getBoundingClientRect();
    assert(left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight, `${heading}超出视口`);
    evidence.menus[id] = {left: Math.round(left), right: Math.round(right)};
  }
  try {
    assert([320, 390].includes(innerWidth) && location.port === '19918', '需要窄屏测试夹具');
    panel = $('composer-popover');
    toolbar = $('analysis-composer')?.querySelector('.analysis-composer-controls');
    assert(panel && toolbar, '控制台对话栏资源未加载');
    await wait(() => consoleConfigState === 'ready' && memoryKey && history.state?.analysisMode, '控制台尚未就绪');
    if (AnalysisMode.active() !== 'standard') rail('[data-desktop-mode="hall"]');
    if (innerWidth === 390 && document.documentElement.dataset.theme !== 'dark') {
      rail('#theme-toggle');
      if ($('sidebar-toggle').getAttribute('aria-expanded') === 'true') $('sidebar-toggle').click();
    }
    const initial = $('conversation-id').value;
    rail('#new-analysis');
    await wait(() => $('conversation-id').value && $('conversation-id').value !== initial && !$('new-analysis').disabled, '新建会话失败');
    evidence.theme = document.documentElement.dataset.theme;
    evidence.initial = measure();
    menu('analysis-data-open', '添加分析资料');
    ComposerControls.close(true);
    menu('composer-permission', '操作权限');
    ComposerControls.close(true);
    menu('composer-effort', '选择推理强度');
    ComposerControls.close(true);

    $('task-expert').value = 'retired-expert';
    ComposerControls.restoreTools(['fixture:retired-tool'], true);
    evidence.restored = measure();
    assert($('composer-expert').getAttribute('aria-label').includes('专家不可用'), '旧专家提示丢失');
    assert($('composer-tools').getAttribute('aria-label').includes('待复核'), '工具复核提示丢失');
    menu('composer-expert', '专家');
    [...panel.querySelectorAll('button')].find(button => button.textContent.startsWith('通用分析')).click();
    assert(document.activeElement === $('composer-expert'), '专家选择后没有归还焦点');
    menu('composer-tools', '本轮工具');
    await wait(() => panel.textContent.includes('旧版工具设置'), '旧工具提示无法读取');
    [...panel.querySelectorAll('button')].find(button => button.textContent === '清空本轮选择').click();
    ComposerControls.close(true);
    assert(document.activeElement === $('composer-tools') && !ComposerControls.toolSnapshot().length, '复核工具后没有恢复操作位置');

    $('desktop-sample').click();
    await wait(() => $('task-data').value.includes('console-mock') && !$('desktop-sample').disabled, '离线资料没有加载');
    $('conversation-message').value = '窄屏验收：核对预测依据与风险';
    $('conversation-message').dispatchEvent(new Event('input', {bubbles: true}));
    assert(!$('analysis-send').disabled, '发送不可用');
    $('analysis-send').click();
    const task = await wait(() => {
      const current = Workbench.result();
      return current?.status.state === 'working' && !$('task-cancel').disabled && current;
    }, '本地 Mock 任务未进入运行中');
    evidence.running = measure();
    const cancel = evidence.running.find(button => button.id === 'task-cancel');
    const send = evidence.running.find(button => button.id === 'analysis-send');
    assert(cancel && send && cancel.row === send.row, '停止按钮和发送按钮应在同一行');
    $('task-cancel').click();
    await wait(() => Workbench.result()?.id === task.id && Workbench.result().status.state === 'canceled', '取消没有写入任务记录');
    window.standardComposerNarrowQA = {stage: 'passed', ...evidence, task: {id: task.id, state: 'canceled'}};
  } catch (error) {
    window.standardComposerNarrowQA = {stage: 'failed', ...evidence, error: error.stack};
  }
})();
