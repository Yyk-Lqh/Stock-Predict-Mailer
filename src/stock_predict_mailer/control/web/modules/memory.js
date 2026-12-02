async function refreshMemory() {
  const scope = AnalysisMode.capture();
  const active = Boolean(memoryKey);
  if (!active) {
    $('memory-details').hidden = true;
    $('conversation-fields').hidden = true;
    return;
  }
  const [conversations, entries, config, pending] = await Promise.all([
    api('conversations', 'GET', undefined, undefined, scope), api('memory', 'GET', undefined, undefined, scope),
    api('memory/settings'), api('memory/pending', 'GET', undefined, undefined, scope)
  ]);
  if (!AnalysisMode.current(scope)) return;
  $('memory-details').hidden = false;
  $('conversation-fields').hidden = false;
  const selector = $('conversation-id');
  const selected = selector.value;
  selector.replaceChildren(new Option('独立任务', ''));
  for (const conversation of conversations) {
    selector.append(new Option(conversation.subject || '空会话', conversation.id));
  }
  if (selected && ![...selector.options].some(option => option.value === selected)) selector.add(new Option('分析会话', selected));
  selector.value = selected;
  $('memory-enabled').checked = config.enabled;
  $('memory-threshold').value = config.context_bytes;
  $('memory-recent').value = config.recent_turns;
  $('memory-pending').textContent = pending.length ? `待保存 ${pending.length} 条。继续对应会话时会重试。` : '待写队列为空';
  const list = $('memory-entries');
  list.replaceChildren();
  if (!entries.length) text(list, 'p', '暂无长期记忆。');
  for (const item of entries) {
    const card = document.createElement('article');
    card.className = 'execution-panel';
    text(card, 'h3', `${item.kind} · ${item.tags.join(' / ')}`);
    text(card, 'p', [item.subject, item.applies_at, item.data_version, item.recorded_at].filter(Boolean).join(' · '));
    const field = document.createElement('textarea');
    field.value = item.content;
    field.maxLength = 800;
    field.setAttribute('aria-label', '记忆内容');
    card.append(field);
    const format = document.createElement('select');
    format.setAttribute('aria-label', '报告格式偏好');
    for (const [value, label] of [['', '普通偏好'], ['brief', '简版'], ['standard', '标准版']]) {
      format.append(new Option(label, value));
    }
    format.value = item.report_format || '';
    if (item.kind === 'preference') card.append(format);
    field.readOnly = scope.mode === 'legacy';
    if (scope.mode !== 'legacy') card.append(action('保存更正', async () => {
      const {id, mode, owner, recorded_at, source_conversation, source_message, ...body} = item;
      await api('memory/' + id, 'PUT', {...body, content:field.value, report_format:format.value || null}, undefined, scope);
      await refreshMemory();
    }), action('删除记忆', async () => {
      if (window.confirm('删除这条长期记忆？')) {
        await api('memory/' + item.id, 'DELETE', undefined, undefined, scope);
        await refreshMemory();
      }
    }));
    list.append(card);
  }
  window.Workbench?.sessions().catch(error => notice(error.message, true));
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
  memoryKey = key;
  if (!await AnalysisMode.setIdentity(key, {owner, adoptLegacy})) return;
  sessionStorage.setItem('spm_memory_key', memoryKey);
  window.DesktopWorkbench?.restoreWorkspace({reset:changing});
  if (changing) await window.Workbench?.identityChanged();
  AccountMenu.refresh();
  await refreshMemory();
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
$('memory-settings-actions').append(action('保存记忆设置', async () => {
  await api('memory/settings', 'PUT', {
    enabled:$('memory-enabled').checked, context_bytes:Number($('memory-threshold').value),
    recent_turns:Number($('memory-recent').value)
  });
  await refreshMemory();
  notice('记忆设置已保存。');
}));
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
