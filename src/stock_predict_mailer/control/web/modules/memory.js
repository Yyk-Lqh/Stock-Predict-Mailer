window.MemoryManagement = (() => {
  const kinds = {
    user_statement: '用户陈述', preference: '偏好', watchlist: '关注标的',
    constraint: '分析约束', prediction: '历史预测', inference: '历史推断'
  };
  const modes = {standard: '普通模式', professional: '专业模式', legacy: '历史兼容模式'};
  const formats = [['', '无格式偏好'], ['brief', '简版'], ['standard', '标准版']];
  const policy = $('memory-policy'), fields = $('memory-policy-fields'), list = $('memory-entries');
  const filters = $('memory-filters'), search = $('memory-query'), kind = $('memory-kind');
  const dialog = $('memory-dialog'), dialogForm = $('memory-dialog-form'), dialogBody = $('memory-dialog-body');
  const dialogSubmit = $('memory-dialog-submit'), dialogClose = $('memory-dialog-close');
  let state, visible = false, activeDialog;
  for (const [value, name] of Object.entries(kinds)) kind.add(new Option(name, value));
  const current = value => Boolean(value && value === state && AnalysisMode.current(value.scope));
  const request = (value, path, method = 'GET', body, signal) =>
    api(path, method, body, signal || AbortSignal.timeout(12000), value.scope);
  const readPolicy = () => ({
    enabled: $('memory-enabled').checked,
    context_bytes: $('memory-threshold').valueAsNumber,
    recent_turns: $('memory-recent').valueAsNumber
  });
  function showPolicy(config) {
    $('memory-enabled').checked = config.enabled;
    $('memory-threshold').value = config.context_bytes;
    $('memory-recent').value = config.recent_turns;
    $('memory-policy-state').textContent = config.enabled ? '已启用' : '已关闭';
  }
  function showPending(value) {
    const el = $('memory-pending');
    if (value.pending == null) return;
    el.textContent = value.pending === 'error' ? '待写状态读取失败，可刷新重试。' :
      !value.pending ? '没有待保存的记忆。' :
      value.config?.enabled === false ? '有待保存的记忆。重新启用后，继续来源会话即可重试。' :
      '有待保存的记忆。启用长期记忆时，继续来源会话即可重试。';
  }
  async function loadPolicy(value) {
    if (value.policyBusy || value.dirty) return;
    value.policyBusy = true;
    fields.disabled = true;
    $('memory-policy-retry').hidden = true;
    $('memory-policy-state').textContent = '正在读取策略…';
    try {
      const data = await request(value, 'memory/settings');
      if (!current(value)) return;
      value.config = data;
      showPolicy(data);
      showPending(value);
    } catch (error) {
      if (!current(value)) return;
      $('memory-policy-state').textContent = '读取策略失败。' + error.message;
      $('memory-policy-retry').hidden = false;
    } finally {
      if (current(value)) {
        value.policyBusy = false;
        fields.disabled = !value.config || value.scope.mode === 'legacy';
      }
    }
  }
  policy.oninput = () => {
    state.dirty = true;
    $('memory-policy-feedback').textContent = '有未保存的策略修改。';
  };
  policy.onsubmit = async event => {
    event.preventDefault();
    const value = state;
    if (!current(value) || fields.disabled || !policy.reportValidity()) return;
    const draft = readPolicy();
    fields.disabled = true;
    value.policyBusy = true;
    $('memory-policy-feedback').textContent = '正在保存策略…';
    try {
      const saved = await request(value, 'memory/settings', 'PUT', draft);
      if (!current(value)) return;
      value.config = saved;
      value.dirty = false;
      showPolicy(saved);
      showPending(value);
      $('memory-policy-feedback').textContent = '记忆设置已保存。';
    } catch (error) {
      if (current(value)) $('memory-policy-feedback').textContent = '策略保存失败。' + error.message;
    } finally {
      if (current(value)) {
        value.policyBusy = false;
        fields.disabled = false;
      }
    }
  };
  $('memory-policy-retry').onclick = () => { state.policyLoad = loadPolicy(state); };

  async function loadPending(value) {
    const ticket = ++value.pendingTicket;
    $('memory-pending').textContent = '正在读取待写状态…';
    let pending;
    try {
      pending = (await request(value, 'memory/pending?limit=1')).items.length > 0;
    } catch (_) {
      pending = 'error';
    }
    if (!current(value) || value.pendingTicket !== ticket) return;
    value.pending = pending;
    showPending(value);
  }
  function present(item, value) {
    const card = text(list, 'article', '', 'execution-panel memory-entry');
    text(card, 'h4', [kinds[item.kind] || '长期记忆', item.subject].filter(Boolean).join(' · '));
    const meta = [
      ...(item.tags || []),
      item.recorded_at && '更新于 ' + fmt(item.recorded_at),
      item.applies_at && '适用时间 ' + fmt(item.applies_at),
      item.expires_at && (Date.parse(item.expires_at) <= Date.now() ? '已过期 ' : '有效至 ') + fmt(item.expires_at),
      item.data_version && '数据版本 ' + item.data_version,
      item.confirmed === false && '未确认，跳过召回',
      item.report_format && '报告偏好 ' + formats.find(([key]) => key === item.report_format)?.[1]
    ].filter(Boolean);
    if (meta.length) text(card, 'p', meta.join(' · '), 'hint');
    const content = item.content || '';
    if (content.length > 160) {
      text(card, 'p', content.slice(0, 160) + '…', 'memory-content');
      const details = text(card, 'details', '');
      text(details, 'summary', '查看完整内容');
      text(details, 'p', content, 'memory-content');
    } else text(card, 'p', content, 'memory-content');
    const actions = text(card, 'div', '', 'actions');
    if (item.source_conversation && item.source_message != null) {
      entryButton(actions, '查看来源', 'source', item, value);
    } else text(actions, 'span', '无来源记录', 'hint');
    if (value.scope.mode !== 'legacy') {
      entryButton(actions, '更正', 'edit', item, value);
      entryButton(actions, '删除', 'delete', item, value);
    }
  }
  async function loadList(value, {reset = false} = {}) {
    if (!current(value)) return;
    if (reset) value.cursors = [null];
    value.listAbort?.abort();
    const controller = new AbortController();
    value.listAbort = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    const cursor = value.cursors.at(-1);
    const params = new URLSearchParams({limit: '20'});
    if (value.query) params.set('q', value.query);
    if (value.kind) params.set('kind', value.kind);
    if (cursor != null) params.set('before', cursor);
    list.replaceChildren();
    $('memory-pages').hidden = true;
    $('memory-list-status').textContent = '正在读取长期记忆…';
    const latest = () => current(value) && value.listAbort === controller;
    try {
      const page = await request(value, 'memory?' + params, 'GET', undefined, signal);
      if (!latest()) return;
      for (const item of page.items) present(item, value);
      value.next = page.next_before;
      $('memory-next').disabled = value.next == null;
      $('memory-prev').disabled = value.cursors.length === 1;
      $('memory-pages').hidden = value.cursors.length === 1 && value.next == null;
      $('memory-list-status').textContent = page.items.length ?
        `第 ${value.cursors.length} 页 · ${page.items.length} 条` : (value.query || value.kind) ? '没有匹配的记忆。' : '暂无长期记忆。';
    } catch (error) {
      if (latest()) $('memory-list-status').textContent = '读取长期记忆失败。请选择「刷新」重试。' + error.message;
    }
  }
  filters.onsubmit = event => {
    event.preventDefault();
    state.query = search.value.trim();
    state.kind = kind.value;
    $('memory-list-feedback').textContent = '';
    loadList(state, {reset: true});
  };
  kind.onchange = () => filters.requestSubmit();
  $('memory-refresh').onclick = () => {
    loadList(state);
    loadPending(state);
  };
  $('memory-prev').onclick = () => {
    if (state.cursors.length > 1) state.cursors.pop();
    $('memory-list-heading').focus();
    loadList(state);
  };
  $('memory-next').onclick = () => {
    const value = state;
    if (state.next == null) return;
    state.cursors.push(state.next);
    $('memory-list-heading').focus();
    loadList(value);
  };

  function entryButton(actions, label, operation, item, value) {
    const button = text(actions, 'button', label, 'btn tiny');
    button.type = 'button';
    button.onclick = () => openEntry(button, operation, item, value);
  }
  async function openEntry(trigger, operation, item, value) {
    if (!current(value) || dialog.open) return;
    const opened = {value, trigger, operation, item, busy: false};
    activeDialog = opened;
    $('memory-dialog-title').textContent = {edit: '更正长期记忆', delete: '删除长期记忆？', source: '记忆来源'}[operation];
    $('memory-dialog-feedback').textContent = '';
    dialogBody.replaceChildren();
    dialogSubmit.hidden = operation === 'source';
    dialogSubmit.disabled = dialogClose.disabled = false;
    dialogSubmit.textContent = operation === 'delete' ? '确认删除' : '保存更正';
    dialogClose.textContent = operation === 'source' ? '关闭' : '取消';
    if (operation === 'edit') {
      const label = text(dialogBody, 'label', '记忆内容', 'field');
      const content = text(label, 'textarea', '');
      content.value = item.content || '';
      content.required = true;
      content.maxLength = 800;
      content.rows = 5;
      opened.content = content;
      if (item.kind === 'preference') {
        const format = text(text(dialogBody, 'label', '报告格式偏好', 'field mt-10'), 'select', '');
        for (const [key, name] of formats) format.add(new Option(name, key));
        format.value = item.report_format || '';
        opened.format = format;
      }
    } else if (operation === 'delete') {
      text(dialogBody, 'p', (item.content || '').slice(0, 160), 'memory-content');
      text(dialogBody, 'p', '删除后，此条目将退出后续长期召回。来源会话与已生成报告会保留。', 'hint');
    } else text(dialogBody, 'p', '正在读取来源…', 'hint');
    dialog.showModal();
    opened.content?.focus();
    if (operation !== 'source') return;
    try {
      const source = await request(value, `memory/${encodeURIComponent(item.id)}/source`);
      if (!current(value) || activeDialog !== opened || !dialog.open) return;
      dialogBody.replaceChildren();
      text(dialogBody, 'p', `分析会话 ${source.source_conversation} · 消息 #${source.source_message}`, 'hint memory-content');
      text(dialogBody, 'p', source.message || '来源会话中的记忆提交未附消息正文。', 'memory-content');
      text(dialogBody, 'p', '这里显示保存时的原始消息。更正只更新长期条目。', 'hint');
    } catch (error) {
      if (current(value) && activeDialog === opened && dialog.open) {
        dialogBody.replaceChildren();
        text(dialogBody, 'p', error.status === 404 ? '原会话或消息已不可用。' : '读取来源失败，请关闭后重试。' + error.message, 'hint');
      }
    }
  }
  dialogClose.onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => { if (activeDialog?.busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const closed = activeDialog;
    activeDialog = null;
    dialogBody.replaceChildren();
    if (closed && visible && current(closed.value)) {
      (closed.trigger.isConnected ? closed.trigger : $('memory-list-heading')).focus();
    }
  });
  dialogForm.onsubmit = async event => {
    event.preventDefault();
    const opened = activeDialog;
    if (!opened || !current(opened.value) || opened.busy || opened.operation === 'source') return;
    const {item, value, operation} = opened;
    const path = 'memory/' + encodeURIComponent(item.id);
    let body;
    if (operation === 'edit') {
      const content = opened.content.value;
      if (!content.trim()) {
        $('memory-dialog-feedback').textContent = '请输入记忆内容。';
        opened.content.focus();
        return;
      }
      const keys = ['kind', 'tags', 'importance', 'subject', 'applies_at', 'expires_at', 'data_version', 'confirmed'];
      body = Object.fromEntries(keys.map(key => [key, item[key]]));
      body.content = content;
      body.report_format = opened.format?.value || null;
    }
    opened.busy = dialogSubmit.disabled = dialogClose.disabled = true;
    if (opened.content) opened.content.readOnly = true;
    if (opened.format) opened.format.disabled = true;
    $('memory-dialog-feedback').textContent = operation === 'edit' ? '正在保存更正…' : '正在删除…';
    try {
      await request(value, path, operation === 'edit' ? 'PUT' : 'DELETE', body);
      if (!current(value)) return;
      if (activeDialog === opened && dialog.open) dialog.close();
      $('memory-list-feedback').textContent = operation === 'edit' ? '更正已保存。' : '记忆已删除。';
      if (visible) {
        loadList(value, {reset: true});
        loadPending(value);
      }
    } catch (error) {
      if (current(value) && activeDialog === opened && dialog.open) {
        $('memory-dialog-feedback').textContent = (operation === 'edit' ? '更正失败。' : '删除失败。') + error.message;
      }
    } finally {
      if (activeDialog === opened) {
        opened.busy = dialogSubmit.disabled = dialogClose.disabled = false;
        if (opened.content) opened.content.readOnly = false;
        if (opened.format) opened.format.disabled = false;
      }
    }
  };
  function reset(reload = true) {
    state?.listAbort?.abort();
    if (dialog.open) dialog.close();
    dialogBody.replaceChildren();
    activeDialog = null;
    list.replaceChildren();
    policy.reset();
    filters.reset();
    fields.disabled = true;
    $('memory-pages').hidden = true;
    $('memory-details').hidden = true;
    for (const id of ['memory-policy-feedback', 'memory-list-feedback', 'memory-pending', 'memory-list-status']) $(id).textContent = '';
    state = {scope: AnalysisMode.capture(), query: '', kind: '', cursors: [null], pendingTicket: 0};
    if (reload && visible) open();
  }
  function open() {
    if (!current(state)) { reset(false); }
    if (!state.scope.key || !state.scope.owner) return;
    $('memory-details').hidden = false;
    $('memory-scope').textContent = `当前工作区 · ${modes[state.scope.mode]}。条目按身份和模式隔离。策略由当前身份的普通和专业模式共享。` +
      (state.scope.mode === 'legacy' ? ' 历史条目仅可查看。' : '');
    state.policyLoad = loadPolicy(state);
    loadList(state, {reset: true});
    loadPending(state);
  }
  function view(next) {
    if (next === visible) return;
    visible = next;
    if (next) open();
    else if (dialog.open) dialog.close();
  }
  return {view, reset, policyReady: () => state?.policyLoad};
})();

