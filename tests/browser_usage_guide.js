/* Run through gstack /browse on :8965, using browser_console_fixture.py --mock-delay 1. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8965') throw Error('Use the disposable guide fixture');
  const stages = [];
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const visible = element => element?.checkVisibility() && !element.closest('[inert]');
  async function wait(read, label) {
    for (let i = 0; i < 270; i++) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error(label + ' · ' + $('notice').textContent);
  }
  const click = (node, label) => {
    assert(visible(node) && !node.disabled, 'Action unavailable: ' + label);
    node.click();
  };
  const button = (host, label) => [...host.querySelectorAll('button')]
    .find(item => item.textContent.trim() === label && visible(item));
  const press = (host, label) => click(button(host, label), label);
  const set = (field, value) => {
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles: true}));
  };
  const chapter = name => document.querySelector(`[data-guide-chapter="${name}"]`);
  const topic = id => document.querySelector(`.guide-index [data-guide-topic="${id}"]`).click();
  const path = (mode, extras = {}) => ({...AnalysisMode.capture(), mode, ...extras});
  const record = id => $('record-list').querySelector(`[data-task-id="${id}"]`);
  const originalFetch = window.fetch, originalConfirm = window.confirm;
  function openGuide() {
    click($('account-toggle'), 'Avatar menu');
    click($('account-guide'), 'Usage guide');
  }
  function selectMode(mode) {
    click(document.querySelector(`#rail-modes [data-desktop-mode="${mode}"]`), mode);
  }

  window.usageGuideQA = {stage: 'running', stages};
  (async () => {
    await wait(() => consoleConfigState === 'ready' && AnalysisMode.capture().owner && history.state?.analysisMode, 'Console bootstrap');
    openGuide();
    assert(location.hash === '#overview' && document.activeElement === $('guide-heading'), 'Avatar menu did not open and focus the guide');
    await wait(() => !$('guide-readiness').textContent.includes('正在读取'), 'Model readiness');
    assert(visible(chapter('start')) && chapter('start').textContent.includes('发送消息'), 'First-run instructions unavailable');
    const query = $('guide-query');
    set(query, 'ＱＡ无匹配章节');
    assert($('guide-search-status').textContent.includes('没有匹配'), 'Lookup empty state missing');
    set(query, '模型密钥');
    assert($('guide-search-links').querySelector('a').textContent === '设置与个人资料', 'Lookup did not prioritize the model settings alias');
    set(query, 'ＡＰＩ 密钥');
    assert($('guide-search-links').querySelector('.hint').textContent.includes('API 密钥'), 'Lookup did not include context');
    set(query, '本轮准备，继续核对');
    assert($('guide-search-links').querySelector('a').textContent === '专家模式', 'Lookup did not resolve punctuation-separated words');
    $('guide-search').requestSubmit();
    assert(location.hash === '#overview/experts' && document.activeElement === $('guide-experts-title'), 'Lookup did not focus the expert chapter');
    assert($('guide-search-results').hidden && chapter('experts').textContent.includes('尚缺资料'), 'Expert guide content or lookup reset missing');
    press(chapter('experts'), '打开专家目录');
    await wait(() => location.hash === '#settings/experts' && visible($('expert-search')), 'Expert directory shortcut');
    history.back();
    await wait(() => location.hash === '#overview/experts' && visible(chapter('experts')), 'Expert chapter back navigation');
    topic('start');
    const originalSettings = await api('settings');
    const selected = AnalysisMode.read('model', 'standard') || 'synthetic-model-no-key';
    window.fetch = (url, options) => {
      if (url === '/api/settings') return Promise.resolve(Response.json({...originalSettings,
        agents:{...originalSettings.agents,main:{...originalSettings.agents.main,model_id:selected}}}));
      if (url === '/api/models') return Promise.resolve(Response.json([{id:selected,name:'验收模型',enabled:true,
        provider:'openai_compatible',has_secret:false,input_usd_per_million:1,output_usd_per_million:1}]));
      return originalFetch(url, options);
    };
    await ConsoleGuide.load();
    assert($('guide-readiness').textContent.includes('缺少 API 密钥'), 'Incomplete model was presented as ready');
    window.fetch = originalFetch;
    const previousModel = AnalysisMode.read('model', 'standard');
    AnalysisMode.write('model', 'deleted-guide-model', 'standard');
    window.fetch = (url, options) => url === '/api/models' ? Promise.resolve(Response.json([
      {id:'guide-ready-mock', name:'另一个可用模型', provider:'mock', enabled:true}
    ])) : originalFetch(url, options);
    await ConsoleGuide.load();
    assert($('guide-readiness').textContent.includes('本轮所选模型已删除'), 'Missing explicit model was treated as no selection');
    click($('guide-model'), 'Check deleted model');
    await wait(() => location.hash === '#settings/models' && visible($('models')), 'Deleted model recovery destination');
    AnalysisMode.write('model', previousModel ?? null, 'standard');
    window.fetch = originalFetch;
    history.back();
    await wait(() => location.hash === '#overview', 'Return from model recovery');
    stages.push('guide-search-expert-destination-and-missing-model-key');
    window.fetch = (url, options) => url === '/api/settings'
      ? Promise.resolve(Response.json({error: {message: '合成配置读取失败'}}, {status: 503})) : originalFetch(url, options);
    await ConsoleGuide.load();
    assert($('guide-readiness').textContent.includes('读取失败') && visible($('guide-retry')) && visible($('steps')),
      'Config failure must show a retry without hiding instructions');
    assert(!$('guide-task').textContent.includes('读取失败'), 'Config failure affected independent task state');
    window.fetch = originalFetch;
    click($('guide-retry'), 'Retry status');
    await wait(() => !$('guide-readiness').textContent.includes('正在读取') && $('guide-retry').hidden, 'Config recovery');
    window.fetch = (url, options) => url === '/api/tasks/records?limit=1'
      ? Promise.resolve(Response.json({items: [{id: 'synthetic-failure', status: {state: 'failed'},
        metadata: {mode: 'standard', request: {subject: '故障样本'}}}]})) : originalFetch(url, options);
    await ConsoleGuide.load();
    assert($('guide-task').textContent.includes('失败') && !$('guide-task').textContent.includes('报告可查看'),
      'Failed task was presented as a readable report');
    window.fetch = originalFetch;
    stages.push('avatar-route-model-and-independent-error');

    // Preserve an existing ordinary draft while the guide creates a separate example.
    click($('start-analysis'), 'Ordinary workbench');
    const draftId = await Workbench.newAnalysis();
    const draft = '原会话的草稿应保留';
    set($('p-model-version'), 'partial-draft-fixture');
    openGuide();
    await wait(() => $('guide-draft').textContent.includes('有保留'), 'The guide did not recognize a partially filled forecast');
    click($('start-analysis'), 'Back to ordinary workbench');
    set($('conversation-message'), draft);
    openGuide();
    let release, posted, returned = false;
    const delayed = new Promise(resolve => { release = resolve; });
    window.fetch = (url, options) => {
      const reply = originalFetch(url, options);
      if (url !== '/api/conversations' || options?.method !== 'POST') return reply;
      posted = true;
      return Promise.all([reply, delayed]).then(([response]) => { returned = true; return response; });
    };
    window.confirm = () => true;
    click($('try-sample'), 'Delayed offline sample');
    try {
      await wait(() => posted, 'Sample did not reach conversation creation');
      topic('knowledge');
      press(chapter('knowledge'), '打开知识库');
      release();
      await wait(() => returned && !$('try-sample').disabled, 'Delayed sample response did not settle');
      assert(location.hash === '#knowledge' && $('conversation-id').value === draftId, 'Delayed sample changed the chosen page or conversation');
    } finally { release(); window.fetch = originalFetch; }
    openGuide();
    window.confirm = () => true;
    click($('try-sample'), 'Offline sample');
    await wait(() => AnalysisMode.active() === 'standard' && $('p-subject').value === 'DEMO.SZ' &&
      $('conversation-id').value !== draftId && !$('try-sample').disabled, 'Sample filled a separate conversation');
    window.confirm = originalConfirm;
    assert(AnalysisMode.read(draftKey(draftId), 'standard')?.message === draft, 'Guide sample overwrote the ordinary draft');
    assert(Workbench.result()?.status.state !== 'working', 'Sample ran before the user sent the question');
    set($('conversation-message'), '请概括预测方向、依据和主要风险');
    click($('analysis-send'), 'Send example');
    const accepted = await wait(() => Workbench.result()?.id && Workbench.result(), 'Task accepted');
    click($('desktop-feedback-action'), 'View progress');
    assert(visible($('analysis-pane-progress')), 'Progress opened the wrong pane');
    await wait(() => Workbench.result()?.id === accepted.id && Workbench.result().status.state === 'completed', 'Offline task completed');
    click($('desktop-feedback-action'), 'Read report');
    await wait(() => visible($('analysis-pane-report')) && $('report').textContent.includes('DEMO.SZ'), 'Workbench report');
    openGuide();
    topic('records');
    press(chapter('records'), '普通模式任务记录');
    set($('record-query'), 'DEMO.SZ');
    click(await wait(() => record(accepted.id), 'Task records find the same analysis'), 'Open task');
    await wait(() => $('record-detail').querySelector('.record-events li'), 'Execution history');
    press($('record-detail'), '查看报告与证据');
    await wait(() => Workbench.result()?.id === accepted.id && visible($('analysis-pane-report')) &&
      $('report').textContent.includes('DEMO.SZ'), 'Persisted report');
    click(await wait(() => document.querySelector('.desktop-report-back'), 'Report return action'), 'Return to task records');
    await wait(() => visible(record(accepted.id)) && document.activeElement === record(accepted.id),
      'Report path lost the original record focus');
    assert($('record-query').value === 'DEMO.SZ', 'Report path lost the original search');
    stages.push('ordinary-isolated-example-progress-report-and-history');

    openGuide();
    selectMode('focus');
    await wait(() => visible($('guide-recent')) && $('guide-task').textContent.includes('报告可查看'), 'Ordinary report readiness in professional mode');
    $('guide-recent').focus();
    click($('guide-recent'), 'Recent ordinary task');
    await wait(() => location.hash === '#records/task/' + accepted.id && AnalysisMode.active() === 'standard' &&
      $('record-detail').textContent.includes(accepted.id), 'Recent task route did not switch to its mode');
    history.back();
    await wait(() => location.hash === '#overview' && AnalysisMode.active() === 'professional' &&
      document.activeElement === $('guide-recent'), 'History returns to guide, original mode and recent-task focus');

    topic('workflows');
    press(chapter('workflows'), '打开专业模式流程目录');
    await wait(() => visible($('wfcat-new')) && AnalysisMode.active() === 'professional', 'Professional directory');
    click($('wfcat-new'), 'New flow');
    const pick = type => wait(() => [...$('workflow-node-library').querySelectorAll(`[data-node-type="${type}"]`)]
      .find(item => visible(item) && !item.disabled), 'Library: ' + type);
    click(await pick('input'), 'User input');
    const graph = () => DesktopWorkbench.canvasSnapshot().graph;
    const start = graph().nodes.find(node => node.data.type === 'input');
    const card = id => document.querySelector(`[data-workflow-node="${id}"]`);
    click(card(start.id).querySelector('.out[data-port="value"]'), 'Start output port');
    click(await pick('output'), 'Output node');
    const output = graph().nodes.find(node => node.data.type === 'output');
    assert(graph().edges.some(edge => edge.source === start.id && edge.target === output.id), 'Output was not wired to input');
    const panel = $('desktop-node-config');
    click(panel.querySelector('[aria-label="添加输出变量"]'), 'Add output field');
    set(panel.querySelector('[aria-label="输出变量名"]'), 'result');
    click(panel.querySelector('[aria-label="选择输出变量来源"]'), 'Select output source');
    click(await wait(() => document.querySelector(`.workflow-knowledge-popup:popover-open [data-ref="${start.id}.message"]`),
      'Start message variable'), 'Use start message');
    press(panel, '保存节点');
    press($('desktop-focus'), '校验流程');
    const validation = await wait(() => document.querySelector('dialog.workflow-issues[open]'), 'Validation receipt');
    assert(validation.textContent.includes('校验通过'), validation.textContent);
    validation.close();
    click($('desktop-workflow-save'), 'Save flow');
    const save = await wait(() => document.querySelector('dialog.workflow-chat-dialog[open] form'), 'Save dialog');
    const name = '需求回显 ' + crypto.randomUUID().slice(0, 6);
    set(save.elements.name, name);
    press(save, '保存流程版本');
    const cardInDirectory = await wait(() => [...document.querySelectorAll('.wfcat-card')].find(node =>
      visible(node) && node.textContent.includes(name)), 'Saved workflow in directory');
    click(cardInDirectory, 'Reopen saved workflow');
    press($('desktop-focus'), '运行流程');
    const run = await wait(() => document.querySelector('[data-workflow-run-form][open] form'), 'Canvas run form');
    set(run.elements.message, '本地流程验收');
    press(run, '开始运行');
    const flowTask = await wait(async () => {
      const page = await api('tasks/records?limit=4', 'GET', undefined, undefined, path('professional'));
      return page.items.find(item => item.metadata.workflow?.flow?.name === name && item.status.state === 'completed');
    }, 'Local workflow completed');
    assert(JSON.stringify(flowTask.artifacts).includes('本地流程验收'), 'Workflow output did not echo the input');
    openGuide();
    topic('records');
    press(chapter('records'), '专业模式任务记录');
    set($('record-query'), name);
    click(await wait(() => record(flowTask.id), 'Locate professional history'), 'Read professional run');
    await wait(() => $('record-detail').textContent.includes('本地流程验收'), 'Professional output history');
    stages.push('professional-create-wire-validate-save-run-and-history');

    const links = [
      ['knowledge', '打开知识库', '#knowledge', () => visible($('knowledge-section')) || document.body.dataset.view === 'knowledge'],
      ['tools', '打开工具中心的 MCP 列表', '#tools', () => document.querySelector('[data-tools-tab=mcp]').getAttribute('aria-selected') === 'true'],
      ['settings', '打开模型服务', '#settings/models', () => visible($('models'))],
      ['settings', '打开个人资料', '#profile', () => visible($('profile-heading'))],
      ['mail', '打开邮件与授权', '#settings', () => visible($('mail-allowlist'))],
      ['memory', '打开记忆管理', '#settings/memory', () => visible($('memory-policy'))],
      ['personalization', '打开界面主题', '#personalization', () => visible($('personalization-themes'))],
      ['personalization', '打开地球仪', '#personalization/globe', () => visible($('personalization-globe'))],
      ['workflows', '打开专业模式当前画布', '#workflow-canvas', () => visible($('desktop-workflow-canvas'))],
      ['workflows', '打开专业模式流程对话', '#workflow-chat', () => visible($('workflow-chat'))]
    ];
    for (const [section, label, url, target] of links) {
      openGuide();
      topic(section);
      assert(document.activeElement === chapter(section).querySelector('h2'), 'Chapter did not receive keyboard focus');
      press(chapter(section), label);
      await wait(() => location.hash === url && target(), 'Shortcut: ' + label);
      history.back();
      await wait(() => location.hash === '#overview/' + section && visible(chapter(section)), 'Restore guide section');
    }
    history.forward();
    await wait(() => location.hash === '#workflow-chat' && visible($('workflow-chat')), 'Forward restores shortcut destination');
    history.back();
    await wait(() => location.hash === '#overview/workflows', 'Deep guide chapter restored');
    stages.push('all-module-shortcuts-keyboard-and-history');
    window.usageGuideQA = {stage: 'passed', stages};
  })().catch(error => {
    window.usageGuideQA = {stage: 'failed', stages, error: error.stack};
  }).finally(() => {
    window.fetch = originalFetch;
    window.confirm = originalConfirm;
  });
})();
