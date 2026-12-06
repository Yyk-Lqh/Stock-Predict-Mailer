/* Run with gstack /browse against the disposable console fixture on port 8976. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8976') throw Error('Use the disposable knowledge fixture');
  const realFetch = window.fetch;
  const wizard = () => document.querySelector('.knowledge-create-main');
  const row = filename => [...wizard().querySelectorAll('.knowledge-import-row')].find(item => item.querySelector('strong')?.textContent === filename);
  async function wait(test, message) {
    for (let i = 0; i < 120; i++) {
      if (test()) return;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error(message);
  }
  (async () => {
    await wait(() => history.state?.analysisMode && memoryKey, 'Console identity unavailable');
    ConsoleNavigation.navigate('knowledge');
    const library = await api('knowledge/libraries', 'POST', {name: '导入状态验收库'});
    const context = {knowledgeScope: 'local', knowledgeLibrary: library.id};
    const live = 'current-import.txt', missing = 'old-import.txt';
    const uploaded = await api('knowledge/documents', 'POST', {filename: live, data: btoa('Synthetic import sample')}, undefined, context);
    const staleId = crypto.randomUUID().replaceAll('-', '');
    AnalysisMode.write(`knowledge.import.local.library.${library.id}.local`, {
      library: library.id, target: library.id, name: library.name, source: 'upload', tool: 'jina',
      jobs: {upload: {source: 'upload', step: 3, size: 1600, selected: {},
        items: [{key: 'current', doc: uploaded.id, name: live, status: 'pending'}],
        history: [{key: 'old', doc: staleId, name: missing, status: 'pending'}]}}
    }, 'shared');
    AnalysisMode.write('knowledge.import.local.open', {existing: true, library: library.id, key: 'local'}, 'shared');
    let missingReads = 0, liveReads = 0;
    window.fetch = async (input, options) => {
      const path = String(input);
      if ((path.endsWith('/documents/' + staleId) || path.endsWith('/documents/' + uploaded.id))
        && options.headers['X-Knowledge-Library'] !== library.id) throw Error('Status read used the wrong library');
      if (path.endsWith('/documents/' + staleId)) missingReads++;
      if (path.endsWith('/documents/' + uploaded.id) && ++liveReads === 1) {
        return new Response(JSON.stringify({error: {code: 'UNAVAILABLE', message: '合成临时中断'}}),
          {status: 503, headers: {'Content-Type': 'application/json'}});
      }
      return realFetch(input, options);
    };
    await window.KnowledgeUI.load();
    await wait(() => row(live)?.textContent.includes('将自动重试') && row(missing)?.textContent.includes('文档不可用'),
      'Temporary and missing document errors must stay on their own receipts');
    if (row(missing).querySelector('button')) throw Error('Unavailable receipt still opens a missing document');
    await wait(() => row(live)?.textContent.includes('可检索'), 'Current import did not recover');
    await new Promise(resolve => setTimeout(resolve, 2100));
    if (missingReads !== 1 || liveReads !== 2 || wizard().textContent.includes('NOT_FOUND')) {
      throw Error('Unavailable history keeps polling or masks a successful import');
    }
    const saved = AnalysisMode.read(`knowledge.import.local.library.${library.id}.local`, 'shared');
    if (saved?.jobs.upload.history[0].status !== 'unavailable') throw Error('Unavailable receipt was not saved for reload');
    wizard().querySelector('.knowledge-import-history').open = true;
    window.knowledgeImportStatusQA = {state: 'passed', missingReads, liveReads};
  })().catch(error => { window.knowledgeImportStatusQA = {state: 'failed', error: error.message}; })
    .finally(() => { window.fetch = realFetch; });
})();
