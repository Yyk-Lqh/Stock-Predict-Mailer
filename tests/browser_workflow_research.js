/* Run with browser_console_fixture.py --stock-fixture on port 20188. */
(() => {
  if (location.origin !== 'http://127.0.0.1:20188') throw Error('Use the disposable workflow fixture');
  const wait = async (check, message) => {
    for (let i = 0; i < 240; i++) {
      const value = check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error(message);
  };
  const stage = async name => {
    window.researchWorkflowQA = {stage:name};
    await wait(() => window.researchWorkflowContinue === name, 'Screenshot gate timed out: ' + name);
  };
  const action = (host, name) => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === name);
  const messages = () => $('workflow-chat-messages');
  const answer = () => messages()?.querySelector('figure img')?.naturalWidth > 0 && messages().textContent.includes('1490.0');
  const mailDialog = name => [...document.querySelectorAll('.workflow-mail-dialog[open]')].find(dialog => dialog.ariaLabel === name);
  const sent = () => messages().textContent.includes('邮件已在本机生成模拟投递记录');
  const downloadButton = (host = messages()) => action(host, '下载研究报告');
  const historyRow = id => $('workflow-chat-history').querySelector(`[data-run="${id}"]`);
  const menu = () => document.querySelector('.wfcat-context-menu:popover-open');
  function openHistoryMenu(row) {
    row.dispatchEvent(new MouseEvent('contextmenu', {button:2, bubbles:true, cancelable:true, clientX:innerWidth - 5, clientY:innerHeight - 5}));
    const popup = menu();
    const bounds = popup?.getBoundingClientRect();
    if (!bounds || bounds.right > innerWidth || bounds.bottom > innerHeight) throw Error('History menu did not open within the viewport');
    return popup;
  }
  async function downloadReport(host, canceled = false) {
    const button = await wait(() => downloadButton(host), 'Research report download button missing');
    const anchorClick = HTMLAnchorElement.prototype.click;
    const createURL = URL.createObjectURL;
    let reportURL, reportBlob, downloaded;
    URL.createObjectURL = function (blob) {
      reportBlob = blob;
      return reportURL = createURL.call(this, blob);
    };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download?.endsWith('.html') && this.href === reportURL) downloaded = reportBlob.text();
      else anchorClick.call(this);
    };
    try {
      button.click();
      await wait(() => downloaded, 'Click did not start the report download');
      const html = await downloaded;
      if (!html.includes('1490.0') || !html.includes('600519.SH') || !html.includes('data:image/svg+xml')) {
        throw Error('Downloaded report is missing the saved answer or chart');
      }
      if (canceled && !html.includes('取消 · 已保留回答')) throw Error('Partial report did not identify the canceled run');
    } finally {
      HTMLAnchorElement.prototype.click = anchorClick;
      URL.createObjectURL = createURL;
    }
  }
  const card = name => [...document.querySelectorAll('.wfcat-card')]
    .find(item => !item.closest('.workflow-catalog').hidden && item.querySelector('h3')?.textContent === name);
  const enter = (id, value) => {
    const field = $(id);
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles:true}));
  };
  const key = 'research-workflow-fixture';
  window.researchWorkflowQA = {stage:'starting'};
  (async () => {
    await wait(() => memoryKey && window.WorkflowChat, 'Console not ready');
    if (sessionStorage.getItem(key)) {
      await wait(() => answer() && sent(), 'Reload did not replay the answer, chart and mail receipt');
      await downloadReport();
      const run = messages().querySelector('[data-run]').dataset.run;
      document.querySelector('.rail-nav [data-view="records"]').click();
      const row = await wait(() => $('record-list').querySelector(`[data-task-id="${run}"]`), 'Research task record missing');
      row.click();
      await downloadReport($('record-detail'));
      if (!$('record-detail').textContent.includes('模拟投递')) throw Error('Task details do not show the simulated mail receipt');
      $('workflow-chat-nav').click();
      const runRow = await wait(() => historyRow(run)?.checkVisibility() && historyRow(run), 'Research history row missing');
      const historyMenu = openHistoryMenu(runRow);
      for (const label of ['查看本次运行', '在画布查看本次运行', '下载研究报告', '复制任务 ID', '删除记录']) {
        if (!action(historyMenu, label)) throw Error('History menu missing: ' + label);
      }
      await stage('history-menu');
      await downloadReport(historyMenu);
      action(openHistoryMenu(historyRow(run)), '查看本次运行').click();
      await wait(() => historyRow(run)?.getAttribute('aria-pressed') === 'true', 'History menu did not select the run');
      historyRow(run).focus();
      historyRow(run).dispatchEvent(new KeyboardEvent('keydown', {key:'F10', shiftKey:true, bubbles:true, cancelable:true}));
      if (!menu()) throw Error('Keyboard could not open the history menu');
      action(menu(), '在画布查看本次运行').click();
      await wait(() => document.body.classList.contains('workflow-mobile-canvas') && document.querySelector('[data-workflow-node="mail"]'), 'History menu did not open the canvas');
      $('workflow-chat-nav').click();
      await wait(() => historyRow(run)?.checkVisibility(), 'History did not restore after returning from the canvas');
      action(openHistoryMenu(historyRow(run)), '删除记录').click();
      const confirmation = () => document.querySelector('dialog[aria-label="删除运行记录"][open]');
      action(confirmation(), '取消').click();
      if (!historyRow(run)) throw Error('Cancel removed the history row');
      action(openHistoryMenu(historyRow(run)), '删除记录').click();
      await stage('history-delete');
      action(confirmation(), '确认删除').click();
      await wait(() => !historyRow(run) && !messages().querySelector(`[data-run="${run}"]`), 'Deleted run still appears in the conversation');
      const requestScope = {...AnalysisMode.capture(), mode:'professional'};
      const saved = await api('workflows/definitions/stock-research/runs', 'GET', undefined, undefined, requestScope);
      if (saved.items.some(item => item.id === run)) throw Error('Deleted run remains in the saved history');
      enter('workflow-chat-input-review', 'false');
      enter('workflow-chat-input-chart', 'true');
      enter('workflow-chat-message', '600519.SH 下一交易日如何？请画走势图。');
      (await wait(() => !$('workflow-chat-send').disabled && $('workflow-chat-send'), 'Composer did not reopen')).click();
      const pending = await wait(() => mailDialog('确认邮件发送'), 'Cancel test did not reach mail confirmation');
      pending.close();
      const stop = await wait(() => action(messages(), '取消运行'), 'Cannot cancel the waiting research run');
      stop.click();
      await downloadReport(messages(), true);
      await stage('canceled-report');
      $('workflow-canvas-nav').click();
      const tile = await wait(() => card('股票综合研究'), 'Reloaded research card missing');
      tile.click();
      const runButton = await wait(() => action($('desktop-focus'), '运行流程'), 'Canvas run action missing');
      runButton.click();
      const runForm = await wait(() => document.querySelector('[data-workflow-run-form][open]'), 'Canvas run form missing');
      runForm.querySelector('[name="message"]').value = '运行画布上的 600519.SH 综合研究';
      await wait(() => !runForm.querySelector('[name="files"]').disabled, 'Canvas file selector did not finish loading');
      action(runForm, '开始运行').click();
      const canvasConfirm = await wait(() => mailDialog('确认邮件发送'), 'Canvas mail confirmation missing');
      action(canvasConfirm, '不用发送').click();
      await wait(() => !mailDialog('确认邮件发送'), 'Canvas confirmation did not close');
      sessionStorage.removeItem(key);
      window.researchWorkflowQA = {stage:'passed'};
      return;
    }
    DesktopWorkbench.setMode('focus');
    $('workflow-canvas-nav').click();
    const tile = await wait(() => card('股票综合研究'), 'Research card missing');
    if (!action(tile, '在对话中使用') || !card('股票问答 Agent') || !card('系统分析流程')) throw Error('Expected all three runnable templates');
    await stage('directory');
    tile.click();
    const tool = await wait(() => document.querySelector('[data-workflow-node="market"]'), 'Research tool node missing');
    for (const name of ['review', 'route', 'library', 'documents', 'excerpts', 'agent', 'output', 'mail_confirm', 'mail_recipient', 'mail']) {
      if (!document.querySelector(`[data-workflow-node="${name}"]`)) throw Error('Research node missing: ' + name);
    }
    await wait(() => {
      const from = document.querySelector('[data-workflow-node="question"]').getBoundingClientRect();
      const to = document.querySelector('[data-workflow-node="mail"]').getBoundingClientRect();
      return from.left >= 0 && to.right <= innerWidth;
    }, 'Initial canvas does not fit both ends of the graph');
    await stage('canvas');
    window.checkResearchCanvasNarrow = async () => {
      const runButton = await wait(() => action($('desktop-focus'), '运行流程'), 'Run action missing on narrow canvas');
      const toolbar = runButton.getBoundingClientRect();
      if (innerWidth !== 390 || toolbar.width <= 0 || toolbar.right > innerWidth || document.documentElement.scrollWidth > innerWidth) {
        throw Error('Run action or canvas exceeds the narrow viewport');
      }
      runButton.click();
      const runForm = await wait(() => document.querySelector('[data-workflow-run-form][open]'), 'Missing narrow run dialog');
      const bounds = runForm.getBoundingClientRect();
      return {fits:bounds.left >= 0 && bounds.right <= innerWidth, hasMessage:!!runForm.querySelector('[name=message]'),
        isolated:$('report-inspector').hidden && $('analysis-pane-input').hidden && !$('desktop-focus-data')};
    };
    await stage('canvas-narrow');
    document.querySelector('[data-workflow-run-form][open]').close();
    tool.click();
    await wait(() => $('desktop-node-config').textContent.includes('沪深日线'), 'Market plugin not shown in Tool settings');
    $('workflow-canvas-nav').click();
    const use = await wait(() => card('股票综合研究') && action(card('股票综合研究'), '在对话中使用'), 'Chat action missing');
    use.click();
    await wait(() => $('workflow-chat-input-focus') && $('workflow-chat-input-review'), 'Research controls missing');
    enter('workflow-chat-input-focus', '综合研究');
    enter('workflow-chat-input-chart', 'true');
    enter('workflow-chat-input-review', 'true');
    enter('workflow-chat-message', '结合资料研究 600519.SH 下一交易日走势，请画图');
    await wait(() => $('workflow-chat-send').disabled === false, 'Chat send unavailable');
    $('workflow-chat-send').click();
    const approve = await wait(() => action(messages(), '开始研究'), 'Human approval missing');
    if (answer()) throw Error('Research ran before approval');
    await stage('review');
    approve.click();
    await wait(answer, 'Research chart or answer missing');
    const confirm = await wait(() => mailDialog('确认邮件发送'), 'Mail confirmation did not open automatically');
    if (confirm.querySelector('input[type=email]')) throw Error('Recipient field shown before approval');
    if (downloadButton()) throw Error('Report download appeared before the run completed');
    await stage('mail-confirm');
    action(confirm, '需要发送').click();
    const recipient = await wait(() => mailDialog('填写收件邮箱'), 'Recipient dialog did not open');
    const address = recipient.querySelector('input[type=email]');
    address.value = 'other@example.invalid';
    action(recipient, '发送邮件').click();
    await wait(() => recipient.querySelector('[role=status]').textContent.includes('未获授权'), 'Unauthorized address did not show an error');
    address.value = 'qa@example.invalid';
    await stage('mail-recipient');
    action(recipient, '发送邮件').click();
    await wait(sent, 'Simulated mail receipt missing');
    await downloadReport();
    await stage('answer');
    sessionStorage.setItem(key, '1');
    window.researchWorkflowQA = {stage:'reload'};
  })().catch(error => { window.researchWorkflowQA = {stage:'failed', error:error.message}; });
})();
