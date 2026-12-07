/* Run with gstack /browse and browser_console_fixture.py --port 8976 --knowledge-legacy-review. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8976') throw Error('Use the disposable knowledge fixture');
  const realFetch = window.fetch, realConfirm = window.confirm, checks = [];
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
    await window.KnowledgeUI.open(uploaded.id);
    assert($('knowledge-detail').textContent.includes('当前向量索引已收录 0 / 1 段'), 'Lexical publication is unclear in detail');
    if (innerWidth > 760) {
      assert(document.querySelector('.desktop-knowledge-stages [aria-current=step]')?.textContent === '发布', 'Published stage missing');
    }
    window.KnowledgeUI.close();
    await recall();
    await wait(() => host.querySelector('.kb-hit'), 'retrieve real indexed text');
    assert(host.textContent.includes(keyword) && host.textContent.includes(filename), 'Chinese keyword result did not cite the document');
    assert(!host.textContent.includes('知识库处理进程未运行'), 'Old queue diagnosis survived a successful recall');
    checks.push('published-chinese-text-is-retrieved-with-its-source');

    const mock = await api('models', 'POST', {name: '知识库回答验收 Mock', provider: 'mock'});
    await refresh();
    $('knowledge-rag-options').open = true;
    const selector = $('knowledge-rag-model');
    await wait(() => [...selector.options].some(item => item.value === mock.id), 'model choices');
    selector.value = mock.id;
    let generated = 0;
    window.fetch = (url, options) => {
      if (String(url) === '/api/knowledge/rag') {
        generated++;
        const request = JSON.parse(options.body);
        assert(request.send_to_model === true && request.model_id === mock.id, 'Missing consent or model selection');
      }
      return realFetch(url, options);
    };
    window.confirm = () => false;
    $('knowledge-rag-answer').click();
    assert(generated === 0, 'Cancelling authorization triggered generation');
    window.confirm = () => true;
    $('knowledge-rag-answer').click();
    const answer = $('knowledge-answer-result');
    await wait(() => answer.textContent.includes('模拟回答'), 'cited RAG answer');
    assert(generated === 1 && host.textContent.includes(filename), 'RAG did not preserve its recall results');
    const citation = [...answer.querySelectorAll('button')].find(button => button.textContent.includes(filename));
    assert(citation, 'Missing citation button');
    citation.click();
    await wait(() => citation.getAttribute('aria-expanded') === 'true' && answer.textContent.includes(keyword), 'original cited passage');
    checks.push('rag-consent-model-selection-and-cited-original');

    document.querySelector('[data-dify-kb-tab="processing"]').click();
    const embedding = () => document.querySelector('[data-config="knowledge/config"]');
    await wait(() => embedding(), 'Embedding settings');
    assert(!$('knowledge-configs').textContent.includes('候选提取'), 'Retired cleaner settings are still available');
    $('knowledge-configure-index').click();
    const provider = embedding().querySelector('select'), endpoint = embedding().querySelector('input[type="url"]');
    provider.value = 'openai_compatible';
    provider.dispatchEvent(new Event('change'));
    endpoint.value = 'https://embeddings.example.invalid/v1/embeddings';
    embedding().querySelector('input[placeholder="服务商提供的 Embedding 模型名"]').value = 'fixture-embedding';
    embedding().querySelector('input[type="password"]').value = 'fake-key';
    [...embedding().querySelectorAll('button')].find(button => button.textContent === '保存配置').click();
    await wait(() => embedding().querySelector('[role="status"]').textContent.includes('配置已保存'), 'saved external settings');
    assert(embedding().open && embedding().querySelector('input[type="url"]').value.endsWith('/v1'), 'URL normalization or disclosure state lost');
    assert(!$('knowledge-active-mode').textContent.includes('混合检索可用'), 'Saving settings activated an unbuilt index');
    [...embedding().querySelectorAll('button')].find(button => button.textContent === '测试连接').click();
    await wait(() => embedding().querySelector('[role="status"]').textContent.includes('EXTERNAL_CONSENT'), 'remote test requires consent');
    checks.push('external-embedding-configuration-and-consent');

    document.querySelector('[data-dify-kb-tab="pipeline"]').click();
    const pipeline = document.querySelector('[data-kb-pane="pipeline"]');
    assert(pipeline.checkVisibility() && pipeline.textContent.includes('RAG 入库流程') && !pipeline.querySelector('button'),
      'Pipeline diagram is missing or still presents a conversion action');
    document.querySelector('[data-dify-kb-tab="documents"]').click();
    const {items} = await api('knowledge/documents?status=rejected');
    const legacy = items.find(item => item.filename === 'historical-review.txt');
    assert(legacy, 'Missing seeded legacy review');
    await window.KnowledgeUI.open(legacy.id);
    const requeue = [...$('knowledge-detail').querySelectorAll('button')].find(button => button.textContent === '按 RAG 重新入队');
    assert(requeue, 'No recovery action for rejected legacy versions');
    window.confirm = () => false;
    requeue.click();
    assert((await api(`knowledge/documents/${legacy.id}`)).status === 'rejected', 'Cancel changed legacy state');
    window.confirm = () => true;
    requeue.click();
    await wait(async () => (await api(`knowledge/documents/${legacy.id}`)).status === 'ready', 'legacy requeue succeeds');
    await window.KnowledgeUI.open(legacy.id);
    assert($('knowledge-detail').textContent.includes('历史候选审阅 · 已拒绝'), 'Requeue lost legacy history');
    checks.push('direct-rag-publish-real-pipeline-and-legacy-requeue-preserve-history');
    await recall();
    await wait(() => host.querySelector('.kb-hit'), 'restore recall view');
    window.knowledgeRecallStatusQA = {state: 'passed', checks};
  })().catch(error => { window.knowledgeRecallStatusQA = {state: 'failed', checks, error: error.stack}; })
    .finally(() => { window.fetch = realFetch; window.confirm = realConfirm; });
})();
