/* Run with gstack /browse against the disposable console fixture on port 8976. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8976') throw Error('Use the disposable knowledge fixture');
  const wizard = () => document.querySelector('.knowledge-create-main');
  const wait = async (condition, label) => {
    for (let i = 0; i < 120; i++) {
      const result = condition();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 65));
    }
    throw Error(label);
  };
  const fill = (control, value) => {
    control.value = value;
    control.dispatchEvent(new Event('input', {bubbles: true}));
  };
  const button = (scope, label) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  const realConfirm = window.confirm;
  (async () => {
    await wait(() => history.state?.analysisMode && memoryKey, 'Console identity unavailable');
    ConsoleNavigation.navigate('knowledge');
    $('knowledge-open-card').click();
    await wait(() => $('knowledge-documents-add').checkVisibility(), 'Library documents unavailable');
    $('knowledge-documents-add').click();
    await wait(() => $('knowledge-create-file').accept.includes('.pptx'), 'Multi-format import unavailable');
    const file = $('knowledge-create-file'), data = new DataTransfer();
    data.items.add(new File(['<h1>恢复操作手册</h1>\n<p>RollbackSafety 可从离线快照恢复服务。</p>'], '操作手册.html'));
    data.items.add(new File(['name\tmeaning\nRollbackSafety\t离线恢复\n'], '故障字典.tsv'));
    file.files = data.files;
    file.dispatchEvent(new Event('change', {bubbles: true}));
    const tag = await wait(() => [...wizard().querySelectorAll('label')].find(label =>
      label.textContent.includes('主题标签'))?.querySelector('input'), 'Topic input unavailable');
    fill(tag, '培训材料');
    button(wizard(), '开始导入').click();
    await wait(() => wizard().querySelectorAll('.tag').length === 2
      && [...wizard().querySelectorAll('.tag')].every(node => node.textContent === '可检索'), 'HTML and TSV were not both indexed');
    button(wizard(), '查看文档列表').click();
    await wait(() => $('knowledge-documents-add').checkVisibility(), 'Could not leave result view');
    document.querySelector('[data-dify-kb-tab="search"]').click();
    await wait(() => $('knowledge-query').checkVisibility(), 'Recall test unavailable');
    $('knowledge-search-filters').open = true;
    if ($('knowledge-preset').value !== 'general' || $('knowledge-stock').checkVisibility()) throw Error('General retrieval is not the default');
    fill($('knowledge-preset'), 'stock');
    if (!$('knowledge-stock').checkVisibility()) throw Error('Stock research filters unavailable');
    fill($('knowledge-stock'), '600000.SH');
    fill($('knowledge-preset'), 'general');
    fill($('knowledge-format'), 'html');
    fill($('knowledge-topic'), '培训材料');
    fill($('knowledge-query'), 'RollbackSafety');
    $('knowledge-search').requestSubmit();
    const host = $('knowledge-results');
    const result = await wait(() => [...host.querySelectorAll('.kb-hit')].find(node => node.textContent.includes('RollbackSafety')),
      'General source was not recalled');
    if (![...host.querySelectorAll('.kb-hit')].every(node => node.textContent.includes('操作手册.html'))
      || !result.textContent.includes('第 2 行') || !result.textContent.includes('关键词第 1'))
      throw Error('Scope, HTML source position, or keyword ranking is incorrect');
    fill($('knowledge-query'), '海上救援快艇需要多少人员？');
    $('knowledge-search').requestSubmit();
    await wait(() => host.textContent.includes('没有匹配的片段'), 'An unrelated query returned an excerpt');
    fill($('knowledge-query'), 'RollbackSafety');
    $('knowledge-search').requestSubmit();
    await wait(() => host.querySelector('.kb-hit')?.textContent.includes('RollbackSafety'), 'Exact term did not recover');

    const mock = await api('models', 'POST', {name: '通用知识问答 Mock', provider: 'mock'});
    await refresh();
    $('knowledge-rag-options').open = true;
    const model = $('knowledge-rag-model');
    await wait(() => [...model.options].some(option => option.value === mock.id), 'Answer model unavailable');
    model.value = mock.id;
    window.confirm = () => true;
    $('knowledge-rag-answer').click();
    const answer = $('knowledge-answer-result');
    const cite = await wait(() => [...answer.querySelectorAll('button')].find(node => node.textContent.includes('操作手册.html')),
      'Generated answer missing citation');
    cite.click();
    await wait(() => cite.getAttribute('aria-expanded') === 'true' && answer.textContent.includes('离线快照'),
      'Answer citation did not reveal original text');
    window.knowledgeGeneralQA = {state: 'passed', checks: [
      'tagged HTML and TSV import', 'general and stock scene selection', 'type and topic scope',
      'unrelated query returns no excerpts', 'keyword ranking, HTML location and cited mock answer'
    ]};
  })().catch(error => { window.knowledgeGeneralQA = {state: 'failed', error: error.message}; })
    .finally(() => { window.confirm = realConfirm; });
})();
