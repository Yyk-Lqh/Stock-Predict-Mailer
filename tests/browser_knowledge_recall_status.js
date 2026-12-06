/* Run with gstack /browse and browser_console_fixture.py on port 8976. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8976') throw Error('Use the disposable knowledge fixture');
  const realFetch = window.fetch, checks = [];
  const keyword = '宁川校验员', filename = '合成召回验收.txt';
  const host = $('knowledge-results');
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  async function wait(test, label) {
    for (let i = 0; i < 180; i++) {
      const value = await test();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    throw Error(`Timeout: ${label}`);
  }
  async function recall() {
    const tab = [...document.querySelectorAll('[data-dify-kb-tab="search"]')].find(node => node.checkVisibility());
    tab.click();
    await wait(() => $('knowledge-query').checkVisibility() && !$('knowledge-profile').querySelector('[type="submit"]').disabled,
      'recall form and library defaults');
    const query = $('knowledge-query');
    query.value = keyword;
    query.dispatchEvent(new Event('input', {bubbles: true}));
    $('knowledge-query-mode').value = 'lexical';
    $('knowledge-search').requestSubmit();
  }
  (async () => {
    await wait(() => history.state?.analysisMode && memoryKey, 'console identity');
    ConsoleNavigation.navigate('knowledge');
    await wait(() => $('knowledge-open-card').checkVisibility(), 'knowledge catalog');
    $('knowledge-open-card').click();
    await wait(() => $('knowledge-documents-add').checkVisibility(), 'document list');
    let filters;
    window.fetch = (url, options) => {
      if (String(url) === '/api/knowledge/search') filters = JSON.parse(options.body);
      if (String(url) === '/api/knowledge/queue') return Promise.resolve(new Response(JSON.stringify({
        counts: {pending: 1, review: 1, failed: 1, ready: 0}, total: 3, waiting: 1, worker: {online: false}, attention: []
      }), {headers: {'Content-Type': 'application/json'}}));
      return realFetch(url, options);
    };
    await recall();
    await wait(() => host.textContent.includes('知识库处理进程未运行'), 'offline worker hint');
    assert(!Object.hasOwn(filters, 'stock_code'), 'The stock code placeholder was sent as a filter');
    assert(host.textContent.includes('待审核') && host.textContent.includes('处理失败'), 'Missing actionable unavailable-document states');
    [...host.querySelectorAll('button')].find(button => button.textContent === '查看文档状态').click();
    await wait(() => $('knowledge-documents-add').checkVisibility(), 'document status action');
    checks.push('empty-recall-explains-unpublished-documents-and-keeps-stock-placeholder-optional');

    window.fetch = realFetch;
    const content = new TextEncoder().encode(`${keyword}复核了观察记录。`);
    const uploaded = await api('knowledge/documents', 'POST', {filename, data: btoa(String.fromCharCode(...content))});
    await wait(async () => (await api(`knowledge/documents/${uploaded.id}`)).status === 'ready', 'publish synthetic document');
    await recall();
    await wait(() => host.querySelector('.kb-hit'), 'retrieve real indexed text');
    assert(host.textContent.includes(keyword) && host.textContent.includes(filename), 'Chinese keyword result did not cite the document');
    assert(!host.textContent.includes('知识库处理进程未运行'), 'Old queue diagnosis survived a successful recall');
    checks.push('published-chinese-text-is-retrieved-with-its-source');
    window.knowledgeRecallStatusQA = {state: 'passed', checks};
  })().catch(error => { window.knowledgeRecallStatusQA = {state: 'failed', checks, error: error.stack}; })
    .finally(() => { window.fetch = realFetch; });
})();
