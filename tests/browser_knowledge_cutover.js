/* Run with gstack after browser_knowledge_import.js on a disposable fixture. */
window.knowledgeCutoverQA = async () => {
  const element = id => document.getElementById(id);
  async function wait(read, label) {
    for (let attempt = 0; attempt < 180; attempt++) {
      const result = read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('等待超时：' + label);
  }
  const visible = element => element?.checkVisibility() && !element.closest('[inert]');
  const click = (root, label) => wait(() => [...root.querySelectorAll('button')]
    .find(button => visible(button) && button.textContent.trim() === label), label).then(button => button.click());
  const field = (id, value, event = 'input') => {
    const input = element(id);
    input.value = value;
    input.dispatchEvent(new Event(event, {bubbles:true}));
  };

  if (AnalysisMode.active() !== 'standard') {
    document.querySelector('.site-rail [data-desktop-mode="hall"]').click();
    await wait(() => AnalysisMode.active() === 'standard', '切换到普通工作台');
  }
  const accessScope = KnowledgeUI.scope();
  const knowledgeContext = {...AnalysisMode.capture(), knowledgeScope:accessScope};
  const {items} = await api('knowledge/libraries', 'GET', undefined, undefined, knowledgeContext);
  const library = items.find(item => item.name === '独立研究资料');
  if (!library) throw Error('请先导入浏览器合成资料');
  const context = {...knowledgeContext, knowledgeLibrary:library.id};
  const baseline = await api('knowledge/search', 'POST', {query:'WebRiskBeta'}, undefined, context);
  const expected = baseline.results[0];
  if (!expected) throw Error('合成网页未发布');
  const previous = element('conversation-id').value;
  element('new-analysis').click();
  await wait(() => element('conversation-id').value && element('conversation-id').value !== previous &&
    !element('new-analysis').disabled, '新建普通分析');
  element('try-sample').click();
  await wait(() => element('task-data').value.includes('console-mock'), 'Mock 样本');
  element('task-knowledge-query').closest('details').open = true;
  field('task-knowledge-scope', accessScope, 'change');
  await wait(() => [...element('task-knowledge-library').options].some(option => option.value === library.id), '选择自建库');
  field('task-knowledge-library', library.id, 'change');
  field('task-knowledge-query', 'WebRiskBeta');
  field('conversation-message', '查找本轮分析参考的合成网页');
  element('task-form').requestSubmit();
  const task = await wait(() => {
    const current = Workbench.result();
    if (current?.status.state === 'failed') throw Error(current.metadata?.error?.message || '任务执行失败');
    return current?.status.state === 'completed' && current;
  }, '普通分析完成');
  const result = task.artifacts[0].parts[0].data.knowledge;
  if (task.metadata.mode !== 'standard' || result.library_id !== library.id || result.results[0]?.source_version !== expected.document_id ||
      result.results[0]?.citation_id !== expected.citation_id)
    throw Error('分析证据未命中召回测试中的相同库与版本');
  element('desktop-feedback-action').click();
  await click(document, '查看知识证据');
  await click(element('knowledge-report-evidence'), '查看来源定位');
  await wait(() => element('knowledge-report-evidence').textContent.includes('版本 ' + expected.document_id), '历史引用来源');
  return {task: task.id, mode: task.metadata.mode, library: library.id, document: expected.document_id,
    citation: expected.citation_id, reportSourceVisible: true};
};
