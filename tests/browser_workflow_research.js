/* Run with browser_console_fixture.py --stock-fixture. */
(() => {
  if (location.hostname !== '127.0.0.1') throw Error('Use the disposable workflow fixture');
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
    await stage('answer');
    sessionStorage.setItem(key, '1');
    window.researchWorkflowQA = {stage:'reload'};
  })().catch(error => { window.researchWorkflowQA = {stage:'failed', error:error.message}; });
})();