async function refreshMemory() {
  const scope = AnalysisMode.capture();
  $('conversation-fields').hidden = !scope.key;
  if (!scope.key) return;
  const conversations = await api('conversations', 'GET', undefined, undefined, scope);
  if (!AnalysisMode.current(scope)) return;
  const selector = $('conversation-id');
  const selected = selector.value;
  selector.replaceChildren(new Option('独立任务', ''));
  for (const conversation of conversations) {
    selector.append(new Option(conversation.subject || '空会话', conversation.id));
  }
  if (selected && ![...selector.options].some(option => option.value === selected)) selector.add(new Option('分析会话', selected));
  selector.value = selected;
  window.Workbench?.sessions().catch(error => { if (AnalysisMode.current(scope)) notice(error.message, true); });
}
async function useMemoryKey(key, {owner, adoptLegacy = false} = {}) {
  const outgoing = AnalysisMode.capture();
  const changing = key !== memoryKey;
  if (key && !owner) {
    const session = await api('session', 'GET', undefined, undefined, {...outgoing, key, mode:undefined});
    if (session.owner === null) throw new Error('需要有效的记忆访问密钥');
    if (!session.owner) await api('memory/settings', 'GET', undefined, undefined, {...outgoing, key});
    owner = session.owner;
  }
  if (!AnalysisMode.sameOwner(outgoing)) return;
  if (changing) {
    window.Workbench?.saveIdentityState();
    window.DesktopWorkbench?.saveIdentityState?.();
    window.MailRecipients?.close();
  }
  window.DesktopPoll?.stop();
  if (changing) window.MemoryManagement.reset(false);
  memoryKey = key;
  if (!await AnalysisMode.setIdentity(key, {owner, adoptLegacy})) return;
  sessionStorage.setItem('spm_memory_key', memoryKey);
  window.ExpertSettings?.identityChanged();
  window.DesktopWorkbench?.restoreWorkspace({reset:changing});
  if (changing) await window.Workbench?.identityChanged();
  if (AnalysisMode.capture().key !== key) return;
  AccountMenu.refresh();
  if (changing) window.MemoryManagement.reset();
  await refreshMemory().catch(error => { if (AnalysisMode.capture().key === key) notice(error.message, true); });
  window.WorkflowChat?.syncView();
  if (changing && AnalysisMode.capture().key === key) window.ConsoleNavigation?.identityChanged();
}

