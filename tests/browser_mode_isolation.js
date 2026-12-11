/* Run with gstack browse eval on the disposable fixture with --mock-delay 2. Run again after reload. */
(() => {
  if (location.hostname !== '127.0.0.1' || !['18768', '18769', '18770'].includes(location.port)) throw Error('Use the disposable console fixture');
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(test, message) {
    const deadline = Date.now() + 15000;
    do {
      const value = await test();
      if (value) return value;
      await sleep(50);
    } while (Date.now() < deadline);
    throw Error(message + ' · ' + $('notice').textContent);
  }
  const mode = value => document.querySelector(`#rail-modes [data-desktop-mode="${value}"]`).click();
  const nav = value => document.querySelector(`.rail-nav [data-view="${value}"]`).click();
  const scoped = mode => ({...AnalysisMode.capture(), mode});
  const row = id => $('record-list').querySelector(`[data-task-id="${id}"]`);
  const reportResponse = (id, mode) => fetch('/api/tasks/' + encodeURIComponent(id) + '/report', {
    headers:{'X-Memory-Key':memoryKey, 'X-Analysis-Mode':mode},
  });
  const button = (host, label) => [...(host?.querySelectorAll('button') || [])]
    .find(item => item.textContent.trim() === label && !item.disabled && item.checkVisibility());
  const draft = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('input', {bubbles:true})); };
  const sample = () => $('load-mock').click();
  function chooseModel(name) {
    window.ComposerControls.openModels();
    const option = [...$('composer-popover').querySelectorAll('button')].find(item => item.textContent === name);
    assert(option, 'Model choice missing: ' + name);
    option.click();
  }
  const task = () => { try { return JSON.parse($('task-output').textContent); } catch (_) { return null; } };
  const node = (id = 'prediction') => document.querySelector(`[data-workflow-node="${id}"]`);
  const canvas = () => $('desktop-workflow-surface').style.transform;
  const surface = name => document.querySelector(`[data-workflow-surface="${name}"]`).click();
  function debugInput() {
    surface('debug');
    node('main').click();
    [...document.querySelectorAll('#desktop-workflow-inspector button')].find(button => button.textContent === '单测所选节点').click();
    return document.querySelector('dialog.workflow-run-dialog[open]');
  }
  async function approvalAcrossModes(standardId) {
    mode('focus');
    const message = '模式切换后的独立人工确认';
    const professional = scoped('professional');
    const flow = await api('workflows/definitions', 'POST', {name:'模式隔离人工确认验收', graph:{version:2, nodes:[
      {id:'start', data:{type:'input', label:'输入', config:{fields:[]}}},
      {id:'approval', data:{type:'human', label:'复核', config:{prompt:'确认当前流程', fields:[],
        wait_seconds:180, channel:'webapp', actions:[{id:'confirm', label:'同意当前流程', style:'primary'}]}}},
      {id:'reply', data:{type:'answer', label:'回复', config:{template:'{{start.message}}'}}},
    ], edges:[{source:'start', target:'approval'}, {source:'approval', target:'reply', output:'confirm'}]}}, undefined, professional);
    $('workflow-canvas-nav').click();
    const card = await wait(() => [...document.querySelectorAll('.wfcat-card')].find(item =>
      item.querySelector('h3')?.textContent === flow.name), 'Human flow missing from the professional directory');
    card.querySelector('button[aria-haspopup="menu"]').click();
    const menu = await wait(() => document.querySelector('.wfcat-context-menu:popover-open'), 'Flow menu did not open');
    (await wait(() => button(menu, '在对话中使用'), 'Flow chat action missing')).click();
    await wait(() => AnalysisMode.active() === 'professional' && !$('workflow-chat-send').disabled,
      'Professional workflow composer not ready');
    draft('workflow-chat-message', message);
    $('workflow-chat-form').requestSubmit();
    const messages = $('workflow-chat-messages');
    const run = await wait(() => [...messages.querySelectorAll('[data-run]')]
      .find(item => button(item, '同意当前流程')), 'Workflow run did not ask for approval');
    const id = run.dataset.run, entry = () => messages.querySelector(`[data-run="${id}"]`);
    mode('hall');
    await wait(() => AnalysisMode.active() === 'standard' && !button(entry(), '同意当前流程'), 'Professional approval leaked into ordinary mode');
    const rejected = await api('tasks/' + encodeURIComponent(id) + '/continue','POST',{},undefined,scoped('standard'))
      .then(() => 200, error => error.status);
    assert(rejected === 403 || rejected === 404, 'Server accepted ordinary-mode approval of a professional run');
    nav('records');
    await wait(() => row(standardId), 'Ordinary history did not recover beside the paused run');
    assert(!row(id), 'Paused professional run appeared in ordinary history');
    mode('focus');
    $('workflow-chat-nav').click();
    (await wait(() => button(entry(), '同意当前流程'), 'Switching back did not restore the pending approval')).click();
    await wait(() => entry()?.querySelector('.wfchat-run-head strong')?.textContent === '已完成' &&
      entry().textContent.includes(message), 'Approved run did not complete in professional chat');
    return id;
  }
  async function identityAcrossModes(approvedId) {
    const owner = AnalysisMode.capture();
    const other = await api('memory/access','POST',{});
    mode('hall'); nav('analysis');
    draft('conversation-message', '原身份普通草稿');
    mode('focus'); nav('analysis');
    draft('conversation-message', '原身份专业草稿');
    await useMemoryKey(other.key, {owner:other.owner});
    mode('focus'); nav('analysis');
    assert(!$('conversation-message').value && !task(), 'New identity saw another professional draft or task');
    draft('conversation-message', '第二身份专业草稿');
    mode('hall'); nav('analysis');
    assert(!$('conversation-message').value && !task(), 'New identity saw another ordinary draft or task');
    draft('conversation-message', '第二身份普通草稿');
    const status = await api('tasks/' + encodeURIComponent(approvedId), 'GET', undefined, undefined, scoped('professional'))
      .then(() => 200, error => error.status);
    assert(status === 403 || status === 404, 'Second identity could read another owner’s run');
    await useMemoryKey(owner.key);
    mode('hall'); nav('analysis');
    assert($('conversation-message').value === '原身份普通草稿', 'Returning identity lost its ordinary draft');
    mode('focus'); nav('analysis');
    assert($('conversation-message').value === '原身份专业草稿', 'Returning identity lost its professional draft');
  }
  async function checkReportDownload(id, subject) {
    const originalClick = HTMLAnchorElement.prototype.click;
    const originalCreate = URL.createObjectURL;
    const files = new Map();
    URL.createObjectURL = function (blob) {
      const url = originalCreate.call(URL, blob);
      files.set(url, blob);
      return url;
    };
    let download;
    HTMLAnchorElement.prototype.click = function (...args) {
      if (this.download === `analysis-${id}.html`) download = files.get(this.href)?.text();
      return originalClick.apply(this, args);
    };
    const read = await wait(() => button($('record-detail'), '查看报告与证据'), 'Report entry unavailable in task history');
    try {
      read.click();
      const dialog = await wait(() => document.querySelector('.workflow-chat-dialog[open]'), 'Report preview did not open');
      (await wait(() => button(dialog, '下载原报告'), 'Report download button missing')).click();
      assert(await wait(async () => download && (await download).includes(subject), 'Downloaded report content mismatch'),
        'Download should contain the selected result');
      dialog.close();
    } finally {
      HTMLAnchorElement.prototype.click = originalClick;
      URL.createObjectURL = originalCreate;
    }
  }
  const submit = () => $('task-form').requestSubmit();
  const receipt = (mode, id, state) => {
    const value = task();
    return value?.metadata?.mode === mode && (!id || value.id === id) && (!state || value.status.state === state) && value;
  };
  const checkpoint = 'spm-mode-isolation-browser';
  window.modeIsolation = {state:'running'};
  (async () => {
    await wait(() => csrf && window.Workbench && document.querySelector('[data-desktop-mode="hall"]') &&
      document.body.dataset.view === 'analysis' && memoryKey, 'Control console not ready');
    const previous = JSON.parse(sessionStorage.getItem(checkpoint) || 'null');
    if (!previous) {
      await wait(() => settings && Array.isArray(profiles), 'Workspace configuration not ready');
      if (!settings.default_model_id) {
        const mock = await api('models', 'POST', {name:'Standard isolation mock', provider:'mock'});
        await api('settings', 'PUT', {...settings, default_model_id:mock.id});
        await refresh();
      }
      mode('hall');
      sample();
      const ordinaryModel = profiles.find(profile => profile.id === settings.default_model_id);
      assert(ordinaryModel?.provider === 'mock', 'Ordinary browser task must use the synthetic model');
      chooseModel(ordinaryModel.name);
      draft('p-subject', 'STANDARD.SZ');
      draft('conversation-message', '普通草稿');
      draft('task-knowledge-query', '普通选定资料');
      draft('task-knowledge-scope', 'local');
      draft('task-recipient', 'normal@example.invalid');
      $('facts-editor').open = true;
      const model = AnalysisMode.model();
      $('desktop-data').click();
      assert(!$('analysis-pane-input').hidden && !$('report-inspector').hidden,
        'Ordinary materials did not open from their normal entry');
      AnalysisMode.write('ui', {panel:'input', report:true, expanded:true}, 'professional');
      location.hash = 'workflow-canvas';
      await wait(() => AnalysisMode.active() === 'professional' && document.body.classList.contains('workflow-mobile-canvas'),
        'Direct canvas link did not activate professional mode');
      assert(!$('desktop-focus-data') && $('analysis-tab-input').hidden &&
        $('analysis-pane-input').hidden && $('report-inspector').hidden,
        'An old professional UI preference exposed the ordinary materials');
      AnalysisInput.open('input');
      assert($('analysis-pane-input').hidden && $('report-inspector').hidden,
        'A stale materials action opened the ordinary inspector in professional mode');
      AnalysisInput.open('report');
      assert($('report-inspector').hidden, 'Shared workbench report opened over the professional canvas');
      assert(AnalysisMode.active() === 'professional' && !$('task-recipient').value, 'Standard recipient leaked into the professional draft');
      sample();
      const professionalModel = await api('models', 'POST', {name:'Professional Mock ' + Date.now(), provider:'mock'});
      await refresh();
      chooseModel(professionalModel.name);
      draft('p-subject', 'PROFESSIONAL.SZ');
      draft('conversation-message', '专业草稿');
      draft('task-knowledge-query', '专业选定资料');
      draft('task-knowledge-scope', 'private');
      assert(!$('task-recipient').value, 'Standard recipient leaked into the professional draft');
      const debug = debugInput(), raw = debug.querySelector('textarea');
      const testInput = JSON.parse(raw.value);
      testInput.prediction.subject = 'DEBUG.SZ'; testInput.context = null;
      raw.value = JSON.stringify(testInput, null, 2);
      raw.dispatchEvent(new Event('input', {bubbles:true}));
      debug.close(); surface('edit');
      node().click();
      const nodeLabel = document.querySelector('#desktop-workflow-inspector [name="label"]');
      nodeLabel.value = '独立节点草稿'; nodeLabel.dispatchEvent(new Event('input', {bubbles:true}));
      const pre = parseFloat(node().style.left);
      node().dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true, cancelable:true}));
      assert(parseFloat(node().style.left) === pre + 8, 'Professional graph edit did not apply');
      document.querySelector('[data-viewport-action="zoom-in"]').click();
      const snapshot = {model, professionalModel:professionalModel.id, x:node().style.left, viewport:canvas()};
      for (let count = 0; count < 3; count++) {
        mode('hall');
        assert($('conversation-message').value === '普通草稿' && $('facts-editor').open &&
          !$('analysis-tab-input').hidden && !$('analysis-pane-input').hidden, 'Standard draft or expanded panel lost');
        assert($('task-knowledge-query').value === '普通选定资料' && $('task-knowledge-scope').value === 'local' &&
          $('task-recipient').value === 'normal@example.invalid' && AnalysisMode.model() === model, 'Standard model or source selection changed');
        mode('focus');
        assert($('conversation-message').value === '专业草稿' && node().style.left === snapshot.x && canvas() === snapshot.viewport,
          'Professional draft or viewport lost');
        assert($('task-knowledge-query').value === '专业选定资料' && $('task-knowledge-scope').value === 'private' && AnalysisMode.model() === snapshot.professionalModel,
          'Professional model or knowledge selection changed');
      }
      sessionStorage.setItem(checkpoint, JSON.stringify(snapshot));
      window.modeIsolation = {state:'reload', draft:true, viewport:true};
      return;
    }
    assert(AnalysisMode.active() === 'professional' && node().style.left === previous.x && canvas() === previous.viewport,
      'Professional graph or viewport missing after reload');
    assert($('conversation-message').value === '专业草稿' && AnalysisMode.model() === previous.professionalModel, 'Professional input missing on reload');
    assert(document.querySelector('#desktop-workflow-inspector [name="label"]').value === '独立节点草稿', 'Unsaved node configuration did not restore');
    const nodeSave = [...$('desktop-node-config').querySelectorAll('button[type="submit"]')]
      .find(item => item.textContent === '保存节点');
    assert(nodeSave, 'Restored node draft has no save action');
    nodeSave.click();
    const debug = debugInput();
    assert(debug, 'Debug form did not reopen after saving the restored node configuration');
    assert(JSON.parse(debug.querySelector('textarea').value).prediction.subject === 'DEBUG.SZ', 'Professional debug input did not restore');
    debug.close(); surface('edit');
    mode('hall');
    assert($('conversation-message').value === '普通草稿' && $('p-subject').value === 'STANDARD.SZ' && $('facts-editor').open,
      'Standard work missing on reload');
    draft('task-knowledge-query', '');
    const fetchNormally = window.fetch;
    let release, releaseProgress, standardId, heldProgress = false;
    const hold = new Promise(resolve => { release = resolve; });
    const holdProgress = new Promise(resolve => { releaseProgress = resolve; });
    window.fetch = async (url, init) => {
      if (standardId && String(url).startsWith('/api/tasks/' + standardId + '/events?') && !heldProgress) {
        heldProgress = true;
        await holdProgress;
        throw Error('stale standard progress response');
      }
      const response = await fetchNormally(url, init);
      if (url === '/api/tasks' && init?.method === 'POST' && init.headers['X-Analysis-Mode'] === 'standard' && response.ok) {
        standardId = (await response.clone().json()).id;
        await hold;
      }
      return response;
    };
    let pro, normal, professional;
    try {
      submit();
      await wait(() => standardId, 'Standard task did not reach the server');
      mode('focus');
      draft('task-knowledge-query', '');
      submit();
      pro = await wait(() => receipt('professional'), 'Professional run did not start during delayed standard submit');
      release();
      await wait(() => !pendingSubmissions.has('standard'), 'Delayed standard submit did not resolve');
      assert(task().id === pro.id && AnalysisMode.active() === 'professional', 'Delayed result replaced professional task');
      mode('hall');
      await wait(() => heldProgress, 'Standard task progress did not start');
      mode('focus');
      releaseProgress();
      await wait(() => receipt('professional', pro.id), 'Professional result lost during delayed standard progress');
      assert(!$('notice').textContent.includes('stale standard progress response'), 'A stale polling error surfaced in professional mode');
      mode('hall'); mode('focus'); mode('hall');
      normal = await wait(() => receipt('standard', standardId, 'completed'), 'Standard report was not restored');
      assert(normal.artifacts[0].parts[0].data.analysis.prediction.subject === 'STANDARD.SZ', 'Wrong standard report');
      mode('focus');
      professional = await wait(() => receipt('professional', pro.id, 'completed'), 'Professional report was not restored');
      assert(professional.artifacts[0].parts[0].data.analysis.prediction.subject === 'PROFESSIONAL.SZ', 'Wrong professional report');
      assert(professional.metadata.request.model_id === previous.professionalModel && normal.metadata.request.model_id === previous.model,
        'The server did not receive the models chosen by each mode');
      await wait(() => $('execution-events').childElementCount > 0, 'Run events not restored');
    } finally {
      release();
      releaseProgress();
      window.fetch = fetchNormally;
    }
    const normalConversation = normal.metadata.request.conversation_id;
    const proConversation = professional.metadata.request.conversation_id;
    assert(normalConversation && proConversation && normalConversation !== proConversation,
      'The modes did not create independent conversations');
    for (const [ownerMode, id, forbidden, message] of [
      ['standard', normalConversation, proConversation, '普通草稿'],
      ['professional', proConversation, normalConversation, '专业草稿'],
    ]) {
      const entries = await api('conversations?limit=100', 'GET', undefined, undefined, scoped(ownerMode));
      assert(entries.items.some(item => item.id === id) && entries.items.every(item => item.id !== forbidden),
        'Conversation list included another mode or omitted its own conversation');
      const conversation = await api('conversations/' + id, 'GET', undefined, undefined, scoped(ownerMode));
      assert(conversation.messages.some(turn => turn.message === message), 'Own conversation turn did not persist');
    }
    for (const [ownerMode, id, subject, other] of [
      ['standard', standardId, 'STANDARD.SZ', pro.id],
      ['professional', pro.id, 'PROFESSIONAL.SZ', standardId],
    ]) {
      const own = await reportResponse(id, ownerMode);
      assert(own.ok && (await own.text()).includes(subject), 'Own report was not readable');
      const foreign = await reportResponse(other, ownerMode);
      assert([403, 404].includes(foreign.status), 'Server allowed a cross-mode report read');
    }
    nav('records');
    await wait(() => row(pro.id), 'Professional record did not appear');
    assert(!row(standardId), 'Standard record appeared in professional history');
    draft('record-query', 'PROFESSIONAL.SZ');
    await wait(() => row(pro.id) && recordLoaded && !recordBusy, 'Professional search did not settle');
    mode('hall');
    await wait(() => row(standardId) && recordLoaded && !recordBusy, 'Standard history did not open in the current mode');
    assert(!row(pro.id) && !$('record-query').value, 'Professional record or filter crossed into standard history');
    draft('record-query', 'STANDARD.SZ');
    await wait(() => row(standardId) && recordLoaded && !recordBusy, 'Standard search did not settle');
    mode('focus');
    await wait(() => row(pro.id), 'Professional record did not restore after switching');
    assert(!row(standardId) && $('record-query').value === 'PROFESSIONAL.SZ', 'Professional filter was not restored');
    history.back();
    await wait(() => AnalysisMode.active() === 'standard' && row(standardId), 'Back did not restore ordinary history');
    assert(!row(pro.id) && $('record-query').value === 'STANDARD.SZ', 'Back mixed history data or filters');
    history.forward();
    await wait(() => AnalysisMode.active() === 'professional' && row(pro.id), 'Forward did not restore professional history');
    assert(!row(standardId) && $('record-query').value === 'PROFESSIONAL.SZ', 'Forward mixed history data or filters');
    row(pro.id).click();
    await wait(() => !$('record-detail').hidden && $('record-detail').textContent.includes('PROFESSIONAL.SZ'),
      'Professional record detail did not open');
    await checkReportDownload(pro.id, 'PROFESSIONAL.SZ');
    const draftGraph = JSON.stringify(DesktopWorkbench.canvasSnapshot().graph);
    const openCanvas = button($('record-detail'), '打开画布运行');
    assert(openCanvas, 'Unbound professional run did not offer canvas replay');
    openCanvas.click();
    await wait(() => location.hash === '#workflow-canvas' &&
      document.querySelector('button[data-workflow-surface=run]').getAttribute('aria-pressed') === 'true' &&
      button($('desktop-node-runtime'), '查看分析报告'), 'Historical run did not restore inside the canvas');
    assert($('report-inspector').hidden, 'History reopened the shared workbench inspector');
    window.modeIsolation = {state:'canvas-replay'};
    await wait(() => window.modeIsolationContinue === 'canvas-replay', 'Canvas replay screenshot gate timed out');
    button($('desktop-node-runtime'), '查看分析报告').click();
    const replayReport = await wait(() => document.querySelector('dialog[aria-label="分析报告"][open]:has(iframe)'),
      'Canvas did not load the historical report');
    assert(replayReport.querySelector('iframe').srcdoc.includes('PROFESSIONAL.SZ'), 'Canvas opened a different report');
    replayReport.close();
    surface('edit');
    assert(JSON.stringify(DesktopWorkbench.canvasSnapshot().graph) === draftGraph, 'Viewing a historical run changed the editable graph');
    history.back();
    await wait(() => document.body.dataset.view === 'records' && row(pro.id), 'Back did not return to professional records');
    mode('hall');
    await wait(() => row(standardId), 'Ordinary history did not return from professional detail');
    assert($('record-detail').hidden || !$('record-detail').textContent.includes('PROFESSIONAL.SZ'),
      'Professional detail remained visible in standard mode');
    const approved = await approvalAcrossModes(standardId);
    mode('hall');
    nav('analysis');
    await wait(() => receipt('standard', standardId), 'Standard run missing');
    $('draft-clear').click();
    assert(!$('conversation-message').value && !$('p-subject').value, 'Standard reset failed');
    mode('focus'); nav('analysis');
    await wait(() => receipt('professional', pro.id), 'Professional run lost after standard reset');
    assert(canvas() === previous.viewport && AnalysisMode.model() === previous.professionalModel, 'Standard reset affected professional canvas or model');
    mode('hall'); nav('records');
    const normalRow = await wait(() => row(standardId), 'Standard record missing');
    normalRow.click();
    const open = await wait(() => [...$('record-detail').querySelectorAll('button')].find(button =>
      ['打开分析会话','打开分析记录'].includes(button.textContent.trim())), 'Standard record action missing');
    open.click();
    await wait(() => receipt('standard', standardId, 'completed'), 'Standard record did not open its own mode');
    const confirm = window.confirm;
    window.confirm = () => true;
    try { await $('task-delete').onclick(); } finally { window.confirm = confirm; }
    assert(!task(), 'Standard result still displayed after deletion');
    const live = await api('tasks?order=desc&limit=100', 'GET', undefined, undefined, scoped('professional'));
    assert(live.items.some(item => item.id === pro.id) && !live.items.some(item => item.id === standardId), 'Task delete crossed modes');
    mode('focus');
    await wait(() => receipt('professional', pro.id), 'Professional result lost after standard deletion');
    draft('conversation-message', '专业模式取消验收');
    submit();
    const pending = await wait(() => task()?.id !== pro.id && receipt('professional'), 'Second professional run missing');
    await $('task-cancel').onclick();
    await wait(() => receipt('professional', pending.id, 'canceled'), 'Professional cancel did not apply');
    mode('hall');
    assert(!$('p-subject').value && !task(), 'Professional cancel changed standard workspace');
    const legacy = (await api('tasks?order=desc&limit=100')).items.find(item => item.metadata.mode === 'legacy');
    if (legacy) {
      await openRecord(legacy);
      assert(AnalysisMode.active() === 'legacy' && task()?.id === legacy.id && $('task-form').inert && $('task-delete').hidden,
        'Unclassified history did not remain readable');
      mode('hall');
      assert(!$('p-subject').value && !task(), 'Reading legacy history changed the standard workspace');
    }
    await identityAcrossModes(approved);
    for (const name of ['tools', 'knowledge', 'settings']) {
      if (name === 'settings') {
        $('account-toggle').click();
        $('account-settings').click();
      } else nav(name);
      assert(document.body.dataset.view === name, 'Shared navigation unavailable: ' + name);
    }
    assert(Array.isArray(await api('mcp')) && (await api('workflows/catalog')).system &&
      Array.isArray((await api('knowledge/documents')).items), 'Shared tools or knowledge API unavailable');
    nav('analysis');
    sessionStorage.removeItem(checkpoint);
    window.modeIsolation = {state:'passed', standard:standardId, professional:pro.id, canceled:pending.id, approved, separateIdentities:true};
  })().catch(error => { window.modeIsolation = {state:'failed', error:error.message, stack:error.stack}; });
  return 'Mode isolation checks started';
})()
