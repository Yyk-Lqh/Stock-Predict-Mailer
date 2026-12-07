/* Disposable console fixture; never use on a real workspace. */
(async () => {
  const $ = id => document.getElementById(id), checks = [], realFetch = window.fetch;
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const wait = async (fn, label) => { for (let i=0;i<160;i++) { if(fn())return; await new Promise(resolve=>setTimeout(resolve,100)); } throw Error('Timeout: '+label); };
  const set = (id,value) => { $(id).value=value; $(id).dispatchEvent(new Event('input',{bubbles:true})); };
  const relation='自2026年1月1日起，乙公司是甲公司的供应商。', logical='桌面知识验收-'+Date.now()+'.txt';
  let previousKey;
  try {
    assert(innerWidth>760,'Use desktop viewport');
    $('new-analysis').click(); await wait(()=>!$('new-analysis').disabled && $('conversation-id').value,'conversation'); previousKey=memoryKey;
    document.querySelector('[data-view="knowledge"]').click(); await wait(()=>!$('knowledge-body').hidden,'knowledge access');
    $('knowledge-scope').value='private';
    $('knowledge-scope').dispatchEvent(new Event('change'));
    $('knowledge-open-card').click();
    await wait(()=>$('knowledge-documents-add').checkVisibility(),'open default library');
    await upload(relation);
    const first=await waitDocument('ready');
    $('knowledge-documents-filter').value='ready';
    $('knowledge-documents-filter').dispatchEvent(new Event('change'));
    await wait(()=>$('knowledge-documents-list').querySelector(`[data-document-id="${first.id}"]`),'published filter');
    set('knowledge-documents-search','not-a-matching-name');
    await wait(()=>$('knowledge-documents-list').textContent.includes('没有符合筛选条件'),'full-library name filter');
    set('knowledge-documents-search','');
    await wait(()=>$('knowledge-documents-list').querySelector(`[data-document-id="${first.id}"]`),'clear search');
    await window.KnowledgeUI.open(first.id);
    assert(document.querySelector('.desktop-knowledge-stages [aria-current="step"]').textContent==='发布','Published stage missing');
    assert($('knowledge-detail').textContent.includes('当前向量索引已收录 0 / 1 段'),'Lexical coverage missing');
    checks.push('real upload publishes with status and server-side name filters');

    await upload(relation+'\n第二版合成备注。');
    const second=await waitDocument('ready', first.id);
    assert(second.id!==first.id,'Version not created');
    await window.KnowledgeUI.open(second.id);
    assert($('knowledge-detail').querySelectorAll('[data-version-id]').length>=2,'Version navigation missing');
    document.querySelector(`[data-version-id="${first.id}"]`).click();
    await wait(()=>$('knowledge-detail').querySelector('.desktop-document-workflow')?.dataset.documentId===first.id,'version selection');
    let release;
    window.fetch=(url,...args)=>String(url).endsWith('/documents/'+first.id)?new Promise((resolve,reject)=>realFetch(url,...args).then(response=>{release=()=>resolve(response);},reject)):realFetch(url,...args);
    const old=window.KnowledgeUI.open(first.id); await wait(()=>release,'held version response');
    await window.KnowledgeUI.open(second.id); release(); await old; window.fetch=realFetch;
    assert($('knowledge-detail').querySelector('.desktop-document-workflow').dataset.documentId===second.id,'Late old version overwrote selection');
    checks.push('actual versions are navigable; slower old version cannot overwrite newer selection');

    document.querySelector('[data-dify-kb-tab="search"]').click(); set('knowledge-query','供应商');
    $('knowledge-search').requestSubmit(); await wait(()=>!$('knowledge-search').querySelector('[type="submit"]').disabled,'search');
    assert($('knowledge-results').textContent.includes('供应商'),'Published source not searchable');
    let releaseSearch;
    window.fetch=(url,...args)=>String(url).endsWith('/knowledge/search')?new Promise((resolve,reject)=>realFetch(url,...args).then(response=>{releaseSearch=()=>resolve(response);},reject)):realFetch(url,...args);
    $('knowledge-search').requestSubmit(); await wait(()=>releaseSearch,'held search'); set('knowledge-query','新的检索条件'); releaseSearch();
    await wait(()=>!$('knowledge-search').querySelector('[type="submit"]').disabled,'search completion'); window.fetch=realFetch;
    assert(document.querySelector('.desktop-search-state').textContent.includes('上次结果'),'Changed query response presented as current');
    checks.push('published evidence search works and changed conditions keep stale results labelled');

    set('knowledge-query','供应商');
    window.fetch=(url,...args)=>String(url).endsWith('/knowledge/search')?Promise.resolve(new Response(JSON.stringify({error:{code:'UI_FIXTURE_UNAVAILABLE',message:'synthetic retrieval failure'}}),{status:503,headers:{'Content-Type':'application/json'}})):realFetch(url,...args);
    $('knowledge-search').requestSubmit(); await wait(()=>!$('knowledge-search').querySelector('[type="submit"]').disabled,'search error');
    assert(document.querySelector('.desktop-search-state').textContent.includes('读取失败') && $('knowledge-query').value==='供应商','Search failure lost context');
    window.fetch=realFetch; $('knowledge-search').requestSubmit(); await wait(()=>!$('knowledge-search').querySelector('[type="submit"]').disabled,'search retry');
    assert(document.querySelector('.desktop-search-state').textContent.includes('结果已更新'),'Search retry did not recover');
    checks.push('search loading/error remain explicit, inputs preserved and retry recovers');

    const other=await api('memory/access','POST',{}); await useMemoryKey(other.key);
    assert(!$('knowledge-detail').querySelector('.desktop-document-added') &&
      !$('knowledge-documents-list').textContent.includes(logical),'Identity change retained private detail/list');
    assert(!document.querySelector('.desktop-search-state').textContent,'Identity change retained query metadata');
    await useMemoryKey(previousKey); previousKey=null;
    checks.push('identity switch clears new private metadata and restores independently');
    document.body.dataset.desktopLibraryCheck=JSON.stringify({checks});
  } finally { window.fetch=realFetch; }
  async function waitDocument(status, previousId) {
    let found;
    for(let i=0;i<100;i++) { const data=await api('knowledge/documents?limit=50'); found=data.items.find(item=>item.logical===logical && item.status===status && item.id!==previousId); if(found)return found; await new Promise(resolve=>setTimeout(resolve,100)); }
    throw Error('Document did not reach '+status);
  }
  async function upload(content) {
    $('knowledge-documents-add').click();
    const continueImport=()=>[...document.querySelectorAll('.knowledge-create-main button')]
      .find(button=>button.checkVisibility() && button.textContent==='继续添加资料');
    await wait(()=>$('knowledge-create-file') || continueImport(),'import journey');
    continueImport()?.click();
    document.querySelector('.knowledge-create-main [data-knowledge-source="upload"]')?.click();
    await wait(()=>$('knowledge-create-file'),'new import form');
    const transfer=new DataTransfer();
    transfer.items.add(new File([content],logical,{type:'text/plain'}));
    const input=$('knowledge-create-file');
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
    [...document.querySelectorAll('.knowledge-create-main button')].find(button=>button.textContent==='开始导入').click();
    await wait(()=>[...document.querySelectorAll('.knowledge-import-row .tag')].some(tag=>tag.textContent==='可检索'),'published');
    [...document.querySelectorAll('.knowledge-create-main button')].find(button=>button.textContent==='查看文档列表').click();
    await wait(()=>$('knowledge-documents-add').checkVisibility(),'back to document list');
  }
})().catch(error=>{document.body.dataset.desktopLibraryCheck=JSON.stringify({error:error.message});});