let browserMemoryReady;
const memoryRestartHint = '当前控制台还在运行旧版本。请用原启动方式重启服务，再重新加载本页。';

function showMemoryStatus(message, reload = false) {
  $('memory-status').hidden = !message;
  $('memory-status-text').textContent = message;
  $('memory-reload').hidden = !reload;
}

$('memory-reload').onclick = () => location.reload();

function ensureBrowserMemory() {
  if (!browserMemoryReady) {
    showMemoryStatus('正在打开记忆空间…');
    browserMemoryReady = (async () => {
      const session = await api('session');
      csrf = session.csrf_token;
      window.DesktopRecords.setActivitySupport(session.task_records_activity === true);
      window.ComposerControls.setPrioritySupport(session.priority_model_calls === true);
      AnalysisMode.configure(session.workspace_id);
      if (!session.browser_memory_access) {
        // Older servers read static files from disk but need restarting to add new API routes.
        if (!memoryKey) throw new Error(memoryRestartHint);
        await useMemoryKey(memoryKey, {owner:session.owner, adoptLegacy:true});
        showMemoryStatus('已打开当前标签页的记忆。重启控制台后，新标签页也能自动恢复。', true);
        return;
      }
      const restore = () => api('memory/browser-access', 'POST');
      // Coordinate the first visit if the same workspace opens in several tabs.
      const access = await (navigator.locks ? navigator.locks.request('spm-browser-memory', restore) : restore());
      const adoptLegacy = access.key === memoryKey || access.restored === true;
      await useMemoryKey(access.key, {owner:access.owner, adoptLegacy});
      showMemoryStatus('');
    })().catch(error => {
      browserMemoryReady = null;
      showMemoryStatus(error.message === memoryRestartHint ? memoryRestartHint : '暂时无法打开记忆空间。请重新加载本页重试。', true);
      throw error;
    });
  }
  return browserMemoryReady;
}
$('conversation-actions').append(action('新建会话', async () => {
  $('new-analysis').click();
}), action('沿用上轮输入', async () => {
  const id = $('conversation-id').value;
  const scope = AnalysisMode.capture();
  if (!id) throw new Error('请先选择已有会话');
  const session = await api('conversations/' + id, 'GET', undefined, undefined, scope);
  if (!AnalysisMode.current(scope) || id !== $('conversation-id').value) return;
  if (!session.messages.length) throw new Error('此会话还没有预测输入');
  $('task-data').value = '{}';
  $('conversation-summary').textContent = '将沿用最近一轮预测和约束，并校验其有效期。';
}));
$('conversation-id').onchange = async event => {
  const id = event.target.value;
  if (!id) {
    $('conversation-summary').textContent = '';
    return;
  }
  try {
    const scope = AnalysisMode.capture();
    const session = await api('conversations/' + id, 'GET', undefined, undefined, scope);
    if (!AnalysisMode.current(scope) || id !== $('conversation-id').value) return;
    $('conversation-summary').textContent = `近期消息 ${session.messages.length} 轮 · 已压缩摘要 ${session.summary.length} 条 · 最近检查点 ${session.completed_step || '暂无'}`;
  } catch (error) {
    notice(error.message, true);
  }
};
