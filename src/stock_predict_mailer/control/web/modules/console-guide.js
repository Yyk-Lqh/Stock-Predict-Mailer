/* Guide chapters are readable while their optional status requests are loading. */
window.ConsoleGuide = (() => {
  const root = document.querySelector?.('[data-view-pane="overview"]');
  const chapters = new Map(Array.from(root?.querySelectorAll('[data-guide-chapter]') || [],
    chapter => [chapter.dataset.guideChapter, chapter]));
  const positions = new Map();
  const guideVisible = () => document.body.dataset.view === 'overview';
  const normal = () => window.DesktopWorkbench.setMode('hall');
  const route = (view, panel, analysisMode) =>
    window.ConsoleNavigation.navigate(view, {panel, analysisMode, focus: true});
  const resolve = id => chapters.has(id) ? id : 'start';
  let active = 'start', visit = 0, scope, controller, retrying = false;
  let returningFocus;
  let configuration = {}, recent = {};
  const chosenModel = () => AnalysisMode.read('model', 'standard');
  const model = () => {
    const defaults = configuration.data?.settings;
    const id = chosenModel() || defaults?.agents?.main?.model_id || defaults?.default_model_id;
    return configuration.data?.models.find(profile => profile.id === id);
  };
  function records(tab, mode, task) {
    route('records', undefined, mode);
    if (mode) window.DesktopRecords.useRange(mode);
    if (task) window.DesktopRecords.openDetail(task, undefined, {replaceRoute: true});
    else if (tab === 'forecasts') window.DesktopRecords.selectTab(tab);
    else window.DesktopRecords.returnToTasks();
  }
  function draftReady() {
    const current = AnalysisMode.active() === 'standard' && !window.DesktopInteractions?.draftBlocked();
    const cid = AnalysisMode.read('position', 'standard')?.conversation;
    const draft = current ? draftSnapshot() : AnalysisMode.read(draftKey(cid || ''), 'standard');
    return Boolean(['p-subject', 'p-model-version', 'p-confidence'].some(key => draft?.form?.[key]) ||
      draft?.direction || draft?.message || draft?.constraints || draft?.facts?.length || draft?.numeric ||
      draft?.knowledge?.knowledge_query || draft?.tools?.length || draft?.format || draft?.controls_dirty ||
      draft?.expert && draft.expert !== 'general');
  }
  function render() {
    if (!guideVisible()) return;
    const current = AnalysisMode.sameOwner(scope);
    const status = current ? configuration.status : 'loading';
    const selected = current && model();
    let message = '正在读取模型配置…';
    if (status === 'failed') message = '模型配置读取失败，可重新读取状态。';
    if (status === 'ready') {
      message = !selected && chosenModel() ? '本轮所选模型已删除。打开普通工作台选择其他模型，或使用工作区配置。' :
        !selected ? '尚未选择普通模式的模型。可配置默认模型或使用离线示例。' :
        !selected.enabled ? selected.name + ' 已停用。打开普通工作台选择其他模型，或使用工作区配置。' :
        selected.provider === 'mock' ? 'Mock 离线示例 · ' + selected.name + '。可用合成资料验证流程。' :
        !selected.has_secret ? selected.name + ' 缺少 API 密钥，请在模型服务补齐。' :
        !modelConfigured(selected) ? selected.name + ' 缺少价格配置，请在模型服务补齐。' :
        '模型配置齐备 · ' + selected.name + '。外部连接结果以「测试连接」为准。';
    }
    $('guide-readiness').textContent = message;
    $('guide-draft').textContent = !AnalysisMode.capture().owner ? '本机身份暂未就绪。' :
      draftReady() ? '有保留的资料或问题。打开工作台核对，发送时会重新校验。' :
        '当前没有已填写的资料。可用示例或在工作台填写。';
    const task = current && recent.data;
    const taskStatus = current ? recent.status : 'loading';
    let taskLine = '正在读取普通模式任务…';
    if (taskStatus === 'failed') taskLine = '普通模式任务读取失败，可重新读取状态。';
    if (taskStatus === 'unavailable') taskLine = '本机身份暂未就绪，请刷新控制台。';
    if (taskStatus === 'ready') taskLine = '暂无普通模式任务。';
    if (task) {
      const state = task.status.state, result = task.artifacts?.[0]?.parts?.[0]?.data?.analysis;
      const detail = state === 'completed' ? (result ? (result.status === 'degraded' ? '报告可查看 · 分析已降级' : '报告可查看') : '当前无可读报告') : '';
      taskLine = [taskBrief(task).subject || '分析任务', TASK_STATE[state] || state, detail].filter(Boolean).join(' · ');
    }
    $('guide-task').textContent = taskLine;
    $('guide-retry').hidden = !current || !retrying && ![status, taskStatus].includes('failed');
    $('guide-recent').hidden = !task;
    if (returningFocus && !returningFocus.hidden) {
      if (document.activeElement === document.body) returningFocus.focus({preventScroll: true});
      returningFocus = null;
    }
  }
  async function load() {
    if (active !== 'start') return;
    controller?.abort();
    const request = new AbortController(), context = AnalysisMode.capture();
    scope = context;
    controller = request;
    configuration = {status: 'loading'};
    recent = {status: context.key ? 'loading' : 'unavailable'};
    render();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    const get = (path, context) => api(path, 'GET', undefined, signal, context);
    const record = async (promise, apply) => {
      let result;
      try { result = {status: 'ready', data: await promise}; }
      catch (_) { result = {status: 'failed'}; }
      if (controller !== request || !AnalysisMode.sameOwner(context)) return;
      apply(result);
      render();
    };
    const reads = [record(Promise.all([get('models', context), get('settings', context)])
      .then(([models, settings]) => ({models, settings})), value => { configuration = value; })];
    if (context.key) reads.push(record(get('tasks/records?limit=1', {...context, mode: 'standard'})
      .then(page => page.items[0]), value => { recent = value; }));
    await Promise.all(reads);
  }
  function showChapter(id) {
    const next = resolve(id);
    if (guideVisible() && next !== active) remember();
    active = next;
    for (const [key, chapter] of chapters) chapter.hidden = key !== active;
    for (const link of root.querySelectorAll('.guide-index [data-guide-topic]')) {
      if (link.dataset.guideTopic === active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    $('guide-topic').value = active;
    const top = positions.get(next);
    if (top) requestAnimationFrame(() => {
      if (guideVisible() && active === next) scrollTo({top, behavior: 'instant'});
    });
  }
  function remember() { positions.set(active, scrollY); visit++; returningFocus = null; }
  function saveReadingContext() {
    if (!guideVisible()) return;
    const focused = document.activeElement;
    const guide = {query: $('guide-query').value, top: scrollY, focus: root.contains(focused) ? focused.id : ''};
    history.replaceState({...history.state, guide}, '');
  }
  function restoreReadingContext(context) {
    returningFocus = null;
    const query = $('guide-query');
    query.value = context?.query || '';
    query.dispatchEvent(new Event('input'));
    if (!context) return;
    const destination = location.hash;
    requestAnimationFrame(() => {
      if (!guideVisible() || location.hash !== destination) return;
      const target = $(context.focus);
      if (target && root.contains(target)) {
        if (target.getClientRects().length) target.focus({preventScroll: true});
        else if (target.id === 'guide-recent') returningFocus = target;
      }
      scrollTo({top: context.top, behavior: 'instant'});
    });
  }
  function choose(id) {
    positions.delete(resolve(id));
    window.ConsoleNavigation.navigate('overview', {panel: id});
    chapters.get(active)?.querySelector('h2').focus({preventScroll: true});
  }
  function installSearch() {
    const form = $('guide-search'), query = $('guide-query'), results = $('guide-search-results');
    const status = $('guide-search-status'), list = $('guide-search-links');
    const normalize = value => value.normalize('NFKC').toLowerCase();
    const index = [...chapters].map(([id, article]) => {
      const title = article.querySelector('h2').textContent;
      const heading = normalize([title, article.dataset.guideKeywords || ''].join(' '));
      const lines = [...article.querySelectorAll('p, li, dd:not(.guide-troubleshooting dd), .guide-troubleshooting dt')]
        .filter(node => !node.closest('.guide-checks')).map(node => {
          const answer = node.tagName === 'DT' ? ' · ' + node.nextElementSibling.textContent : '';
          const value = (node.textContent + answer).trim().replace(/\s+/g, ' ');
          return {value, normalized: normalize(value)};
        });
      return {id, title, heading, lines, body: heading + ' ' + lines.map(line => line.normalized).join(' ')};
    });
    function search() {
      const terms = normalize(query.value).match(/[\p{L}\p{N}_]+/gu) || [];
      results.hidden = !terms.length;
      list.replaceChildren();
      if (!terms.length) { status.textContent = ''; return; }
      const hitCount = value => terms.filter(term => value.includes(term)).length;
      const matches = index.filter(item => terms.every(term => item.body.includes(term)))
        .map(item => {
          const preview = item.lines.reduce((best, line) =>
            hitCount(line.normalized) > hitCount(best.normalized) ? line : best, item.lines[0]);
          const score = (hitCount(normalize(item.title)) === terms.length ? 4 : 0) +
            (hitCount(preview.normalized) === terms.length ? 2 : 0) + Number(hitCount(item.heading) === terms.length);
          return {...item, preview, score};
        }).sort((first, second) => second.score - first.score);
      status.textContent = matches.length ? `找到 ${matches.length} 个章节` : '没有匹配的章节，可换用更简短的关键词。';
      for (const {id, title, preview: {value, normalized}} of matches) {
        const start = Math.max(0, normalized.indexOf(terms.find(term => normalized.includes(term)) || '') - 14);
        const entry = document.createElement('div');
        const link = text(entry, 'a', title, 'btn tiny');
        link.id = 'guide-match-' + id;
        link.href = id === 'start' ? '#overview' : '#overview/' + id;
        link.dataset.guideTopic = id;
        if (value) text(entry, 'p', (start ? '…' : '') + value.slice(start, start + 90) +
          (value.length > start + 90 ? '…' : ''), 'hint');
        list.append(entry);
      }
    }
    const clear = () => { query.value = ''; search(); };
    query.oninput = search;
    query.onkeydown = event => {
      if (event.key === 'Escape' && query.value) { event.preventDefault(); event.stopPropagation(); clear(); }
    };
    form.onsubmit = event => {
      event.preventDefault();
      list.querySelector('a')?.click();
    };
    return clear;
  }
  if (root) {
    [...root.querySelectorAll('a[data-guide-topic]')].forEach((link, index) => { link.id ||= 'guide-topic-link-' + index; });
    const clearSearch = installSearch();
    for (const button of root.querySelectorAll('[data-guide-route]')) {
      const chapter = button.closest('[data-guide-chapter]').dataset.guideChapter;
      const {guideRoute, guidePanel, guideMode} = button.dataset;
      button.id = ['guide-open', chapter, guideRoute, guidePanel || guideMode].filter(Boolean).join('-');
    }
    for (const group of root.querySelectorAll('[data-guide-group]')) {
      const options = document.createElement('optgroup');
      options.label = group.dataset.guideGroup;
      for (const link of group.querySelectorAll('a')) options.append(new Option(link.textContent, link.dataset.guideTopic));
      $('guide-topic').append(options);
    }
    $('guide-topic').onchange = event => choose(event.target.value);
    root.addEventListener('click', event => {
      const link = event.target.closest('[data-guide-topic]');
      if (link && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        choose(link.dataset.guideTopic);
        if (link.closest('#guide-search-results')) clearSearch();
      }
      const button = event.target.closest('[data-guide-route]');
      if (!button) return;
      const {guideRoute: view, guidePanel: panel, guideMode: mode} = button.dataset;
      if (view === 'records') records(panel, mode);
      else {
        route(view, panel, mode);
        if (view === 'tools' && panel === 'mcp') document.querySelector('[data-tools-tab="mcp"]').click();
      }
    });
  }
  $('guide-retry').onclick = async () => {
    const button = $('guide-retry');
    if (retrying) return;
    retrying = true;
    button.setAttribute('aria-busy', 'true');
    try {
      await load();
      if (document.activeElement === button && ![configuration.status, recent.status].includes('failed'))
        $('guide-readiness').focus({preventScroll: true});
    } finally {
      retrying = false;
      button.removeAttribute('aria-busy');
      render();
    }
  };
  $('guide-model').onclick = () => {
    const profile = model(), anyReady = configuration.data?.models.some(item => item.enabled && modelConfigured(item) &&
      (item.provider === 'mock' || item.has_secret));
    route('settings', !chosenModel() && !profile && anyReady ? 'settings' : 'models');
  };
  $('guide-recent').onclick = () => {
    if (AnalysisMode.sameOwner(scope) && recent.data) records('tasks', 'standard', recent.data);
  };
  $('start-analysis').onclick = () => route('analysis', undefined, 'standard');
  $('try-sample').onclick=async()=>{
    const button=$('try-sample');
    if(button.disabled)return;
    const fromGuide=guideVisible();
    const origin = visit, stillInGuide = () => guideVisible() && visit === origin;
    if(!fromGuide&&document.body.dataset.view!=='analysis')return;
    if(fromGuide&&draftReady()&&!confirm('保留当前普通模式草稿，并另开一个示例会话？'))return;
    if (fromGuide) saveReadingContext();
    const current=profiles.find(item=>item.enabled&&item.id===AnalysisMode.model());
    if(!fromGuide&&(window.AnalysisInput.currentPrediction()?.subject||current&&current.provider!=='mock')&&
      !confirm('准备示例会为当前模式选择 Mock 模型，并替换本轮预测与事实。当前问题会保留。继续？'))return;
    button.disabled=true;
    try{
      if(fromGuide)await normal();
      if(fromGuide&&!stillInGuide())return;
      const scope=AnalysisMode.capture();
      if(scope.mode==='legacy')return;
      const revision=window.Workbench.revision(scope.mode);
      const preferred=profiles.find(item=>item.id===AnalysisMode.model());
      let mock=preferred?.enabled&&preferred.provider==='mock'?preferred:profiles.find(profile=>profile.enabled&&profile.provider==='mock');
      if(!mock){mock=await api('models','POST',{name:'Mock 分析模型',provider:'mock'});await refresh();}
      if(!AnalysisMode.current(scope)||revision!==window.Workbench.revision(scope.mode))return;
      if(fromGuide){
        if(!stillInGuide())return;
        const cid=await window.Workbench.newAnalysis({current:stillInGuide});
        if(!cid||!AnalysisMode.current(scope)||$('conversation-id').value!==cid)return;
      }
      if(document.body.dataset.view!=='analysis')return;
      AnalysisMode.write('model',mock.id,scope);
      applySample();window.AnalysisInput?.update();draftSchedule();
      $('conversation-message').focus();
      notice('已准备合成预测和 Mock 模型。提交后查看进度与报告。');
    }catch(error){notice(error.message,true);}
    finally{button.disabled=false;}
  };
  return {load, render, resolve, showChapter, remember, saveReadingContext, restoreReadingContext, task(value) {
    if (!AnalysisMode.sameOwner(scope) || !topLevel(value) || taskMode(value) !== 'standard') return;
    recent = {status: 'ready', data: value};
    render();
  }};
})();
