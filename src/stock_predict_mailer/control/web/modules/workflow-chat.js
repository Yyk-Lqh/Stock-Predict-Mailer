/* A professional conversation uses the same task runner and event receipts as the canvas. */
window.WorkflowChat = (() => {
  const mode = 'professional', endpoint = 'workflows/definitions';
  const read = (key, context = mode) => AnalysisMode.read('workflow-chat.' + key, context);
  const write = (key, value, context = mode) => AnalysisMode.write('workflow-chat.' + key, value, context);
  const terminal = state => ['completed', 'failed', 'canceled'].includes(state);
  const stateLabel = {submitted:'排队中', working:'运行中', running:'运行中', completed:'已完成',
    failed:'失败', skipped:'已跳过', canceled:'已取消', degraded:'已降级', waiting:'等待执行', needs_input:'等待用户处理'};
  const reachedStates = new Set(['running', 'needs_input', 'completed', 'degraded', 'failed', 'canceled']);
  const flows = new Map(), workspaces = new Map(), runs = new Map(), articles = new Map();
  const deletedRecords = new Set();
  const surfaces = new Set(['directory', 'chat', 'canvas']);
  const canvasSaves = new Set();
  const replyTargets = new WeakMap(), reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let root, directoryRoot, shortcut, canvasShortcut, current = '', fields = {}, timer, catalogRequest, identity, failedCatalog = '';
  let replyFrame = 0;
  let typedInputs, contextMenu, menuAnchor;
  let stopSpeech;
  const mk = (tag, className) => Object.assign(document.createElement(tag), {className:className || ''});
  const el = id => root.querySelector('#workflow-chat-' + id);
  const scope = () => ({...AnalysisMode.capture(), mode});
  const canChat = item => Boolean(item && item.chat_start!==false && WorkflowNodeUI.entryKind(WorkflowNodeUI.startConfig(item.graph))==='manual');
  function storeFlow(item) {
    const upgrade = window.WorkflowNodeUpgrade.needsUpgrade(item.graph);
    flows.set(item.id, upgrade ? {...item, runnable:false, reason:'在画布保存新版节点后即可从这里运行。', upgrade} : item);
  }
  const active = () => root && !root.hidden;
  const directoryActive = () => directoryRoot && !directoryRoot.hidden;
  const flow = () => flows.get(current);
  const path = (id, suffix = '') => endpoint + '/' + encodeURIComponent(id) + suffix;
  const readRun = (url, context) => api(url, 'GET', undefined, AbortSignal.timeout(8000), context);
  const matches = id => active() && AnalysisMode.active() === mode && AnalysisMode.sameOwner(identity) && id === current;
  const duration = ms => ms == null ? '' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' 秒';

  function button(label, click, className = 'btn tiny') {
    const node = mk('button', className);
    node.type = 'button'; node.textContent = label; node.onclick = click;
    return node;
  }
  function state(id = current) {
    if (!workspaces.has(id)) {
      const stored = read('flow.' + id) || {};
      workspaces.set(id, {draft:{message:'', values:{}, ...stored.draft}, ids:stored.ids || [],
        viewing:stored.viewing || '', scroll:stored.scroll, pending:stored.pending,
        history:[], cursor:null, error:'', historyError:'', waiting:false});
    }
    return workspaces.get(id);
  }
  function persist(id = current, context = mode) {
    if (!id) return;
    const {draft, ids, viewing, scroll, pending} = state(id);
    write('flow.' + id, {draft, ids:ids.slice(-20), viewing, scroll, pending}, context);
  }
  function choices(context = mode) {
    const model = AnalysisMode.read('model', context);
    const saved = AnalysisMode.read('tools', context);
    return {...(model ? {model_id:model} : {}), ...(saved ? {tools:window.ToolsCenter.activeTools(saved)} : {})};
  }
  const effort = () => state().draft.effort || flow()?.reasoning_effort || settings?.default_reasoning_effort || 'extreme';
  async function importLocal(context) {
    const selected = choices(context);
    for (const item of window.DesktopWorkbench.legacyDefinitions()) {
      if (!item.label || !item.graph) continue;
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.key || item.label));
      if (!AnalysisMode.current(context)) return;
      const key = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
      if (read('import.' + key, context)) continue;
      try {
        await api(endpoint, 'POST', {name:item.label, graph:item.graph, import_key:key, draft:true, ...selected}, undefined, context);
        write('import.' + key, true, context);
      } catch (_) { /* The original canvas draft remains available for validation and editing. */ }
    }
  }
  function loadCatalog({reload = false} = {}) {
    const context = scope();
    if (AnalysisMode.active() !== mode || !context.key) return Promise.resolve();
    const query = new URLSearchParams(Object.entries(choices(context)).map(([key, value]) => [key, Array.isArray(value) ? JSON.stringify(value) : value]));
    const key = context.workspace + ':' + context.owner + ':' + context.epoch + '?' + query;
    if (!reload && catalogRequest?.key === key) return catalogRequest.promise;
    const request = catalogRequest = {key};
    request.promise = (async () => {
      try {
        await importLocal(context);
        if (!AnalysisMode.current(context)) return;
        const data = await api(endpoint + '?' + query, 'GET', undefined, undefined, context);
        if (catalogRequest !== request || !AnalysisMode.current(context)) return;
        fields = data.fields;
        flows.clear(); data.items.forEach(storeFlow);
        failedCatalog = '';
      } catch (error) {
        if (catalogRequest === request && AnalysisMode.current(context)) failedCatalog = error.message;
      } finally {
        if (catalogRequest === request) {
          catalogRequest = null;
          if (AnalysisMode.current(context)) {
            if (active()) { renderCurrentFlow(); renderFormIfChanged(); }
            if (directoryActive()) renderDirectory();
          }
        }
      }
    })();
    if (active()) renderFeedback();
    return request.promise;
  }
  function surface() {
    const saved = read('surface');
    return surfaces.has(saved) ? saved : 'directory';
  }
  function navigate(value) {
    if (AnalysisMode.active() !== mode || !surfaces.has(value)) return false;
    write('surface', value);
    syncView();
    if (value === 'directory') loadCatalog();
    if (value === 'canvas') window.DesktopWorkbench?.checkWorkflow();
    return true;
  }
  function setSurface(value) {
    if (navigate(value)) window.ConsoleNavigation?.workflowChanged(value);
  }
  function showDirectory() { setSurface('directory'); }
  function flowImage(item) {
    const image = item?.image;
    return image?.mime && image?.data ? 'data:' + image.mime + ';base64,' + image.data : '';
  }
  function appendFlowImage(host, item, className = 'wfcat-inline-image') {
    const image = flowImage(item), preview = mk('span', className);
    if (image) { const img = document.createElement('img'); img.src = image; img.alt = ''; img.onerror = () => { img.remove(); preview.classList.add('wfcat-default-image'); }; preview.append(img); }
    else preview.classList.add('wfcat-default-image');
    host.append(preview); return preview;
  }
  function closeContextMenu() {
    if (contextMenu?.matches(':popover-open')) contextMenu.hidePopover();
    menuAnchor?.setAttribute('aria-expanded', 'false');
    menuAnchor = null;
  }
  function openContextMenu(event, trigger, control, title, entries) {
    event.preventDefault();
    const anchored = event.type !== 'contextmenu';
    const previous = anchored ? event.target : trigger;
    const anchor = previous.getBoundingClientRect();
    closeContextMenu();
    menuAnchor = control;
    control.setAttribute('aria-expanded', 'true');
    contextMenu.replaceChildren();
    contextMenu.setAttribute('aria-label', title);
    const items = entries.map(([label, execute, danger]) => {
      const item = action(label, () => { closeContextMenu(); previous.focus({preventScroll:true}); return execute(); });
      item.className = danger ? 'danger' : '';
      item.role = 'menuitem'; item.tabIndex = -1; contextMenu.append(item); return item;
    });
    contextMenu.onkeydown = key => {
      if (['Escape','Tab'].includes(key.key)) {
        if (key.key === 'Escape') key.preventDefault();
        closeContextMenu(); previous.focus({preventScroll:true}); return;
      }
      if (!['ArrowUp','ArrowDown','Home','End'].includes(key.key)) return;
      key.preventDefault();
      const index = items.indexOf(document.activeElement);
      items[key.key === 'Home' ? 0 : key.key === 'End' ? items.length - 1 :
        (index + (key.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus({preventScroll:true});
    };
    contextMenu.showPopover();
    const x = anchored ? anchor.left + 16 : event.clientX, y = anchored ? anchor.top + 16 : event.clientY;
    contextMenu.style.left = Math.max(6, Math.min(x, innerWidth - contextMenu.offsetWidth - 6)) + 'px';
    contextMenu.style.top = Math.max(6, Math.min(y, innerHeight - contextMenu.offsetHeight - 6)) + 'px';
    items[0].focus({preventScroll:true});
  }
  function attachContextMenu(trigger, title, entries) {
    const more = button('⋯', event => { event.stopPropagation(); open(event); });
    more.title = title;
    more.setAttribute('aria-label', title);
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    const open = event => openContextMenu(event, trigger, more, title, entries());
    trigger.oncontextmenu = open;
    trigger.addEventListener('keydown', event => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event);
    });
    return more;
  }
  function renderDirectory() {
    if (!directoryRoot) return;
    if (menuAnchor && directoryRoot.contains(menuAnchor)) closeContextMenu();
    const grid = directoryRoot.querySelector('.wfcat-grid');
    const status = directoryRoot.querySelector('.wfcat-status');
    grid.replaceChildren();
    status.textContent = failedCatalog ? '流程读取失败：' + failedCatalog : flows.size ? '' : '还没有保存流程，先新建一个流程。';
    const create = mk('article', 'wfcat-card wfcat-create');
    const createHead = mk('div', 'wfcat-card-head'), mark = text(createHead, 'span', '+', 'wfcat-create-mark');
    mark.setAttribute('aria-hidden', 'true');
    const openBlank = () => enterCanvas(null, {empty:true});
    const add = button('新建流程', event => { event.stopPropagation(); openBlank(); }, 'wfcat-create-title');
    add.id = 'wfcat-new'; createHead.append(add);
    text(createHead,'span',WorkflowNodeUI.flowName(true),'wfcat-meta');
    const createActions = mk('div', 'actions wfcat-actions');
    createActions.append(button('分析模板', event => { event.stopPropagation(); enterCanvas(null); }));
    const templates = button('默认模板', event => { event.stopPropagation(); chooseTemplate(); });
    templates.dataset.chooseTemplate = '';
    templates.setAttribute('aria-haspopup', 'dialog');
    createActions.append(templates);
    create.append(createHead, createActions); create.onclick = openBlank; grid.append(create);
    if (failedCatalog) { status.append(' ', button('重试读取', loadCatalog)); return; }
    [...flows.values()].sort((a,b) => String(b.updated_at || '').localeCompare(String(a.updated_at || ''))).forEach(item => {
      const card = mk('article', 'wfcat-card'), head = mk('div', 'wfcat-card-head'), heading = mk('div', 'wfcat-card-heading');
      appendFlowImage(head, item, 'wfcat-image');
      const title = text(heading, 'h3', item.name); title.title = item.name;
      const meta = text(heading, 'p', item.updated_at ? '更新于 ' + fmt(item.updated_at) : '版本 ' + item.revision.slice(0,8), 'wfcat-meta');
      text(meta,'span',WorkflowNodeUI.flowName(WorkflowNodeUI.isVariable(item.graph)),'wfcat-state');
      const state = text(meta, 'span', item.upgrade?'待保存新版':item.runnable ? '可运行' : '草稿', 'wfcat-state');
      state.dataset.state = item.runnable ? 'ready' : 'invalid';
      if (!item.runnable) state.title = item.reason || '配置未完成';
      head.append(heading);
      const editable = item.mode === 'custom' && !item.builtin;
      if (editable) {
        const versions = button('版本记录', event => { event.stopPropagation(); showRevisions(item); }, 'btn tiny wfcat-versions');
        versions.setAttribute('aria-label', item.name + '的版本记录');
        head.append(versions);
      }
      card.append(head);
      if (item.description) text(card, 'p', item.description, 'hint wfcat-description');
      const entries = [['打开画布', () => enterCanvas(item)]];
      if (editable) entries.push(['编辑卡片', () => editCard(item)]);
      if (item.runnable && canChat(item)) {
        const useInChat = () => openConversation(item.id);
        entries.push(['在对话中使用', useInChat]);
        const actions = mk('div', 'actions wfcat-actions');
        actions.append(button('在对话中使用', event => { event.stopPropagation(); useInChat(); }));
        card.append(actions);
      }
      if (editable) entries.push(['版本记录', () => showRevisions(item)], ['删除', () => deleteCard(item), true]);
      card.tabIndex = 0;
      card.setAttribute('aria-label', item.name);
      head.append(attachContextMenu(card, item.name + '的操作', () => entries));
      card.onkeydown = event => {
        if (event.key === 'Enter' && event.target === card) { event.preventDefault(); enterCanvas(item); }
      };
      if(!canChat(item))text(meta,'span',WorkflowNodeUI.entryNames[WorkflowNodeUI.entryKind(WorkflowNodeUI.startConfig(item.graph))],'wfcat-state');
      if(item.schedule_revision)text(meta,'span','定时已启用 · '+item.schedule_revision.slice(0,8),'wfcat-state');
      if(item.webhook_revision)text(meta,'span','Webhook 已启用 · '+item.webhook_revision.slice(0,8),'wfcat-state');
      if(item.integration_revision)text(meta,'span','GitHub 已启用 · '+item.integration_revision.slice(0,8),'wfcat-state');
      card.onclick = () => enterCanvas(item); grid.append(card);
    });
  }
  function syncView() {
    if (!root) return;
    const professional = AnalysisMode.active() === mode;
    const onAnalysis = professional && document.body.dataset.view === 'analysis';
    const selectedSurface = surface();
    const show = onAnalysis && selectedSurface === 'chat';
    const showDirectory = onAnalysis && selectedSurface === 'directory';
    const changed = !AnalysisMode.sameOwner(identity);
    if (changed) {
      stopSpeech(); closeContextMenu();
      identity = scope(); current = read('selected') || '';
      flows.clear(); workspaces.clear(); runs.clear(); articles.clear(); deletedRecords.clear();
      catalogRequest = null; failedCatalog = ''; fields = {};
      el('message').value = ''; el('parameters').replaceChildren();
      el('messages').replaceChildren(); el('history').replaceChildren();
      el('definition').replaceChildren();
      directoryRoot.querySelector('.wfcat-grid').replaceChildren();
      for (const dialog of document.querySelectorAll('.workflow-chat-dialog[open]')) dialog.close();
    }
    if (menuAnchor && !(show && root.contains(menuAnchor) || showDirectory && directoryRoot.contains(menuAnchor))) closeContextMenu();
    const canvas = onAnalysis && selectedSurface === 'canvas';
    const wasCanvas = document.body.classList.contains('workflow-mobile-canvas');
    document.body.classList.toggle('workflow-mobile-canvas', canvas);
    shortcut.hidden = !professional;
    canvasShortcut.hidden = !professional;
    $('rail-professional').hidden = !professional;
    if (canvas && (!wasCanvas || changed)) {
      window.Workbench?.inspector(false);
      window.DesktopWorkbench?.resumeWorkspace();
    }
    if (wasCanvas && !canvas) window.DesktopWorkbench?.closeDialogs();
    if (!changed && show === !root.hidden && showDirectory === !directoryRoot.hidden) return;
    if (!show) {
      stopSpeech();
      cancelAnimationFrame(replyFrame); replyFrame=0;
      for (const dialog of root.querySelectorAll('.workflow-mail-dialog[open]')) dialog.close();
      articles.clear();
    }
    root.hidden = !show;
    directoryRoot.hidden = !showDirectory;
    document.body.classList.toggle('workflow-chat-view', show || showDirectory);
    clearTimeout(timer);
    if (show || showDirectory) {
      if (show) render();
      if (showDirectory) renderDirectory();
      const view=scope();
      loadCatalog().then(() => { if (AnalysisMode.current(view) && matches(current) && current) resume(current); });
    } else {
      if (!changed) persist();
      for (const dialog of document.querySelectorAll('.workflow-chat-dialog[open]')) dialog.close();
    }
  }
  function enterCanvas(value, options) {
    window.DesktopWorkbench?.setMode('focus');
    if (!window.DesktopWorkbench?.useDefinition(value || null, options)) {
      state().error = '画布尚未加载，请重试。';
      if (active()) renderFeedback(); return;
    }
    setSurface('canvas');
    if (matchMedia('(max-width: 760px)').matches) requestAnimationFrame(window.DesktopWorkbench.fitCanvas);
    return true;
  }
  function dialog(title) {
    const layer = mk('dialog', 'plugin-dialog workflow-chat-dialog');
    layer.setAttribute('aria-label', title);
    const head = mk('header', 'wfchat-dialog-head');
    text(head, 'h2', title); head.append(button('关闭', () => layer.close()));
    const body = mk('div', 'wfchat-dialog-body'); layer.append(head, body);
    layer.onclose = () => layer.remove();
    document.body.append(layer); layer.showModal();
    return {layer, body};
  }
  function chooseTemplate() {
    const context = scope();
    const {layer, body} = dialog('默认流程模板');
    layer.classList.add('wfcat-template-dialog');
    const label = mk('label', 'field');
    text(label, 'span', '搜索模板');
    const search = mk('input');
    search.type = 'search';
    search.placeholder = '名称、用途或必填参数';
    label.append(search);
    const status = mk('p', 'hint wfcat-status');
    status.role = 'status';
    const listing = mk('div', 'wfchat-picker');
    body.append(label, status, listing);
    let templates = [];
    layer.addEventListener('close', () => {
      if (directoryActive()) directoryRoot.querySelector('[data-choose-template]')?.focus();
    });
    function open(item, copy = false) {
      if (!layer.open || !directoryActive() || !AnalysisMode.current(context) || !enterCanvas(item)) return;
      layer.close();
      if (copy) saveCanvas(window.DesktopWorkbench.canvasSnapshot());
    }
    function render() {
      const normalize = value => value.normalize('NFKC').toLowerCase();
      const terms = normalize(search.value).trim().split(/\s+/);
      const results = templates.filter(({item, required}) => {
        const description = normalize([item.name, item.description, ...required].join(' '));
        return terms.every(term => description.includes(term));
      });
      status.textContent = results.length ? '' : templates.length ? '没有匹配的模板' : '当前没有默认模板';
      listing.replaceChildren();
      for (const {item, required} of results) {
        const card = mk('article', 'wfchat-choice');
        card.dataset.template = item.id;
        text(card, 'strong', item.name);
        if (item.description) text(card, 'p', item.description, 'hint');
        if (required.length) text(card, 'p', '必填参数 · ' + required.join('、'), 'hint');
        text(card, 'p', item.runnable ? '可运行' : item.reason || '运行前需要完成配置', item.runnable ? 'hint' : 'warn');
        const actions = mk('div', 'actions');
        const commands = [['打开画布', () => open(item)], ['另存为流程', () => open(item, true)]];
        if (item.runnable && canChat(item)) commands.unshift(['在对话中使用', () => {
          if (!layer.open || !directoryActive() || !AnalysisMode.current(context)) return;
          layer.close();
          openConversation(item.id);
        }, 'btn primary tiny']);
        for (const [name, action, style] of commands) {
          const control = button(name, action, style);
          control.setAttribute('aria-label', name + ' · ' + item.name);
          actions.append(control);
        }
        card.append(actions);
        listing.append(card);
      }
    }
    async function show() {
      search.disabled = true;
      status.classList.remove('warn');
      status.textContent = '正在读取流程…';
      listing.replaceChildren();
      await loadCatalog();
      if (!layer.open || !directoryActive() || !AnalysisMode.current(context)) return;
      if (failedCatalog) {
        status.classList.add('warn');
        status.textContent = '读取失败 · ' + failedCatalog;
        const retry = button('重新读取', show);
        listing.append(retry);
        retry.focus();
        return;
      }
      templates = [...flows.values()].filter(item => item.builtin || item.id === 'system').map(item => ({
        item,
        required: inputFields(item).filter(field => field.required).map(field => field.label)
      }));
      search.disabled = false;
      render();
      search.focus();
    }
    search.oninput = render;
    show();
  }
  function revisionChanges(current, selected) {
    const canonical = value => JSON.stringify(value, (_, item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
    const differs = (left, right) => canonical(left) !== canonical(right);
    const changes = [];
    const previous = new Map(current.graph.nodes.map(node => [node.id, node]));
    const next = new Map(selected.graph.nodes.map(node => [node.id, node]));
    const name = node => node.data.label || node.id;
    for (const [id, node] of next) {
      const old = previous.get(id);
      if (!old) { changes.push('新增节点 · ' + name(node)); continue; }
      const fields = [];
      const {label, type, ...config} = node.data;
      const {label: oldLabel, type: oldType, ...oldConfig} = old.data;
      if (label !== oldLabel) fields.push('名称');
      if (type !== oldType) fields.push('类型');
      if (differs(oldConfig, config)) fields.push('配置');
      if (differs(old.position, node.position)) fields.push('画布位置');
      if (fields.length) {
        const label = name(old) === name(node) ? name(node) : name(old) + ' → ' + name(node);
        changes.push('更新节点 · ' + label + ' · ' + fields.join('、'));
      }
    }
    for (const [id, node] of previous) if (!next.has(id)) changes.push('移除节点 · ' + name(node));
    if (differs([...previous.keys()].filter(id => next.has(id)), [...next.keys()].filter(id => previous.has(id))))
      changes.push('调整节点顺序');
    if ((previous.size !== current.graph.nodes.length || next.size !== selected.graph.nodes.length)
        && differs(current.graph.nodes, selected.graph.nodes)) changes.push('节点 ID 重复，请核对画布中的节点');

    function edges(graph) {
      return graph.edges.map(({source, target, output = 'value', input = 'value', field = '', condition = 'always'}) =>
        [source, output, field, target, input, condition]);
    }
    const oldEdges = edges(current.graph), newEdges = edges(selected.graph);
    const unmatched = oldEdges.map(edge => JSON.stringify(edge));
    const edgeLabel = ([source, output, field, target, input, condition], nodes) => {
      const label = id => nodes.has(id) ? name(nodes.get(id)) : id;
      return label(source) + '.' + output + (field && field !== output ? '［' + field + '］' : '') + ' → ' +
        label(target) + '.' + input + (condition !== 'always' ? ' · ' + condition : '');
    };
    let added = false;
    for (const edge of newEdges) {
      const index = unmatched.indexOf(JSON.stringify(edge));
      if (index !== -1) { unmatched.splice(index, 1); continue; }
      changes.push('新增连线 · ' + edgeLabel(edge, next)); added = true;
    }
    for (const edge of unmatched) changes.push('移除连线 · ' + edgeLabel(JSON.parse(edge), previous));
    if (!added && !unmatched.length && differs(oldEdges, newEdges)) changes.push('调整连线顺序');

    for (const [key, label] of Object.entries({name:'名称', description:'描述', image:'图标', inputs:'分析输入'}))
      if (differs(current[key] ?? null, selected[key] ?? null)) changes.push('更新流程' + label);
    if (Boolean(current.draft) !== Boolean(selected.draft)) changes.push('保存时的草稿状态不同');
    for (const [key, label] of Object.entries({notes:'注释', comments:'评论'}))
      if (differs(current.graph.canvas?.[key] || [], selected.graph.canvas?.[key] || [])) changes.push('更新画布' + label);
    if (differs(Object.fromEntries(current.draft_edits || []), Object.fromEntries(selected.draft_edits || [])))
      changes.push('更新未提交的节点参数');
    return changes;
  }
  function showRevisions(item) {
    const {layer, body} = dialog('流程版本记录');
    const context = scope(), url = path(item.id, '/revisions');
    const visible = () => layer.open && AnalysisMode.current(context);
    const status = text(body, 'p', '', 'hint');
    status.role = 'status';
    const list = mk('div', 'wfcat-revision-list'), preview = mk('section', 'wfcat-revision-preview');
    const more = button('加载更早的版本', load);
    body.append(list, more, preview);
    const readVersion = revision => api(url + '/' + revision, 'GET', undefined, undefined, context);
    let cursor, latest, baseline, selection = 0;
    const compareAgainst = () => baseline ||= readVersion(latest).catch(error => { baseline = null; throw error; });
    async function load() {
      more.hidden = true;
      status.textContent = '正在读取版本…';
      try {
        const page = await api(url + (cursor ? '?before=' + cursor : ''), 'GET', undefined, undefined, context);
        if (!visible()) return;
        latest ||= page.items[0]?.revision;
        cursor = page.next_before;
        status.textContent = item.name;
        for (const row of page.items) {
          const currentVersion = row.revision === latest;
          const label = [
            currentVersion ? '当前' : '版本', row.revision.slice(0, 8), fmt(row.updated_at), row.name,
            row.draft ? '草稿' : '', row.restored_from ? '恢复自 ' + row.restored_from.slice(0, 8) : '',
          ].filter(Boolean).join(' · ');
          const entry = button(label, () => inspect(row, entry), 'btn tiny');
          entry.setAttribute('aria-pressed', 'false');
          list.append(entry);
        }
        more.textContent = '加载更早的版本';
        more.hidden = !cursor;
      } catch (error) {
        if (!visible()) return;
        status.textContent = error.message;
        more.textContent = '重试读取'; more.hidden = false;
      }
    }
    async function inspect(row, entry) {
      const request = ++selection, revisionUrl = url + '/' + row.revision;
      for (const control of list.children) control.setAttribute('aria-pressed', String(control === entry));
      preview.replaceChildren();
      const feedback = text(preview, 'p', '正在读取版本…', 'hint');
      feedback.role = 'status';
      try {
        const version = await readVersion(row.revision);
        if (!visible() || request !== selection) return;
        feedback.textContent = '版本 ' + version.revision.slice(0, 8);
        text(preview, 'h3', version.name);
        if (version.description) text(preview, 'p', version.description);
        renderGraph(preview, version);
        if (row.revision === latest) { baseline ||= Promise.resolve(version); return; }
        const comparison = mk('details', 'wfcat-revision-diff');
        text(comparison, 'summary', '与当前版本对比');
        const summary = text(comparison, 'p', '', 'hint');
        summary.role = 'status';
        let requested = false;
        comparison.ontoggle = async () => {
          if (!comparison.open || requested) return;
          requested = true;
          summary.textContent = '正在读取当前版本…';
          try {
            const base = await compareAgainst();
            if (!visible() || request !== selection) return;
            const changes = revisionChanges(base, version);
            const label = '当前 ' + base.revision.slice(0, 8) + ' → 所选 ' + version.revision.slice(0, 8);
            summary.textContent = label + (changes.length ? ' · 已保存内容的差异' : ' · 流程内容一致');
            if (changes.length) {
              const entries = mk('ul');
              for (const change of changes) text(entries, 'li', change);
              comparison.append(entries);
            }
          } catch (error) {
            if (visible() && request === selection) summary.textContent = error.message + '。收起后重新展开可重试。';
            requested = false;
          }
        };
        preview.append(comparison);
        const restore = button('恢复此版本', async () => {
          if (restore.textContent === '恢复此版本') {
            feedback.textContent = '将此版本的画布和卡片保存为新的当前版本。';
            restore.textContent = '确认恢复'; return;
          }
          restore.disabled = true;
          try {
            const saved = await api(revisionUrl + '/restore', 'POST', {base_revision:latest, ...choices()}, undefined, context);
            if (!AnalysisMode.sameOwner(context)) return;
            if (visible()) { layer.close(); notice('已恢复流程 · ' + saved.revision.slice(0, 8)); }
            loadCatalog({reload:true});
          } catch (error) {
            if (visible() && request === selection) feedback.textContent = error.message;
            restore.disabled = false;
          }
        }, 'btn primary');
        preview.append(restore);
      } catch (error) {
        if (visible() && request === selection) feedback.textContent = error.message;
      }
    }
    load();
  }
  async function editCard(item) {
    const context = scope();
    const {layer, body} = dialog('编辑流程卡片');
    const form = mk('form', 'stack');
    form.innerHTML = '<label class="field"><span>流程名称</span><input name="name" maxlength="80" required></label><label class="field"><span>描述</span><textarea name="description" maxlength="400" rows="2"></textarea></label><label class="field"><span>替换图像 · PNG、JPEG 或 WebP，最大 512 KiB</span><input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label><div class="wfcat-image wfcat-image-preview" data-image-preview></div><button type="button" class="btn tiny" data-image-reset>恢复默认图标</button><p class="warn" role="alert"></p><button type="submit" class="btn primary">保存卡片</button>';
    form.elements.name.value = item.name; form.elements.description.value = item.description || '';
    let image = item.image || null, reset = false; const preview = form.querySelector('[data-image-preview]');
    const show = value => { preview.replaceChildren(); preview.classList.toggle('wfcat-default-image', !value); if (value) { const img = document.createElement('img'); img.src = 'data:' + value.mime + ';base64,' + value.data; img.alt = '流程图像'; preview.append(img); } };
    show(image);
    form.elements.image.onchange = async () => { const file = form.elements.image.files?.[0]; if (!file) return; if (file.size > 512 * 1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) { form.querySelector('[role="alert"]').textContent = '请选择不超过 512 KiB 的 PNG、JPEG 或 WebP 图像。'; form.elements.image.value = ''; return; } const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file); }); image = {mime:file.type, data}; reset = false; show(image); };
    form.querySelector('[data-image-reset]').onclick = () => { image = null; reset = true; form.elements.image.value = ''; show(null); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!layer.open || !AnalysisMode.current(context)) return;
      const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
      const values = {name:form.elements.name.value, description:form.elements.description.value, graph:item.graph,
        inputs:item.inputs, draft:true, draft_edits:item.draft_edits || [], base_revision:item.revision};
      if (image || reset) values.image = image;
      try {
        const saved = await api(path(item.id), 'PUT', values, undefined, context);
        if (!AnalysisMode.sameOwner(context)) return;
        storeFlow({...saved,runnable:!saved.draft});
        if (AnalysisMode.current(context) && layer.open) { layer.close(); renderDirectory(); }
        else if (directoryActive()) loadCatalog({reload:true});
      } catch (error) {
        if (AnalysisMode.current(context) && layer.open) form.querySelector('[role="alert"]').textContent = error.message;
      } finally { submit.disabled = false; }
    };
    body.append(form); form.elements.name.focus();
  }
  function deleteCard(item) {
    const context = scope(), {layer, body} = dialog('删除流程');
    layer.classList.add('wfcat-delete-dialog');
    text(body, 'p', '删除「' + item.name + '」？可在任务记录中查看已生成的运行。');
    if (item.schedule_revision || item.webhook_revision || item.integration_revision) text(body, 'p', '该流程的自动触发会停止。');
    const feedback = text(body, 'p', '', 'warn'); feedback.role = 'alert';
    const actions = mk('div', 'actions'), cancel = button('取消', () => layer.close());
    const remove = button('确认删除', async () => {
      remove.disabled = true; feedback.textContent = '';
      try {
        await api(path(item.id), 'DELETE', {base_revision:item.revision}, undefined, context);
        if (!AnalysisMode.sameOwner(context)) return;
        flows.delete(item.id);
        if (current === item.id) { current = ''; write('selected', '',context); }
        if (AnalysisMode.current(context) && layer.open) {
          layer.close(); renderDirectory(); document.getElementById('wfcat-new')?.focus({preventScroll:true});
        }
        loadCatalog({reload:true});
      } catch (error) { feedback.textContent = error.message; remove.disabled = false; }
    }, 'btn tiny wfcat-delete');
    actions.append(cancel, remove); body.append(actions); cancel.focus();
  }
  async function choose() {
    const context = scope();
    const {layer, body} = dialog('选择流程');
    const listing = mk('div', 'wfchat-picker');
    text(listing, 'p', '正在读取流程…', 'hint'); body.append(listing);
    body.append(button('打开画布', () => { layer.close(); enterCanvas(null,{empty:true}); }));
    await loadCatalog();
    if (!layer.open || !AnalysisMode.current(context)) return;
    listing.replaceChildren();
    if (failedCatalog) text(listing, 'p', failedCatalog, 'warn');
    const runnable=[...flows.values()].filter(item=>item.runnable && canChat(item));
    if(!runnable.length && !failedCatalog)text(listing,'p','当前没有可运行的对话流程。请到画布检查流程配置。','hint');
    for (const item of runnable) {
      const row = button('', () => { layer.close(); openConversation(item.id); }, 'wfchat-choice');
      row.setAttribute('aria-pressed', String(item.id === current));
      appendFlowImage(row, item);
      text(row, 'strong', item.name);
      text(row, 'span', '可运行 · '+item.revision.slice(0, 8), 'hint');
      listing.append(row);
    }
  }
  function select(id, {historical = false} = {}) {
    if (!historical && !flows.has(id)) return;
    stopSpeech();
    persist();
    current = id; write('selected', id);
    render();
    resume(id);
  }
  function openConversation(id) {
    const item = flows.get(id);
    if (!canChat(item) || !item.runnable) return;
    const data = state(id), context = scope();
    const missing = inputFields(item).find(field => {
      if (!needsInput(field)) return false;
      const value = String(data.draft.values[field.name] ?? '').trim();
      return !value || field.type === 'file_list' && value === '[]';
    });
    data.viewing = '';
    if (missing) data.draft.inputsOpen = true;
    select(id);
    setSurface('chat');
    persist(id, context);
    requestAnimationFrame(() => {
      if (!matches(id) || !AnalysisMode.current(context) || data.viewing || document.querySelector('dialog[open]')) return;
      const input = missing && el('input-' + missing.name);
      const target = !missing ? el('message') : input?.disabled ? el('parameter-toggle') : input;
      target?.focus({preventScroll:true});
    });
  }
  function renderCurrentFlow() {
    const item = flow();
    const choose = el('choose');
    choose.textContent = item?.name || '选择流程';
    choose.title = item ? '选择流程 · ' + item.name : '选择流程';
    choose.setAttribute('aria-label', choose.title);
    const host = el('definition');
    host.replaceChildren();
    if (!item) { text(host, 'p', '选择后可查看流程说明与版本。', 'hint wfchat-aside-note'); return; }
    const heading = mk('div', 'wfchat-flow-heading'), details = mk('div');
    appendFlowImage(heading, item);
    text(details, 'h3', item.name).title = item.name;
    text(details, 'p', (item.runnable ? '可运行版本 ' : '版本 ') + item.revision.slice(0, 10), 'wfchat-version');
    heading.append(details);
    host.append(heading);
    if (item.description) text(host, 'p', item.description, 'hint wfchat-aside-note');
    const actions = mk('div', 'actions wfchat-aside-note');
    actions.append(button('查看流程', () => showDefinition(item)), button('画布编辑', () => enterCanvas(item)));
    host.append(actions);
  }
  function showDefinition(item, historical = false) {
    const {body} = dialog(historical ? '执行时的流程' : item.name);
    text(body, 'p', '版本 '+item.revision, 'wfchat-version');
    if (item.description) text(body, 'p', item.description);
    renderGraph(body, item);
  }
  function renderGraph(body, item) {
    const nodes = new Map(item.graph.nodes.map(node => [node.id, node.data.label]));
    const list = mk('ol', 'wfchat-graph-list');
    for (const node of item.graph.nodes) {
      const children = item.graph.edges.filter(edge => edge.source === node.id).map(edge => nodes.get(edge.target));
      text(list, 'li', node.data.label + (children.length ? ' → '+children.join('、') : ''));
    }
    body.append(list);
  }
  function renderFormIfChanged() {
    const item = flow(), signature = item ? item.id + item.revision : '';
    if (el('form').dataset.signature !== signature) renderForm();
    else renderFeedback();
  }
  function renderForm() {
    const item = flow(), data = state(), context=scope();
    const ownsForm=()=>AnalysisMode.current(context) && matches(item?.id) && state(item.id)===data;
    el('form').dataset.signature = item ? item.id + item.revision : '';
    el('message').value = data.draft.message;
    el('message').required = !Array.isArray(item?.fields);
    el('knowledge').value = data.draft.knowledge || window.DesktopWorkbench.knowledgeScope();
    const host = el('parameters');
    host.replaceChildren();
    typedInputs=null;
    const custom = Array.isArray(item?.fields), parameters = inputFields(item);
    const knowledge = custom ? WorkflowNodeUI.needsLibrary(item.graph) : true;
    el('inputs').hidden = !parameters.length && !knowledge;
    el('knowledge').closest('label').hidden = !knowledge;
    el('fill').hidden = custom;
    const requiredCount = parameters.filter(needsInput).length;
    el('parameter-toggle').lastElementChild.textContent = requiredCount ? '参数 · ' + requiredCount + ' 项必填' : '补充参数';
    if(custom) {
      typedInputs=WorkflowNodeUI.runFields(host,parameters,data.draft.values,{
        idPrefix:'workflow-chat-input-',context:()=>({...context,knowledgeScope:el('knowledge').value,knowledgeLibrary:'default'}),
        changed:(name,value)=>{
          if (!ownsForm()) return;
          data.draft.values[name]=value;
          if(!data.pending)data.error='';
          persist(item.id,context);renderFeedback();
        }
      });
      typedInputs.loadFiles();
    }
    for (const field of custom?[]:parameters) {
      const {name, required}=field;
      const checkbox=field.type==='boolean', list=['object','list','lines'].includes(field.type);
      const label = mk('label', checkbox ? 'check' : 'field');
      const input = mk(field.type === 'choice' ? 'select' : list ? 'textarea' : 'input');
      input.name = name; input.id = 'workflow-chat-input-' + name;
      if (checkbox) {
        input.type = 'checkbox'; input.checked = Boolean(data.draft.values[name]);
      } else {
        if (field.type === 'choice') input.append(new Option('请选择', ''), ...Object.entries(field.options).map(([key, value]) => new Option(value, key)));
        if (field.type === 'object' || field.type==='list') { input.rows = 3; input.placeholder = '粘贴 '+field.label+' JSON'; input.spellcheck = false; }
        if (field.type === 'lines') { input.rows = 2; input.placeholder = '每行一项'; }
        if (field.type==='number') { input.type='number';input.step='any'; }
        const fallback=field.default;
        input.value = data.draft.values[name] ?? (fallback===undefined?'': typeof fallback==='string'?fallback:JSON.stringify(fallback));
      }
      text(label, 'span', field.label + (required ? ' · 必填' : ''));
      if (required) input.setAttribute('aria-required', 'true');
      input.oninput = () => {
        if (!ownsForm()) return;
        data.draft.values[name] = checkbox ? input.checked : input.value;
        if (!data.pending) data.error = '';
        input.removeAttribute('aria-invalid'); persist(item.id,context);
        renderFeedback();
      };
      label.append(input); host.append(label);
    }
    el('inputs').open = Boolean(data.draft.inputsOpen);
    renderFeedback();
  }
  function inputFields(item) {
    if (Array.isArray(item?.fields)) return item.fields.map(field=>({...field,label:field.label || field.name}));
    return Object.entries(item?.inputs || {}).filter(([name])=>fields[name]).map(([name,required])=>({...fields[name],name,required}));
  }
  function needsInput(field) {
    return field.required && !field.prefill && (field.default === undefined || field.default === '');
  }
  function applyParameters(params) {
    const item = flow();
    if (!item) return;
    const data = state();
    for (const name of Object.keys(item.inputs)) {
      if (params[name] == null) continue;
      const type = fields[name].type;
      data.draft.values[name] = type === 'object' ? JSON.stringify(params[name], null, 2)
        : type === 'lines' ? params[name].join('\n') : params[name];
    }
    persist();
    renderForm();
  }
  function readParameters(item) {
    if(Array.isArray(item.fields))return typedInputs.read();
    const parameters = {};
    for (const field of inputFields(item)) {
      const {name, required}=field, input = el('input-' + name);
      const value = input.type === 'checkbox' ? input.checked : input.value.trim();
      try {
        if (value === '') {
          if (required && field.default===undefined) throw Error('请填写'+field.label);
          continue;
        }
        const parsed = ['object','list','number','boolean'].includes(field.type) && typeof value==='string' ? JSON.parse(value)
          : field.type === 'lines' ? value.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : value;
        if (field.type === 'object' && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) throw Error(field.label+'需要 JSON 对象');
        if (field.type === 'list' && !Array.isArray(parsed)) throw Error(field.label+'需要 JSON 数组');
        parameters[name] = parsed;
      } catch (error) {
        el('inputs').open = true; input.setAttribute('aria-invalid','true'); input.focus();
        if (error instanceof SyntaxError) throw Error(field.label+'的 JSON 格式无效');
        throw error;
      }
    }
    return parameters;
  }
  function renderFeedback() {
    const item = flow(), data = state();
    const running = hasActiveRun(data);
    el('feedback').textContent = data.error || failedCatalog || (data.pending
      ? '提交尚未确认。可用原提交标识恢复。' : !item ? '请选择一个流程。'
      : !canChat(item) ? '此版本由自动触发入口执行，可在画布测试和查看运行记录。'
      : !item.runnable ? item.reason : !data.historyChecked ? (data.historyError || '正在确认此流程的运行状态…')
      : running ? '此流程正在处理上一条需求。' : '');
    el('feedback').classList.toggle('warn', Boolean(data.error || failedCatalog || data.historyError || (item && !item.runnable)));
    el('send').disabled = !canChat(item) || !item.runnable || Boolean(catalogRequest || data.waiting || data.pending || !data.historyChecked || running);
    el('message').disabled = !canChat(item);
    el('resume').hidden = !data.pending || data.waiting;
    el('edit').hidden = !item || (item.runnable && !data.issues?.length);
    el('edit').textContent='定位流程问题';
    el('edit').onclick=()=>{
      if(item && enterCanvas(item))window.DesktopWorkbench?.checkWorkflow({show:true});
    };
    el('live').hidden = !data.viewing;
    el('form').hidden = Boolean(data.viewing);
  }
  function runState(id, flowId) {
    if (!runs.has(id)) runs.set(id, {id, flowId, events:new Map(), cursor:0, task:null, error:''});
    return runs.get(id);
  }
  function hasActiveRun(data) {
    return data.ids.some(id => {
      const entry = runs.get(id);
      return !entry?.unavailable && !terminal(entry?.receipt?.status.state);
    });
  }
  const conversationRun = receipt => !receipt.trigger && receipt.entry !== 'canvas';
  function accept(receipt, flowId) {
    const entry = runState(receipt.id, flowId);
    if (entry.flowId !== flowId) return entry;
    entry.receipt = {...entry.receipt, ...receipt};
    if (receipt.input) entry.input = receipt.input;
    if (receipt.task && (!entry.task || receipt.task.status.timestamp >= entry.task.status.timestamp ||
        (!terminal(entry.task.status.state) && terminal(receipt.task.status.state)))) {
      entry.task = receipt.task;
      entry.receipt.status = entry.task.status;
    }
    if (entry.task && entry.task.status.timestamp >= entry.receipt.status.timestamp) entry.receipt.status = entry.task.status;
    return entry;
  }
  function receiptOf(task) {
    const spec = task.metadata.workflow, info = spec.flow || {};
    return {id:task.id, task, status:task.status, input:info.input, choices:info.choices, trigger:info.trigger, entry:info.entry, flow_id:info.id, version:info.revision || spec.version,
      started_at:spec.started_at, summary:info.input?.message || task.metadata.request?.subject || '分析运行'};
  }
  async function send(retryEntry = null) {
    const id = current, item = flow(), data = state();
    if (!matches(id) || !canChat(item) || data.waiting || data.viewing || catalogRequest ||
        (!data.pending && (!item.runnable || !data.historyChecked || hasActiveRun(data)))) return;
    stopSpeech();
    if (!data.pending) {
      try {
        const message = retryEntry?.input?.message ?? el('message').value.trim();
        if (!message && !Array.isArray(item.fields) && !retryEntry) { el('message').focus(); throw Error('请输入本轮需求。'); }
        const parameters = retryEntry?.input?.parameters ? {...retryEntry.input.parameters} : readParameters(item);
        if(retryEntry && parameters.notify && !retryEntry.task?.metadata?.workflow?.variables) {
          delete parameters.notify;
          delete parameters.recipients;
        }
        const picked = retryEntry?.receipt?.choices || {...choices(), reasoning_effort:effort()};
        const {knowledge_scope, ...runChoices} = picked;
        data.pending = {knowledgeScope:knowledge_scope || el('knowledge').value, fromDraft:!retryEntry, body:{revision:retryEntry?.receipt?.version || item.revision,
          key:crypto.randomUUID(), message, parameters, ...runChoices}};
        persist(id);
      } catch (error) { data.error = error.message; renderFeedback(); return; }
    }
    const outgoing = data.pending, context = {...scope(), knowledgeScope:outgoing.knowledgeScope};
    const ownsRun = () => AnalysisMode.sameOwner(context) && workspaces.get(id) === data;
    data.waiting = true; data.error = ''; data.issues=null;renderFeedback();
    try {
      const task = await api(path(id, '/runs'), 'POST', outgoing.body, undefined, context);
      if (!ownsRun() || taskMode(task) !== mode || task.metadata?.workflow?.flow?.id !== id) return;
      accept(receiptOf(task), id).animateReplies = true;
      if (!data.ids.includes(task.id)) data.ids.push(task.id);
      data.ids = data.ids.slice(-20);
      if (outgoing.fromDraft && data.draft.message.trim() === outgoing.body.message) data.draft.message = '';
      if (outgoing.fromDraft && outgoing.body.parameters?.notify === true && !Array.isArray(item.fields)) {
        delete data.draft.values.notify;
        if(matches(id) && el('input-notify'))el('input-notify').checked=false;
      }
      data.pending = null;
      if (AnalysisMode.current(context)) recordLoaded = false;
      if (matches(id)) {
        el('message').value = data.draft.message;
        renderThread({forceBottom:true}); renderHistory(); schedule(0);
      }
    } catch (error) {
      if (!ownsRun()) return;
      if (error.status && error.status < 500) data.pending = null;
      data.error = error.message;
      const inputIssue=error.issues?.find(issue=>issue.node===item.start && issue.code!=='INVALID_WORKFLOW' && issue.field);
      data.issues=inputIssue?null:error.issues;
      if(AnalysisMode.current(context) && matches(id) && inputIssue)typedInputs?.issueAt(inputIssue.field);
      if(data.issues?.length && AnalysisMode.current(context) && matches(id) && enterCanvas(item))
        window.DesktopWorkbench?.showWorkflowIssues(data.issues);
    } finally {
      data.waiting = false;
      if (ownsRun()) {
        persist(id,context);
        if (matches(id)) renderFeedback();
      }
    }
  }
  async function loadHistory(id, append = false) {
    if (!id || !matches(id)) return;
    const data = state(id), context = scope();
    const ownsHistory = () => AnalysisMode.sameOwner(context) && workspaces.get(id) === data;
    if (data.historyPending) return data.historyPending;
    const base = append ? '?before=' + data.cursor : '';
    data.historyPending = (async () => {
      try {
        const page = await readRun(path(id, '/runs') + base, context);
        if (!ownsHistory()) return;
        const items = page.items.filter(item => !deletedRecords.has(item.id));
        data.history = [...new Set([...(append ? data.history : []), ...items.map(item => item.id)])];
        items.forEach(item => accept(item, id));
        const activeIds = items.filter(item => item.flow_id === id && conversationRun(item) &&
          !terminal(runs.get(item.id).receipt.status.state)).map(item => item.id).reverse();
        data.ids = [...new Set([...data.ids, ...activeIds])].slice(-20);
        if (!append) data.historyChecked = true;
        data.cursor = page.next_before; data.historyError = '';
        if (activeIds.length) persist(id,context);
      } catch (error) {
        if (ownsHistory()) data.historyError = error.message;
      }
    })();
    await data.historyPending;
    data.historyPending = null;
    if (ownsHistory() && matches(id)) { renderThread(); renderHistory(); renderFeedback(); schedule(0); }
  }
  async function loadRun(id, flowId) {
    if (!matches(flowId)) return;
    const entry = runState(id, flowId), context = scope();
    const ownsRun = () => AnalysisMode.sameOwner(context) && runs.get(id) === entry && !deletedRecords.has(id);
    if (entry.loading) return entry.loading;
    entry.loading = (async () => {
      try {
        const receipt = await readRun(path(flowId, '/runs/' + encodeURIComponent(id)), context);
        if (!ownsRun() || receipt.id !== id ||
            (receipt.flow_id && receipt.flow_id !== flowId) || taskMode(receipt.task) !== mode) return;
        accept(receipt, flowId);
        let page;
        do {
          if (!AnalysisMode.current(context) || !matches(flowId)) return;
          page = await readRun('tasks/'+encodeURIComponent(id)+'/events?after='+entry.cursor, context);
          if (!ownsRun()) return;
          for (const event of page.events) {
            entry.events.set(event.seq, event); entry.cursor = Math.max(event.seq, entry.cursor);
          }
        } while (page.events.length === 100 && matches(flowId));
        entry.drained = page.events.length < 100;
        entry.error = '';
      } catch (error) {
        if (ownsRun()) {
          entry.error = error.message;
          entry.unavailable = [403,404].includes(error.status);
        }
      } finally {
        entry.loading = null;
        if (ownsRun() && matches(flowId)) {
          renderThread(); renderHistory(); renderFeedback();
        }
      }
    })();
    return entry.loading;
  }
  async function watch() {
    const id = current, context = scope();
    if (!matches(id) || !id || document.hidden) return;
    const data = state(id), ids = new Set([...data.ids, ...(data.viewing ? [data.viewing] : [])]);
    const needsRead = entry => !entry.unavailable && (!entry.task || !terminal(entry.task.status.state) || !entry.drained);
    const entries = [...ids].map(tid => runState(tid, id)).filter(needsRead);
    await Promise.all(entries.map(entry => loadRun(entry.id, id)));
    if (!matches(id) || !AnalysisMode.current(context)) return;
    const pending = entries.filter(needsRead);
    if (!pending.length) return;
    const waiting = pending.every(entry => WorkflowNodeUI.pendingInput(entry.task, [...entry.events.values()]));
    schedule(pending.some(entry => entry.error) ? 2300 : waiting ? 2000 : 300);
  }
  function schedule(delay = 650) { clearTimeout(timer); timer = setTimeout(watch, delay); }
  function resume(id) {
    loadHistory(id);
    if (matches(id)) schedule(0);
  }
  async function cancel(entry) {
    if (entry.canceling || !matches(entry.flowId)) return;
    const id = entry.flowId, context = scope();
    entry.canceling = true; renderThread();
    try {
      const task = await api('tasks/'+entry.id+'/cancel', 'POST', {}, undefined, context);
      if (!AnalysisMode.sameOwner(context) || task.id !== entry.id || taskMode(task) !== mode) return;
      accept(receiptOf(task), id);
      entry.drained = false;
      if (matches(id)) schedule(0);
    } catch (error) {
      if (AnalysisMode.sameOwner(context)) entry.error = error.message;
    } finally {
      entry.canceling = false;
      if (AnalysisMode.sameOwner(context) && matches(id)) { renderThread(); renderHistory(); }
    }
  }
  function trace(entry, host, opened, generating) {
    const context=scope();
    const task = entry.task, graph = task.metadata.workflow.graph, events = [...entry.events.values()].sort((a,b) => a.seq - b.seq);
    const nodes = new Map(), reached = new Set();
    const specs = new Map((graph?.nodes || []).flatMap(node => [[node.id,node.data],[node.data.actualKey,node.data]]));
    for (const event of events) {
      for (const step of event.steps || []) if (!nodes.has(step.id)) nodes.set(step.id, {label:step.label, events:[]});
      if (!event.step) continue;
      if (!nodes.has(event.step)) nodes.set(event.step, {label:event.label, events:[]});
      const item = nodes.get(event.step);
      item.events.push(event);
      if (event.kind === 'step') Object.assign(item, {status:event.status, duration:event.duration_ms, label:event.label || item.label});
      if (event.kind === 'node_result' && !item.status) item.status = event.status;
      // Legacy runners can emit a branch check before deciding to skip the node.
      if ((event.kind === 'step' || event.kind === 'node_result') && reachedStates.has(event.status)) reached.add(event.step);
      const type = specs.get(event.step)?.type;
      const hits=event.summary?.hits || event.summary?.citations;
      if (event.kind === 'knowledge_search') {
        item.note = event.failure ? '资料检索失败' : event.citations?.length
          ? '已检索到 '+event.citations.length+' 段知识库资料' : '本轮未命中知识资料';
      } else if (event.kind === 'node_result' && WorkflowNodeUI.knowledgeKinds.includes(type) && hits?.length) {
        item.note = '已检索到 '+hits.length+' 段知识库资料';
      } else if (event.kind === 'node_result' && event.summary?.selected && event.summary?.label && WorkflowNodeUI.branched(type)) {
        item.note = '命中 '+event.summary.label;
      } else if (event.kind === 'extraction') {
        item.note = '已提取 '+event.extracted.length+' 项 · 待补齐 '+event.missing.length+' 项';
      } else if (event.kind === 'node_result' && type === 'report') item.note = '分析报告已生成';
      else if (event.kind === 'market_observation') item.note = [event.label, event.reason].filter(Boolean).join(' · ');
      else if (event.reason || ['tool','report','knowledge','forecast'].includes(event.kind)) item.note = event.reason || event.label;
    }
    const remember = (key, value) => {
      if (!AnalysisMode.current(context) || !matches(entry.flowId)) return;
      const storage = 'trace.' + entry.id;
      write(storage, {...read(storage,context), [key]:value},context);
    };
    const list = mk('ol', 'wfchat-timeline');
    for (const id of reached) {
      const node = nodes.get(id);
      const li = mk('li', 'wfchat-step');
      li.dataset.state = node.status || 'waiting';
      const details = mk('details'); details.dataset.step = id; details.open = opened.has(id);
      details.ontoggle = () => remember(id, details.open);
      const row = mk('summary', 'wfchat-step-head');
      const label = mk('span', 'wfchat-step-name');
      text(label, 'strong', specs.get(id)?.label || node.label);
      if (node.note && node.note !== specs.get(id)?.label) text(label, 'span', node.note, 'hint wfchat-node-note');
      row.append(label);
      text(row, 'span', [stateLabel[li.dataset.state] || li.dataset.state, duration(node.duration)].filter(Boolean).join(' · '), 'wfchat-status');
      details.append(row);
      const latestModel=node.events.findLastIndex(event=>event.kind==='model');
      for (const channel of ['text','reasoning_content']) {
        const draft=node.events.slice(latestModel+1).filter(event=>event.kind==='model_delta' && event.channel===channel)
          .map(event=>event.delta).join('');
        if(draft) {
          text(details,'span',channel==='text'?'模型增量正文':'模型增量推理','wfchat-detail-label');
          text(details,'pre',draft);
        }
      }
      for (const event of node.events) {
        const sections = [['输入摘要', event.input_summary], ['输出摘要', event.summary], ['来源', event.source],
          ['字段提取',event.kind==='extraction'?{'已提取':event.extracted,'待补齐':event.missing,'校验失败':event.invalid}:null],
          ['工具调用', event.kind==='tool'?WorkflowNodeUI.toolEvent(event):null],
          ['行情依据', event.kind==='market_observation'?event.label:null], ['原因', event.reason], ['错误', event.code]];
        for (const [label,value] of sections) if (value != null && value !== '') {
          text(details, 'span', label, 'wfchat-detail-label');
          text(details, typeof value === 'object' ? 'pre' : 'p', typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value));
        }
      }
      li.append(details); list.append(li);
    }
    const thinking = ['submitted', 'working', 'running'].includes(task.status.state);
    const title = thinking ? (generating ? '正在生成回复' : '正在思考') : '执行时间线';
    if (list.children.length) {
      const outer = mk('details', 'wfchat-trace');
      const closed = read('trace.' + entry.id)?.['trace-closed'];
      outer.open = closed === undefined ? thinking && !generating : !closed;
      const summary = text(outer, 'summary', title+' · '+list.children.length+' 个节点');
      summary.onclick = () => remember('trace-closed', outer.open);
      outer.append(list); host.append(outer);
    } else if (thinking) {
      text(host, 'p', title + '…', 'hint wfchat-trace');
    }
  }
  function scheduleReplyFrame() {
    if (!replyFrame && active() && el('messages').querySelector('[data-typing]')) {
      replyFrame = requestAnimationFrame(revealReplies);
    }
  }
  function revealReplies() {
    replyFrame = 0;
    if (!active()) return;
    const thread = el('thread'), atEnd = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 48;
    for (const body of thread.querySelectorAll('pre[data-typing]')) {
      const target = replyTargets.get(body), content = body.firstChild;
      if (reducedMotion.matches) content.data = target;
      else content.appendData(String.fromCodePoint(target.codePointAt(content.length)));
      if (content.length === target.length) body.removeAttribute('data-typing');
    }
    if (atEnd && !state().viewing) thread.scrollTop = thread.scrollHeight;
    scheduleReplyFrame();
  }
  function collectReplies(entry, data) {
    const replies = new Map(), activeRun = !terminal(entry.task.status.state);
    for (const event of entry.events.values()) {
      if (event.kind === 'workflow_reply') replies.set(event.node, event);
      if (event.kind === 'workflow_reply_reset') replies.delete(event.node);
      if (activeRun && event.kind === 'workflow_reply_delta') {
        const previous = replies.get(event.node);
        replies.set(event.node, {...event, format:'text', partial:true, value:(previous?.value || '') + event.delta});
      }
    }
    for (const output of [...(data?.workflow_replies || []), ...(data?.workflow_outputs || [])]) {
      replies.set(output.node || output.label, output);
    }
    return replies;
  }
  function renderReply(entry, host, key, reply, readonly) {
    const result = mk('section', 'wfchat-output');
    text(result, 'strong', reply.label);
    const isText = reply.format !== 'json';
    const value = String((isText ? reply.value : JSON.stringify(reply.value, null, 2)) ?? '');
    const animate = isText && !readonly && entry.animateReplies && !reducedMotion.matches;
    entry.replyBodies ??= new Map();
    const body = entry.replyBodies.get(key) || mk('pre');
    entry.replyBodies.set(key, body);
    body.classList.toggle('wfchat-answer', isText);
    if (!animate || !value.startsWith(body.textContent)) body.textContent = animate && reply.partial ? '' : value;
    if (!body.firstChild) body.append(document.createTextNode(''));
    replyTargets.set(body, value);
    body.toggleAttribute('data-typing', animate && body.textContent !== value);
    result.append(body);
    host.append(result);
  }
  function hasResearchReport(task, events) {
    const workflow = task.metadata?.workflow, status = task.status.state;
    if (workflow?.debug || !['stock-qa', 'stock-research'].includes(workflow?.flow?.id)) return false;
    const replies = task.artifacts?.[0]?.parts?.[0]?.data?.workflow_replies;
    const valid = reply => reply.node === 'reply' && typeof reply.value === 'string' && reply.value.trim();
    if (status === 'completed') return replies?.some(valid);
    return terminal(status) && events && [...events.values()].some(reply => reply.kind === 'workflow_reply' && valid(reply));
  }
  async function reportHtml(id, context) {
    const response = await fetch('/api/tasks/'+encodeURIComponent(id)+'/report',
      {headers:{'X-Memory-Key':context.key, 'X-Analysis-Mode':context.mode}});
    if (!response.ok) throw Error('无法读取此运行的报告。');
    return response.text();
  }
  function saveReport(html, filename) {
    const url = URL.createObjectURL(new Blob([html], {type:'text/html;charset=utf-8'}));
    const link = mk('a'); link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function downloadResearchReport(id, context, current) {
    const view = AnalysisMode.capture();
    const html = await reportHtml(id, context);
    if (current() && AnalysisMode.current(view)) saveReport(html, 'stock-research-'+id+'.html');
  }
  async function showTaskReport(id, context, current) {
    const view = AnalysisMode.capture();
    if (!AnalysisMode.sameOwner(context) || !current()) return;
    const {layer, body} = dialog('分析报告');
    text(body, 'p', '正在读取报告…', 'hint');
    try {
      const html = await reportHtml(id, context);
      if (!layer.open || !current() || !AnalysisMode.current(view)) return;
      const frame = mk('iframe', 'wfchat-report');
      const preview = new DOMParser().parseFromString(html, 'text/html');
      preview.querySelectorAll('script').forEach(script => script.remove());
      frame.title = '本次分析报告'; frame.setAttribute('sandbox','');
      frame.srcdoc = '<!doctype html>' + preview.documentElement.outerHTML;
      const download = button('下载原报告', () => {
        if (current() && AnalysisMode.current(view)) saveReport(html, 'analysis-'+id+'.html');
      });
      body.replaceChildren(frame, download);
    } catch (error) { if (layer.open) body.textContent = error.message; }
  }
  function article(id, readonly) {
    const entry = runState(id, current), task = entry.task, receipt = entry.receipt, context=scope();
    const currentArticle = articles.get(id) || mk('article', 'wfchat-run');
    articles.set(id, currentArticle);
    const signature = JSON.stringify([task?.status, entry.cursor, entry.error, entry.canceling, readonly, entry.input, receipt?.summary]);
    if (currentArticle.dataset.signature === signature) return currentArticle;
    const traceFocused = currentArticle.contains(document.activeElement) && document.activeElement.matches('.wfchat-trace > summary');
    const opened = new Set(Object.entries(read('trace.' + id) || {}).filter(([, open]) => open).map(([step]) => step));
    for (const node of currentArticle.querySelectorAll('details[data-step][open]')) opened.add(node.dataset.step);
    currentArticle.dataset.signature = signature; currentArticle.dataset.run = id;
    currentArticle.replaceChildren();
    const bubble = mk('div', 'wfchat-message');
    text(bubble, 'span', '本轮需求', 'wfchat-meta');
    text(bubble, 'p', entry.input?.message || receipt?.summary || '正在读取历史输入…');
    if (entry.input && Object.keys(entry.input.parameters || {}).length) {
      const params = mk('details');
      text(params, 'summary', '查看发送参数');
      text(params, 'pre', JSON.stringify(entry.input.parameters, null, 2));
      bubble.append(params);
    }
    currentArticle.append(bubble);
    if (entry.error) {
      text(currentArticle, 'p', '读取或操作中断 · ' + entry.error, 'warn');
      if (!entry.unavailable) currentArticle.append(button('重新读取进度', () => schedule(0)));
    }
    if (!task) return currentArticle;
    entry.animateReplies ??= !readonly && !terminal(task.status.state);
    const version = receipt.version?.slice(0, 10) || '旧版本';
    const progress = mk('div', 'wfchat-execution');
    const head = mk('header', 'wfchat-run-head');
    text(head, 'strong', stateLabel[task.status.state] || task.status.state);
    text(head, 'span', '版本 '+version, 'wfchat-version');
    if(receipt.trigger)text(head,'span',WorkflowNodeUI.triggerLabel(receipt.trigger),'wfchat-meta');
    text(head, 'time', shortTime(receipt.started_at || task.status.timestamp), 'wfchat-meta');
    const interactive = !terminal(task.status.state) && (!readonly || conversationRun(receipt));
    head.append(button('查看任务详情', () => {
      if (matches(entry.flowId) && AnalysisMode.current(context)) window.DesktopRecords.inspectRun(task);
    }));
    if (interactive) {
      const stop = button('取消运行', () => cancel(entry)); stop.disabled = Boolean(entry.canceling); head.append(stop);
    }
    progress.append(head);
    const data = task.artifacts?.[0]?.parts?.[0]?.data;
    const analysis = data?.analysis, replies = collectReplies(entry, data);
    trace(entry, progress, opened, [...replies.values()].some(reply => reply.partial));
    if(interactive)WorkflowNodeUI.humanAction(progress,task,[...entry.events.values()].sort((a,b)=>a.seq-b.seq),
      async values=>{
        if (!AnalysisMode.current(context) || !matches(entry.flowId) || !currentArticle.isConnected)
          throw Error('请重新打开本次运行后确认。');
        const result = await api('tasks/'+encodeURIComponent(id)+'/continue','POST',values,undefined,context);
        if (AnalysisMode.sameOwner(context) && matches(entry.flowId)) schedule(0);
        return result;
      });
    for (const [key, reply] of replies) renderReply(entry, progress, key, reply, readonly);
    if (!analysis) for (const event of entry.events.values()) {
      if (event.kind !== 'chart' || !event.svg) continue;
      const chart = mk('figure', 'wfchat-output');
      const img = mk('img'); img.alt = event.label; img.style.maxWidth = '100%';
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(event.svg);
      chart.append(img); text(chart, 'figcaption', event.caption, 'hint'); progress.append(chart);
    }
    if (analysis) {
      const result = mk('div', 'wfchat-result');
      text(result, 'strong', (analysis.prediction?.subject || '分析')+' · '+(analysis.status === 'degraded' ? '报告已生成，分析存在降级' : '报告已生成'));
      result.append(button('打开报告', () => showTaskReport(entry.id, context, () => matches(entry.flowId)), 'btn'));
      progress.append(result);
    } else if (task.status.state === 'failed') {
      const error = task.metadata.error;
      text(progress, 'p', error?.message || '执行失败，请查看节点时间线。', 'warn');
    }
    if (terminal(task.status.state)) {
      const actions = mk('div', 'actions wfchat-run-actions');
      if (receipt.report === 'research' || hasResearchReport(task, entry.events)) actions.append(action('下载研究报告', () =>
        downloadResearchReport(id, context, () => matches(entry.flowId) && currentArticle.isConnected)));
      actions.append(button('查看执行版本', () => showDefinition({graph:task.metadata.workflow.graph, revision:receipt.version}, true)));
      if (canOpenRunCanvas(entry)) actions.append(button('在画布查看本次运行', () => openRunCanvas(id)));
      if (!readonly && flow() && entry.input && !receipt.trigger && task.metadata.workflow.flow && ['failed','canceled'].includes(task.status.state)) {
        actions.append(button('重试此版本', () => send(entry)));
      }
      progress.append(actions);
    }
    currentArticle.append(progress);
    if (traceFocused) progress.querySelector('.wfchat-trace > summary')?.focus({preventScroll:true});
    return currentArticle;
  }
  function renderThread({forceBottom = false, restore = false} = {}) {
    const thread = el('thread'), data = state();
    const atEnd = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 48;
    const scroll = thread.scrollTop;
    const ids = data.viewing ? [data.viewing] : data.ids;
    const host = el('messages');
    if (!ids.length) {
      const blank = mk('div', 'wfchat-empty');
      text(blank, 'span', '↳', 'wfchat-empty-mark').setAttribute('aria-hidden', 'true');
      text(blank, 'h2', flow() ? '这个流程需要完成什么？' : '从选择流程开始');
      text(blank, 'p', flow() ? '输入需求并补充参数，节点进度会出现在这里。' : '选择本轮使用的流程，再输入分析需求。', 'hint');
      if (!flow()) blank.append(button('选择流程', choose, 'btn primary'));
      host.replaceChildren(blank);
    } else {
      const incoming = ids.map(id => article(id, Boolean(data.viewing)));
      if (host.children.length !== incoming.length || incoming.some((node,index) => node !== host.children[index])) host.replaceChildren(...incoming);
    }
    if (restore && !data.viewing && Number.isFinite(data.scroll)) thread.scrollTop = data.scroll;
    else if (forceBottom || (!data.viewing && atEnd && !restore)) thread.scrollTop = thread.scrollHeight;
    else thread.scrollTop = restore ? (data.viewing ? 0 : thread.scrollHeight) : scroll;
    scheduleReplyFrame();
  }
  function canOpenRunCanvas({flowId, receipt}) {
    return flow()?.id === flowId && (!receipt.flow_id || receipt.flow_id === flowId);
  }
  function openRunCanvas(id) {
    const item = flow();
    if (item && enterCanvas(item)) window.DesktopWorkbench?.openRecordedRun(item.id, id);
  }
  function viewRun(id) {
    const data = state();
    stopSpeech();
    if (!data.viewing) data.scroll = el('thread').scrollTop;
    data.viewing = id; persist(); renderThread({restore:true}); renderFeedback(); renderHistory();
    loadRun(id, current); schedule();
  }
  function deleteRun(entry) {
    const context = scope(), {layer, body} = dialog('删除运行记录');
    const {id, flowId} = entry;
    text(body, 'p', '确定删除这条运行及其进度和报告吗？');
    text(body, 'p', entry.receipt.summary, 'hint');
    const feedback = text(body, 'p', '', 'warn'); feedback.role = 'alert';
    const actions = mk('div', 'actions'), cancel = button('取消', () => layer.close());
    const remove = button('确认删除', async () => {
      remove.disabled = true; feedback.textContent = '';
      try {
        await api('tasks/'+encodeURIComponent(id), 'DELETE', undefined, undefined, context);
      } catch (error) {
        if (error.status !== 404) { feedback.textContent = error.message; remove.disabled = false; return; }
      }
      if (!AnalysisMode.sameOwner(context)) return;
      layer.close();
      deletedRecords.add(id);
      const data = state(flowId);
      data.ids = data.ids.filter(value => value !== id);
      data.history = data.history.filter(value => value !== id);
      if (data.viewing === id) { stopSpeech(); data.viewing = ''; }
      runs.delete(id); articles.delete(id); persist(flowId,context);
      const refresh = Workbench.removedTask(id, context);
      if (matches(flowId)) {
        renderThread({restore:true}); renderFeedback(); renderHistory(); schedule(0);
        (el('history').querySelector('.wfchat-history-row') || el('choose')).focus({preventScroll:true});
      }
      try { await refresh; } catch (error) { if (AnalysisMode.current(context)) notice(error.message, true); }
    }, 'btn tiny wfcat-delete');
    actions.append(cancel, remove); body.append(actions); cancel.focus();
  }
  function runActions(entry) {
    const {id, flowId, receipt, task} = entry;
    const entries = [['查看本次运行', () => viewRun(id)]];
    if (canOpenRunCanvas(entry)) entries.push(['在画布查看本次运行', () => openRunCanvas(id)]);
    const stillHere = () => matches(flowId) && !deletedRecords.has(id);
    if (receipt.report === 'research' || task && hasResearchReport(task)) entries.push(['下载研究报告', () => downloadResearchReport(id, scope(), stillHere)]);
    if (receipt.report === 'analysis' || task?.artifacts?.[0]?.parts?.[0]?.data?.analysis) entries.push(['打开分析报告', () => showTaskReport(id, scope(), stillHere)]);
    entries.push(['复制任务 ID', async () => { await navigator.clipboard.writeText(id); if (stillHere()) notice('已复制任务 ID'); }]);
    if (terminal(receipt.status.state)) entries.push(['删除记录', () => deleteRun(entry), true]);
    return entries;
  }
  function renderHistory() {
    const data = state(), host = el('history'), ids = [...new Set([...data.ids.slice().reverse(), ...data.history])];
    const recordedAt = id => runs.get(id)?.receipt?.started_at || runs.get(id)?.receipt?.status.timestamp || '';
    ids.sort((a,b) => recordedAt(b).localeCompare(recordedAt(a)));
    const items = ids.map(id => runs.get(id)).filter(entry => entry?.receipt);
    const signature = JSON.stringify([identity?.owner, current, Boolean(flow()), data.viewing, data.historyError, data.cursor, items.map(({receipt}) =>
      [receipt.id, receipt.status, receipt.summary, receipt.version, receipt.started_at, receipt.duration_ms, receipt.report])]);
    if (host.dataset.signature === signature) return;
    host.dataset.signature = signature;
    const focused = host.contains(document.activeElement) ? document.activeElement : menuAnchor;
    const focusedId = focused?.dataset.run || focused?.previousElementSibling?.dataset.run;
    if (menuAnchor && host.contains(menuAnchor)) closeContextMenu();
    host.replaceChildren();
    if (!flow() || !ids.length) text(host, 'p', data.historyError || (flow() ? '此流程暂无运行。' : '选择流程后查看运行。'), 'hint wfchat-aside-note');
    for (const entry of items) {
      const {id, receipt:item} = entry;
      const row = button('', () => viewRun(id), 'wfchat-history-row');
      row.dataset.run = id; row.setAttribute('aria-pressed', String(id === data.viewing));
      const more = attachContextMenu(row, '运行操作 · '+item.summary, () => runActions(entry));
      const meta = [stateLabel[item.status.state], shortTime(item.started_at || item.status.timestamp), item.version?.slice(0,8), duration(item.duration_ms)]
        .filter(Boolean).join(' · ');
      text(row, 'strong', item.summary).title = item.summary;
      text(row, 'span', meta, 'hint').title = meta;
      const line = mk('div', 'wfchat-history-entry');
      line.append(row, more); host.append(line);
      if (id === focusedId) (focused.dataset.run ? row : more).focus({preventScroll:true});
    }
    if (ids.length && data.historyError) text(host,'p',data.historyError,'warn wfchat-aside-note');
    el('more').hidden = !data.cursor && !data.historyError;
    el('more').textContent = data.historyError && !data.cursor ? '重新读取运行记录' : '加载更早的运行';
  }
  function render() { renderCurrentFlow(); renderForm(); renderThread({restore:true}); renderHistory(); }

  async function openTask(task) {
    const id = task.metadata.workflow.flow.id;
    window.ConsoleNavigation.navigate('workflow-chat');
    const context = scope();
    await loadCatalog();
    if (!AnalysisMode.current(context) || !active()) return;
    accept(receiptOf(task), id);
    state(id).viewing = task.id; select(id, {historical:true});
    await loadRun(task.id, id);
  }
  async function openDefinition(id) {
    setSurface('chat');
    const context=scope();
    await loadCatalog();
    if(AnalysisMode.current(context) && active() && flows.has(id))select(id);
  }

  async function saveCanvas(snapshot, {direct = false} = {}) {
    const context = scope(), template = snapshot.definition, executionChoices=choices(context);
    const editing = template?.mode === 'custom' && !template.builtin ? template : null;
    const canvasVisible = () => AnalysisMode.current(context) && document.body.dataset.view === 'analysis' &&
      surface() === 'canvas';
    async function save(values, error) {
      if (!canvasVisible()) return false;
      try {
        const saved = await api(editing ? path(editing.id) : endpoint, editing ? 'PUT' : 'POST',
          {...values, graph:snapshot.graph, draft:true, draft_edits:snapshot.edits, ...executionChoices,
            ...(editing ? {base_revision:editing.revision} : {})}, undefined, context);
        if (!AnalysisMode.sameOwner(context)) return false;
        const applied = window.DesktopWorkbench.savedDefinition(saved,snapshot);
        storeFlow({...saved, runnable:!saved.draft});
        if (applied && canvasVisible()) {
          write('selected', saved.id,context);
          current = saved.id;
          showDirectory();
        } else loadCatalog({reload:true});
        return true;
      } catch (failure) {
        if (AnalysisMode.current(context)) error(failure);
        return false;
      }
    }
    if (direct && editing) {
      const key = context.workspace + ':' + context.owner + ':' + editing.id;
      if (canvasSaves.has(key)) return;
      canvasSaves.add(key);
      try {
        await save({name:editing.name, description:editing.description, inputs:editing.inputs}, failure => {
          if (canvasVisible() && window.DesktopWorkbench.canvasSnapshot().source === snapshot.source)
            window.DesktopWorkbench.explainError(failure);
        });
      } finally { canvasSaves.delete(key); }
      return;
    }
    await loadCatalog();
    if (!canvasVisible()) return;
    const {layer, body} = dialog(editing ? '流程名称与卡片' : '保存流程');
    const form = mk('form', 'stack');
    form.innerHTML = '<label class="field"><span>流程名称</span><input name="name" maxlength="80" required></label>'+
      '<label class="field"><span>描述</span><textarea name="description" maxlength="400" rows="2"></textarea></label>'+
      '<label class="field"><span>流程图像 · PNG、JPEG 或 WebP，最大 512 KiB</span><input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label>'+
      '<div class="wfcat-image wfcat-image-preview" data-image-preview></div><button type="button" class="btn tiny" data-image-reset>恢复默认图标</button>'+
      '<fieldset class="stack"><legend>开始节点的输入参数</legend></fieldset><p class="warn" role="alert"></p>'+
      '<button type="submit" class="btn primary">保存流程版本</button>';
    form.elements.name.value = editing?.name || (template?.builtin || template?.id === 'system' ? template.name + ' 副本' : '');
    form.elements.description.value = (editing || template)?.description || '';
    let selectedImage = editing?.image || null, resetImage = false;
    const preview = form.querySelector('[data-image-preview]');
    const showImage = image => {
      preview.replaceChildren(); preview.classList.toggle('wfcat-default-image', !image);
      if (image) { const img = document.createElement('img'); img.src = 'data:' + image.mime + ';base64,' + image.data; img.alt = '流程图像'; preview.append(img); }
    };
    showImage(selectedImage);
    form.elements.image.onchange = async () => {
      const file = form.elements.image.files?.[0]; if (!file) return;
      if (file.size > 512 * 1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) {
        form.querySelector('[role="alert"]').textContent = '请选择不超过 512 KiB 的 PNG、JPEG 或 WebP 图像。'; form.elements.image.value = ''; return;
      }
      const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file); });
      selectedImage = {mime:file.type, data}; resetImage = false; showImage(selectedImage);
    };
    form.querySelector('[data-image-reset]').onclick = () => { selectedImage = null; resetImage = true; form.elements.image.value = ''; showImage(null); };
    const custom=WorkflowNodeUI.isVariable(snapshot.graph);
    const defaultFields = template?.inputs || flows.get('system')?.inputs || {prediction:true};
    form.querySelector('fieldset').hidden=custom;
    for (const [key, field] of custom?[]:Object.entries(fields)) {
      const label = mk('label', 'field wfchat-definition-field');
      text(label, 'span', field.label);
      const select = mk('select'); select.name = 'field-' + key;
      select.append(new Option('不使用', ''), new Option('选填', 'optional'), new Option('必填', 'required'));
      select.value = defaultFields[key] ? 'required' : key in defaultFields ? 'optional' : '';
      select.disabled = key === 'prediction';
      label.append(select); form.querySelector('fieldset').append(label);
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      const inputs = {prediction:true};
      for (const select of form.querySelectorAll('select')) if (select.value) inputs[select.name.slice(6)] = select.value === 'required';
      const values = {name:form.elements.name.value, description:form.elements.description.value, inputs};
      if (selectedImage || resetImage) values.image = selectedImage;
      form.querySelector('[data-locate-node]')?.remove();
      const ok = await save(values,
        failure => {
          form.querySelector('[role="alert"]').textContent = failure.message;
          if(!snapshot.graph.nodes.some(node=>failure.message.split(' · ').includes(node.id)))return;
          const locate=mk('button','btn tiny','定位节点配置');locate.type='button';locate.dataset.locateNode='';
          locate.onclick=()=>{
            layer.close();
            if(AnalysisMode.current(context) && window.DesktopWorkbench.canvasSnapshot().source===snapshot.source)
              window.DesktopWorkbench.explainError(failure);
          };
          submit.before(locate);
        });
      if (ok) layer.close();
      submit.disabled = false;
    };
    body.append(form); form.elements.name.focus();
  }
  function init() {
    root = mk('section', 'workflow-chat');
    root.id = 'workflow-chat'; root.hidden = true;
    root.setAttribute('aria-label','流程对话');
    root.innerHTML = `
      <div class="wfchat-main"><section id="workflow-chat-thread" class="wfchat-thread" aria-label="流程对话记录" tabindex="0"><div id="workflow-chat-messages"></div></section>
        <form id="workflow-chat-form" class="wfchat-form">
          <textarea id="workflow-chat-message" rows="2" maxlength="4000" aria-label="本轮需求" placeholder="输入本轮分析需求…" required></textarea>
          <div class="wfchat-toolbar"><div class="composer-tools-left">
            <details id="workflow-chat-inputs" class="wfchat-inputs"><summary id="workflow-chat-parameter-toggle" class="composer-tool" aria-label="补充流程参数" title="补充流程参数">${ComposerControls.icon('plus')}<span></span></summary>
              <div class="wfchat-input-panel"><div class="actions"><button type="button" class="btn tiny" id="workflow-chat-fill">带入分析资料</button></div>
                <div id="workflow-chat-parameters"></div>
                <label class="field"><span>本轮资料库</span><select id="workflow-chat-knowledge"><option value="local">本机资料</option><option value="private">旧版私有资料</option></select></label>
              </div>
            </details><button type="button" class="composer-tool" id="workflow-chat-choose">选择流程</button></div>
            <div class="composer-tools-right"></div></div>
          <div class="wfchat-send-row"><p id="workflow-chat-feedback" role="status" class="hint"></p><button type="button" class="btn tiny" id="workflow-chat-edit" hidden>打开流程</button>
            <button type="button" class="btn tiny" id="workflow-chat-resume" hidden>恢复提交</button></div>
        </form>
        <button type="button" class="btn tiny" id="workflow-chat-live" hidden>返回当前会话</button>
      </div>
      <aside class="wfchat-aside" aria-label="流程与运行历史">
        <details id="workflow-chat-aside" open><summary>流程与运行历史</summary><div class="wfchat-aside-content">
          <section><h2>当前流程</h2><div id="workflow-chat-definition"></div></section>
          <section><h2>运行历史</h2><div id="workflow-chat-history"></div>
            <button type="button" class="btn tiny" id="workflow-chat-more" hidden>加载更早的运行</button></section>
        </div></details>
      </aside>`;
    const controls = root.querySelector('.composer-tools-right');
    const voice = ComposerControls.button('workflow-chat-voice', '语音输入', ComposerControls.icon('mic'));
    const submit = mk('button', 'composer-send');
    submit.id = 'workflow-chat-send'; submit.type = 'submit'; submit.title = '发送并运行';
    submit.setAttribute('aria-label', submit.title); submit.innerHTML = ComposerControls.icon('arrow');
    controls.append(voice, submit);
    stopSpeech = ComposerControls.speechInput(voice, el('message'), () => {
      const id = current, context = scope();
      return () => matches(id) && AnalysisMode.current(context) && !state(id).viewing;
    }, error => { state().error = error; renderFeedback(); });
    document.querySelector('[data-view-pane="analysis"]').prepend(root);
    directoryRoot = mk('section', 'workflow-catalog');
    directoryRoot.hidden = true;
    directoryRoot.tabIndex = -1;
    directoryRoot.setAttribute('aria-label', '流程目录');
    directoryRoot.innerHTML = '<main class="wfcat-main"><p class="wfcat-status hint" role="status"></p><div class="wfcat-grid"></div></main>';
    contextMenu = mk('div', 'canvas-context-menu wfcat-context-menu');
    contextMenu.popover = 'auto'; contextMenu.role = 'menu'; document.body.append(contextMenu);
    contextMenu.ontoggle = () => { if (!contextMenu.matches(':popover-open')) closeContextMenu(); };
    window.addEventListener('resize', closeContextMenu);
    document.addEventListener('scroll', closeContextMenu, true);
    document.querySelector('[data-view-pane="analysis"]').prepend(directoryRoot);
    shortcut = $('workflow-chat-nav');
    canvasShortcut = $('workflow-canvas-nav');
    el('choose').onclick = choose;
    el('edit').onclick = () => enterCanvas(flow());
    el('resume').onclick = () => send();
    el('more').onclick = () => loadHistory(current, Boolean(state().cursor));
    el('live').onclick = () => { state().viewing = ''; persist(); renderThread({restore:true}); renderFeedback(); renderHistory(); schedule(0); };
    el('message').oninput = () => { state().draft.message = el('message').value; persist(); };
    el('form').onsubmit = event => { event.preventDefault(); send(); };
    el('inputs').ontoggle = () => {
      if (active() && current) { state().draft.inputsOpen = el('inputs').open; persist(); }
    };
    el('knowledge').onchange = () => { state().draft.knowledge = el('knowledge').value; persist();typedInputs?.loadFiles(true); };
    el('fill').onclick = () => {
      try { applyParameters(JSON.parse($('task-data').value)); }
      catch (_) { state().error = '请先在分析资料中准备可用的预测数据。'; renderFeedback(); }
    };
    el('thread').onscroll = () => { if (active() && !state().viewing) state().scroll = el('thread').scrollTop; };
    const narrow = matchMedia('(max-width: 780px)');
    const layout = () => { el('aside').open = !narrow.matches || Boolean(read('narrow-panel')); };
    narrow.addEventListener('change', layout); layout();
    el('aside').ontoggle = () => { if (narrow.matches) write('narrow-panel',el('aside').open); };
    new MutationObserver(syncView).observe(document.body, {attributes:true, attributeFilter:['data-view','class']});
    document.addEventListener('visibilitychange', () => { if (active() && !document.hidden) schedule(0); });
    window.addEventListener('online', () => { if (active()) { schedule(0); loadHistory(current); } });
    window.addEventListener('pagehide', () => { if (active()) persist(); });
    syncView();
  }
  return {init, syncView, navigate, surface, saveCanvas, openTask, openDefinition, showTaskReport, hasResearchReport,
    downloadResearchReport, showCanvas:() => setSurface('canvas'), showDirectory};
})();
