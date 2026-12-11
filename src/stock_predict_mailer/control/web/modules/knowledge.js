/* Private documents, evidence and review. Source text is always rendered as text. */
window.KnowledgeUI = (() => {
  let timer = null, epoch = 0, documents = [], catalog = {total: 0, review: 0}, queueTimer = null, waiting = null;
  const PAGE = 50;
  const scopeKey = 'spm_knowledge_scope';
  let scope = memoryKey && sessionStorage.getItem(scopeKey) !== 'local' ? 'private' : 'local';
  let libraryId = 'default', libraryCards = [], libraryRequest = 0;
  const baseIdentity = () => scope === 'local' ? 'local' : (memoryKey ? 'private:' + memoryKey : '');
  const identity = () => baseIdentity() && baseIdentity() + ':' + libraryId;
  const capture = () => ({key:memoryKey, knowledgeScope:scope, knowledgeLibrary:libraryId, workspace:AnalysisMode.workspaceId()});
  const kbApi = (path, method, body, signal, context=capture()) => api(path,method,body,signal,context);
  const documentName = item => item.metadata?.origin?.title || item.logical || item.filename;
  sessionStorage.setItem(scopeKey, scope);
  let detailRequest = 0, searchRequest = 0;
  let linkedDocument = false;
  const LIBRARY_DEFAULTS = {name: '通用资料库', description: '', icon: 'library', top_k: 8, retrieval: 'auto'};
  const LIBRARY_ICONS = {library: '▣', reports: '▤', notes: '✎', research: '◎'};
  const FILTER_FIELDS = {as_of: 'knowledge-asof', start_date: 'knowledge-start', stock_code: 'knowledge-stock',
    entity: 'knowledge-entity', document_format: 'knowledge-format', topic: 'knowledge-topic'};
  let profile = null, profileRequest = null, activeModel = '', historyPage = 1, historyRequest = 0;
  const STATE = {pending: '已排队', processing: '处理中', ready: '已发布', review: '待审阅', failed: '处理失败', rejected: '已拒绝', deleting: '等待删除'};
  const STEP = {received: '已接收', parsed: '已解析', chunked: '已切分', indexing: '建立索引', indexed: '已发布', published: '已发布',
    extracting: '历史提取', extracted: '历史提取完成', reviewed: '历史审阅完成', attachment: '视觉附件'};
  const TAG_LABEL = {companies: '主体', industries: '行业', topics: '主题', stock_codes: '代码'};
  const safe = fn => async event => { try { await fn(event); } catch (error) { notice(error.message, true); } };
  const section = document.createElement('section');
  section.className = 'view knowledge-shell'; section.dataset.viewPane = 'knowledge'; section.hidden = true;
  section.innerHTML = `
    <label class="field"><span>访问范围</span><select id="knowledge-scope"><option value="local">本机工作区</option><option value="private">当前私有空间</option></select></label>
    <div id="knowledge-access" class="note" hidden><p>暂时无法打开私有空间。请打开记忆页面恢复身份，或切换到本机工作区。</p><button type="button" data-goto="memory" class="btn">打开记忆</button></div>
    <div id="knowledge-body" hidden>
      <section data-kb-pane="search" hidden aria-labelledby="knowledge-recall-title">
        <div class="kb-recall-grid">
          <div class="kb-query-column">
            <header class="kb-pane-head"><h1 id="knowledge-recall-title">召回测试</h1><p>输入查询，核对知识库返回的原文和来源。</p></header>
            <form id="knowledge-search" class="kb-query">
              <div class="kb-query-header"><label for="knowledge-query">查询文本</label><button type="button" class="btn tiny" id="knowledge-retrieval-label" title="打开知识库的检索设置">关键词检索</button></div>
              <textarea id="knowledge-query" rows="6" required maxlength="4000" placeholder="例如：手册中有哪些恢复步骤？"></textarea>
              <div class="kb-query-footer"><span id="knowledge-query-count" class="hint">0 / 4000</span><button type="button" id="knowledge-answer" class="btn tiny">汇总证据</button><button type="submit" class="btn primary">运行测试</button></div>
              <details id="knowledge-search-filters" class="kb-filters"><summary>检索条件 <span id="knowledge-limit-label" class="hint">Top K 8</span></summary>
                <div class="kb-filter-grid">
                  <label class="field"><span>检索场景</span><select id="knowledge-preset"><option value="general">通用资料</option><option value="stock">股票研究</option></select></label>
                  <label class="field"><span>文件格式</span><select id="knowledge-format"><option value="">全部格式</option>${['PDF','DOCX','PPTX','HTML','MD','TXT','XLSX','CSV','TSV','JSON']
                    .map(format=>`<option value="${format.toLowerCase()}">${format}</option>`).join('')}</select></label>
                  <label class="field"><span>主题标签</span><input id="knowledge-topic" maxlength="100" placeholder="输入导入时填写的标签"></label>
                  <label class="field"><span>截止日期</span><input id="knowledge-asof" type="date"></label>
                  <label class="field"><span>文档日期不早于</span><input id="knowledge-start" type="date"></label>
                  <label class="field" hidden><span>股票代码</span><input id="knowledge-stock" maxlength="100" placeholder="可选，例如 600000.SH" disabled></label>
                  <label class="field"><span id="knowledge-entity-label">名称或术语</span><input id="knowledge-entity" maxlength="200"></label>
                  <label class="field"><span>Top K</span><input id="knowledge-limit" type="number" min="1" max="20" value="8" required></label>
                  <label class="field"><span>本次检索方式</span><select id="knowledge-query-mode" disabled><option value="">使用默认</option><option value="auto">自动选择</option><option value="lexical">关键词</option></select></label>
                </div>
              </details>
              <details id="knowledge-rag-options" class="kb-filters">
                <summary>基于资料回答</summary>
                <div class="kb-filter-grid">
                  <label class="field"><span>回答模型</span><select id="knowledge-rag-model"></select></label>
                  <button type="button" class="btn" id="knowledge-rag-answer">生成带引用的回答</button>
                </div>
                <p class="hint" id="knowledge-rag-hint">模型会收到本轮问题及命中的部分资料。</p>
              </details>
              <p id="knowledge-search-status" role="status" class="hint kb-search-status" hidden></p>
            </form>
          </div>
          <section class="kb-history" aria-labelledby="knowledge-history-title">
            <h2 id="knowledge-history-title">查询记录</h2>
            <p id="knowledge-history-status" class="hint" role="status">正在读取记录…</p>
            <table id="knowledge-history-table" hidden><thead><tr><th scope="col">查询内容</th><th scope="col">命中</th><th scope="col">测试时间</th></tr></thead><tbody id="knowledge-history"></tbody></table>
            <div id="knowledge-history-pages" class="kb-history-pages" hidden>
              <button type="button" class="btn tiny" id="knowledge-history-prev">上一页</button>
              <span id="knowledge-history-page" class="hint"></span>
              <button type="button" class="btn tiny" id="knowledge-history-next">下一页</button>
            </div>
          </section>
          <section class="kb-results" aria-labelledby="knowledge-results-title">
            <header><h2 id="knowledge-results-title">召回结果</h2><p id="knowledge-results-summary" class="hint" role="status">运行测试后查看命中片段。</p></header>
            <div id="knowledge-answer-result"></div>
            <div id="knowledge-results"></div>
          </section>
        </div>
      </section>
      <div data-kb-pane="pipeline" hidden><div class="knowledge-pipeline-card"><div><h2>RAG 入库流程</h2><p class="lede">入库进程会解析资料并保留原文定位。分段完成向量化后，关键词索引与向量索引随版本一同发布。</p><p class="hint">发布后可在「召回测试」中查看命中文本，或选择回答模型，生成带来源引用的回答。</p></div><div class="knowledge-pipeline-preview"><div class="pipeline-node">上传排队</div><span aria-hidden="true">→</span><div class="pipeline-node">解析与分段</div><span aria-hidden="true">→</span><div class="pipeline-node">向量化与索引</div><span aria-hidden="true">→</span><div class="pipeline-node">发布与召回</div></div></div></div>
      <section data-kb-pane="processing" hidden aria-labelledby="knowledge-settings-title">
        <header class="kb-pane-head"><h1 id="knowledge-settings-title">知识库设置</h1><p>管理资料库信息、索引和召回测试默认值。</p></header>
        <div class="kb-settings">
          <form id="knowledge-profile">
            <section class="kb-settings-row" aria-labelledby="knowledge-properties-title">
              <h2 id="knowledge-properties-title">基本信息</h2>
              <div class="kb-settings-fields">
                <div class="kb-name-row">
                  <label class="field"><span>名称</span><input id="knowledge-name" maxlength="80" required></label>
                  <label class="field"><span>图标</span><select id="knowledge-icon"><option value="library">▣ 资料库</option><option value="reports">▤ 报告</option><option value="notes">✎ 笔记</option><option value="research">◎ 研究</option></select></label>
                </div>
                <label class="field"><span>描述</span><textarea id="knowledge-description" rows="3" maxlength="500" placeholder="例如：季度报告和行业研究资料"></textarea></label>
                <div class="kb-setting-meta"><strong>可见权限</strong><span id="knowledge-visibility"></span></div>
              </div>
            </section>
            <section class="kb-settings-row" aria-labelledby="knowledge-segment-title">
              <h2 id="knowledge-segment-title">分段模式</h2>
              <div class="kb-setting-card"><strong>通用分段</strong><p>按文档结构切分，召回时返回命中的原文片段。</p></div>
            </section>
            <section class="kb-settings-row" aria-labelledby="knowledge-index-title">
              <h2 id="knowledge-index-title">索引模式</h2>
                <div class="kb-setting-card"><strong id="knowledge-active-mode">正在读取索引</strong><p id="knowledge-active-model" class="hint"></p><button type="button" id="knowledge-configure-index" class="btn tiny">配置向量索引</button></div>
            </section>
            <section class="kb-settings-row" aria-labelledby="knowledge-retrieval-title">
              <h2 id="knowledge-retrieval-title">检索设置</h2>
              <div class="kb-setting-card kb-settings-fields">
                <label class="field"><span>召回测试默认检索方式</span><select id="knowledge-retrieval"><option value="auto">自动选择</option><option value="lexical">关键词</option></select></label>
                <p class="hint">自动选择会在向量索引可用时使用混合检索。</p>
                <label for="knowledge-top-k">默认返回上限（Top K）</label>
                <div class="kb-top-k">
                  <input id="knowledge-top-k" type="number" min="1" max="20" required value="8">
                  <input id="knowledge-top-range" type="range" min="1" max="20" value="8" aria-label="默认返回上限滑块">
                </div>
              </div>
            </section>
            <div class="kb-settings-row kb-settings-save"><span id="knowledge-profile-status" class="hint" role="status"></span><button type="submit" class="btn primary" disabled>保存设置</button></div>
          </form>
          <details id="knowledge-advanced" class="kb-advanced">
            <summary>模型配置与索引版本</summary>
            <div id="knowledge-configs"></div>
            <div class="section-head"><h2>索引版本</h2><button id="knowledge-rebuild" type="button" class="btn tiny">重建索引</button></div>
            <div id="knowledge-indexes"></div>
          </details>
        </div>
      </section>
    </div>`;
  const knowledgeContent = document.createElement('div');
  knowledgeContent.className = 'knowledge-dify-main knowledge-tools-main';
  while (section.firstChild) knowledgeContent.append(section.firstChild);
  let surface = 'catalog', documentsSearchTimer = null;
  const knowledgeLanding = document.createElement('div');
  knowledgeLanding.className = 'knowledge-dify-main knowledge-landing-main';
  knowledgeLanding.innerHTML = `
    <div class="knowledge-catalog-toolbar">
      <div class="knowledge-header-actions">
        <button type="button" class="btn primary" id="knowledge-create-landing">＋ 创建知识库</button>
      </div>
    </div>
    <div class="knowledge-catalog-grid">
      <button type="button" class="knowledge-base-card" id="knowledge-open-card">
        <span class="knowledge-base-icon" aria-hidden="true">▣</span>
        <span class="knowledge-base-copy">
          <strong>通用资料库</strong>
          <small class="hint" id="knowledge-card-description" hidden></small>
          <small class="hint" id="knowledge-card-count">正在读取</small>
        </span>
      </button>
      <div id="knowledge-library-cards"></div>
    </div>`;
  const knowledgeCreate = document.createElement('div');
  knowledgeCreate.className = 'knowledge-dify-main knowledge-create-main'; knowledgeCreate.hidden = true;
  const knowledgeDocuments = document.createElement('div');
  knowledgeDocuments.className = 'knowledge-dify-main knowledge-documents-main'; knowledgeDocuments.hidden = true;
  knowledgeDocuments.innerHTML = `
    <div class="knowledge-documents-head">
      <h1>文档</h1>
      <button type="button" class="btn primary" id="knowledge-documents-add">＋ 添加资料</button>
    </div>
    <div class="knowledge-documents-toolbar">
      <select id="knowledge-documents-filter" aria-label="按状态筛选"><option value="">全部状态</option></select>
      <input type="search" id="knowledge-documents-search" aria-label="搜索知识库文档" maxlength="200" placeholder="搜索文档">
      <button type="button" class="btn tiny" id="knowledge-documents-sort">上传时间 ↓</button>
      <button type="button" class="btn tiny" id="knowledge-documents-refresh">刷新</button>
    </div>
    <div id="knowledge-documents-list" class="knowledge-documents-list"></div>
    <p id="knowledge-documents-status" class="hint" role="status"></p>
    <details id="knowledge-company-preview" class="kb-advanced">
      <summary>旧资料公司标签预检</summary>
      <div data-company-preview-host></div>
    </details>
    <details><summary>入库进度</summary><div id="knowledge-queue" class="queue-bar"></div></details>
    <section id="knowledge-detail" class="knowledge-detail" hidden></section>`;
  for (const [value, label] of Object.entries(STATE)) {
    knowledgeDocuments.querySelector('select').append(new Option(label, value));
  }
  knowledgeLanding.querySelector('.knowledge-catalog-toolbar').prepend(knowledgeContent.querySelector('#knowledge-scope').closest('label'));
  knowledgeLanding.querySelector('.knowledge-catalog-grid').before(knowledgeContent.querySelector('#knowledge-access'));
  const knowledgeSidebar = document.createElement('aside');
  knowledgeSidebar.className = 'knowledge-dify-sidebar';
  knowledgeSidebar.innerHTML = `
    <button type="button" class="btn tiny" data-knowledge-back>← 返回知识库</button>
    <div class="knowledge-sidebar-card">
      <div class="knowledge-sidebar-icon" aria-hidden="true">▣</div><strong>通用资料库</strong>
    </div>
    <nav class="knowledge-sidebar-actions" aria-label="知识库导航">
      <button type="button" class="active" data-dify-kb-tab="documents">▤ 文档</button>
      <button type="button" data-dify-kb-tab="pipeline">⌘ 流水线</button>
      <button type="button" data-dify-kb-tab="search">◎ 召回测试</button>
      <button type="button" data-dify-kb-tab="processing">☷ 设置</button>
    </nav>
    <div class="knowledge-sidebar-foot"><span id="knowledge-sidebar-count"></span><small>文档版本</small></div>`;
  const knowledgeLayout = document.createElement('div');
  knowledgeLayout.className = 'knowledge-dify-layout';
  knowledgeLayout.append(knowledgeSidebar, knowledgeLanding, knowledgeCreate, knowledgeDocuments, knowledgeContent);
  section.append(knowledgeLayout);
  document.querySelector('main').append(section);
  function renderLanding() {
    const library = profile || LIBRARY_DEFAULTS;
    const primary = {...(libraryCards.find(item => item.id === 'default') || LIBRARY_DEFAULTS),
      ...(libraryId === 'default' ? profile : {})};
    section.querySelector('.knowledge-base-copy strong').textContent = primary.name;
    section.querySelector('.knowledge-base-icon').textContent = LIBRARY_ICONS[primary.icon];
    section.querySelector('.knowledge-sidebar-card strong').textContent = library.name;
    section.querySelector('.knowledge-sidebar-icon').textContent = LIBRARY_ICONS[library.icon];
    $('knowledge-card-description').textContent = primary.description;
    $('knowledge-card-description').hidden = !primary.description;
    $('knowledge-card-count').textContent = `${primary.total || 0} 个资料版本 · ${primary.review || 0} 待审阅`;
    const cards = $('knowledge-library-cards'); cards.replaceChildren();
    for (const item of libraryCards.filter(item => item.id !== 'default')) {
      const button = action(item.name, () => chooseLibrary(item.id));
      button.className = 'knowledge-base-card';
      button.dataset.libraryId = item.id;
      button.replaceChildren();
      text(button,'span',LIBRARY_ICONS[item.icon],'knowledge-base-icon').setAttribute('aria-hidden','true');
      const copy = text(button,'span','','knowledge-base-copy');
      const card = item.id === libraryId ? {...item, ...profile} : item;
      text(copy,'strong',card.name);
      if(card.description)text(copy,'small',card.description,'hint');
      text(copy,'small',`${card.total || 0} 个资料版本 · ${card.review || 0} 待审阅`,'hint');
      cards.append(button);
    }
    $('knowledge-sidebar-count').textContent = libraryCards.find(item => item.id === libraryId)?.total ?? catalog.total;
  }
  function showSurface(name) {
    if (surface === 'documents' && name !== 'documents') closeDetail();
    if (surface === 'create' && name !== 'create') window.KnowledgeImport?.leave();
    surface = name;
    section.classList.toggle('knowledge-catalog-mode', name === 'catalog');
    section.classList.toggle('knowledge-create-mode', name === 'create');
    knowledgeLanding.hidden = name !== 'catalog';
    knowledgeCreate.hidden = name !== 'create';
    knowledgeDocuments.hidden = name !== 'documents';
    knowledgeContent.hidden = name !== 'tools';
    if (name === 'documents') renderDifyDocuments();
  }
  async function openDocuments(id = '') {
    if (surface !== 'documents') {
      $('knowledge-documents-search').value = '';
      $('knowledge-documents-filter').value = '';
      selectTab('documents');
    }
    if (id) await detail(id);
  }
  const goCatalog = (leaveLink = true) => {
    if (leaveLink) leaveDocumentLink();
    showSurface('catalog');
    const key=baseIdentity();
    loadLibraries().catch(error=>{if(key===baseIdentity())notice(error.message,true);});
  };
  const goCreate = (existing=false, resume=false) => {
    if (!baseIdentity()) return notice('请先选择可访问的资料库。', true);
    leaveDocumentLink();
    showSurface('create');
    window.KnowledgeImport.open(knowledgeCreate, {
      context:capture(), existing, resume,
      name:profile?.name || libraryCards.find(item=>item.id===libraryId)?.name || LIBRARY_DEFAULTS.name,
      back:goCatalog, upload:uploadDocumentFile,
      viewDocument:(id, did) => chooseLibrary(id, did),
      recall:async id => {await chooseLibrary(id);await openTab('search');},
      refresh:async id => { await loadLibraries();if (id===libraryId)await load(); },
    });
  };
  $('knowledge-create-landing').onclick = () => goCreate();
  $('knowledge-open-card').onclick = safe(() => chooseLibrary('default'));
  async function chooseLibrary(id, did='', viewing=()=>true) {
    if (id !== libraryId) {
      libraryId=id;
      identityReset(false);
    }
    const key=identity();
    await openDocuments();
    await load();
    if(did&&key===identity()&&surface==='documents'&&viewing())await detail(did, viewing);
  }
  async function openLinkedDocument(target, viewing) {
    linkedDocument = true;
    closeDetail();
    const position = AnalysisMode.capture();
    const current = () => AnalysisMode.current(position) && viewing();
    try {
      await kbApi('knowledge/documents/' + target.id, 'GET', undefined, undefined,
        {...position, knowledgeScope:target.scope, knowledgeLibrary:target.library});
      if (!current()) return;
      setScope(target.scope);
      await chooseLibrary(target.library, target.id, current);
    } catch (error) {
      if (current()) notice([403, 404].includes(error.status) ?
        '当前身份无法查看此文档，版本可能已删除。' : '文档版本读取失败 · ' + error.message, true);
    }
  }
  function closeLinkedDocument() {
    if (!linkedDocument) return;
    linkedDocument = false;
    closeDetail();
  }
  function leaveDocumentLink() {
    if (!linkedDocument) return;
    closeLinkedDocument();
    window.ConsoleNavigation.documentChanged('', true);
  }
  async function loadLibraries() {
    const key=baseIdentity();
    if (!key) return;
    const request=++libraryRequest;
    const data=await kbApi('knowledge/libraries');
    if(key===baseIdentity()&&request===libraryRequest){libraryCards=data.items;renderLanding();}
  }
  section.querySelectorAll('[data-knowledge-back]').forEach(button => { button.onclick = goCatalog; });
  $('knowledge-documents-add').onclick = () => goCreate(true);
  function updateDocumentFilters() {
    clearTimeout(documentsSearchTimer); clearTimeout(timer); ++epoch;
    leaveDocumentLink();
    closeDetail();
    $('knowledge-documents-list').replaceChildren();
    $('knowledge-documents-status').textContent = '正在查询文档…';
    documentsSearchTimer = setTimeout(() => load(), 180);
  }
  $('knowledge-documents-search').oninput = updateDocumentFilters;
  $('knowledge-documents-filter').onchange = updateDocumentFilters;
  $('knowledge-documents-refresh').onclick = safe(() => load());
  let newestFirst = true;
  $('knowledge-documents-sort').onclick = () => {
    newestFirst = !newestFirst;
    $('knowledge-documents-sort').textContent = `上传时间 ${newestFirst ? '↓' : '↑'}`;
    updateDocumentFilters();
  };
  showSurface('catalog');
  const selectionEditor = document.createElement('details'); selectionEditor.className = 'input-editor';
  selectionEditor.innerHTML = `<summary>知识资料 · 为本轮检索证据</summary><div class="card stack"><label class="field"><span>检索问题</span><input id="task-knowledge-query" maxlength="4000" placeholder="留空时不使用知识库"></label><label class="check"><input type="checkbox" id="task-knowledge-consent"> 允许将本轮检索资料发送给已配置的分析模型</label><p class="hint">从当前选择的资料库检索已发布资料，截止时间采用预测生成日期。只有明确勾选后，证据才会进入模型输入。</p><button type="button" class="btn tiny" data-goto="knowledge">管理资料与版本</button></div>`;
  $('facts-editor').after(selectionEditor);
  const taskScopeField = document.createElement('select');
  taskScopeField.id = 'task-knowledge-scope';
  taskScopeField.setAttribute('aria-label', '本轮资料库');
  taskScopeField.append(new Option('本机工作区', 'local'), new Option('当前私有空间', 'private'));
  taskScopeField.value = scope;
  const taskScopeLabel = document.createElement('label'); taskScopeLabel.className = 'field';
  text(taskScopeLabel, 'span', '访问范围'); taskScopeLabel.append(taskScopeField);
  $('task-knowledge-query').closest('label').before(taskScopeLabel);
  const taskLibraryLabel = document.createElement('label'); taskLibraryLabel.className = 'field';
  text(taskLibraryLabel, 'span', '本轮知识库');
  const taskLibraryField = document.createElement('select');
  taskLibraryField.id = 'task-knowledge-library';
  taskLibraryField.append(new Option(LIBRARY_DEFAULTS.name, 'default'));
  taskLibraryLabel.append(taskLibraryField); taskScopeLabel.after(taskLibraryLabel);
  const taskLibraryStatus = text(taskLibraryLabel, 'small', '', 'hint');
  taskLibraryStatus.role = 'status';
  taskLibraryStatus.id = 'task-knowledge-library-status';
  taskLibraryField.setAttribute('aria-describedby', taskLibraryStatus.id);
  let taskLibraryRequest = 0;
  async function loadTaskLibraries() {
    const request = ++taskLibraryRequest;
    const context = {...AnalysisMode.capture(), knowledgeScope:taskScopeField.value};
    const current = () => request === taskLibraryRequest && AnalysisMode.current(context) && context.knowledgeScope === taskScopeField.value;
    taskLibraryStatus.textContent = '正在读取可访问的知识库…';
    try {
      const data = await kbApi('knowledge/libraries', 'GET', undefined, undefined, context);
      if (!current()) return;
      const selected = taskLibraryField.value;
      taskLibraryField.replaceChildren(...data.items.map(item => new Option(item.name, item.id)));
      const available = data.items.some(item => item.id === selected);
      if (!available) {
        const missing = new Option('已选知识库不可访问', selected);
        missing.disabled = true;
        taskLibraryField.append(missing);
      }
      taskLibraryField.value = selected;
      taskLibraryStatus.textContent = available ? '' : '请检查资料范围，或选择一个有权访问的知识库。';
    } catch (error) {
      if (current()) taskLibraryStatus.textContent = '无法读取知识库列表。' + error.message;
    }
  }
  taskLibraryField.onchange = () => { taskLibraryStatus.textContent = ''; };
  taskScopeField.onchange = safe(async () => {
    taskLibraryField.replaceChildren(new Option(LIBRARY_DEFAULTS.name, 'default'));
    await loadTaskLibraries();
  });
  selectionEditor.addEventListener('toggle', safe(async () => {
    if (selectionEditor.open) await loadTaskLibraries();
  }));
  function setScope(value) {
    $('knowledge-scope').value = value;
    if (scope !== value) {
      scope = value;
      sessionStorage.setItem(scopeKey, scope);
      identityReset();
    }
  }
  $('knowledge-scope').value = scope;
  $('knowledge-scope').onchange = safe(async event => {
    leaveDocumentLink();
    setScope(event.currentTarget.value);
    await load();
  });
  function selectTab(name) {
    if (name !== 'documents') leaveDocumentLink();
    section.querySelectorAll('[data-kb-pane]').forEach(el => {
      el.hidden = el.dataset.kbPane !== name;
    });
    for (const button of section.querySelectorAll('[data-dify-kb-tab]')) {
      const active = button.dataset.difyKbTab === name;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    showSurface(name === 'documents' ? 'documents' : 'tools');
  }
  async function openTab(name) {
    if (name === 'documents') { await openDocuments(); return load(); }
    selectTab(name);
    if (!identity()) return;
    if (name === 'processing') await Promise.all([loadProfile(), configs()]);
    if (name === 'search') await Promise.all([loadProfile(), loadHistory(historyPage), loadActiveIndex()]);
  }
  section.querySelectorAll('[data-dify-kb-tab]').forEach(el => {
    el.onclick = safe(() => openTab(el.dataset.difyKbTab));
  });
  function closeDetail() {
    ++detailRequest;
    $('knowledge-detail').hidden = true;
  }
  function reset() {
    $('task-knowledge-query').value = '';
    $('task-knowledge-consent').checked = false;
    taskScopeField.value = 'local';
    ++taskLibraryRequest;
    taskLibraryField.replaceChildren(new Option(LIBRARY_DEFAULTS.name, 'default'));
    taskLibraryStatus.textContent = '';
  }
  function identityReset(resetLibrary=true) {
    if (resetLibrary) {
      libraryId = 'default'; libraryCards = [];
      $('knowledge-documents-search').value = '';
      $('knowledge-documents-filter').value = '';
      if (surface === 'create') goCatalog(false);
    }
    ++detailRequest; ++searchRequest; ++historyRequest; window.DesktopLibrary?.resetKnowledge();
    $('knowledge-company-preview').open = false;
    resetCompanyPreview?.();
    ++epoch; clearTimeout(timer); clearTimeout(queueTimer); clearTimeout(documentsSearchTimer); waiting = null;
    documents = []; catalog = {total: 0, review: 0};
    profile = profileRequest = null; activeModel = ''; historyPage = 1;
    for (const id of ['knowledge-configs', 'knowledge-indexes', 'knowledge-detail', 'knowledge-queue']) $(id).replaceChildren();
    clearRecall();
    $('knowledge-profile').reset();
    $('knowledge-profile').querySelector('[type="submit"]').disabled = true;
    $('knowledge-profile-status').textContent = '';
    applyProfile();
    closeDetail(); renderLanding(); renderDifyDocuments();
  }
  function selection() {
    const library = taskLibraryField.value;
    return {knowledge_query: $('task-knowledge-query').value.trim(), knowledge_to_model: $('task-knowledge-consent').checked,
      ...(library !== 'default' ? {knowledge_library:library} : {})};
  }
  function restore(value) {
    $('task-knowledge-query').value = value.knowledge_query || '';
    $('task-knowledge-consent').checked = Boolean(value.knowledge_to_model);
    taskScopeField.value = value.scope === 'private' ? 'private' : 'local';
    ++taskLibraryRequest;
    taskLibraryStatus.textContent = '';
    taskLibraryField.replaceChildren(new Option(LIBRARY_DEFAULTS.name,'default'));
    if (/^[a-f0-9]{32}$/.test(value.knowledge_library || '')) {
      taskLibraryField.append(new Option('已保存的知识库', value.knowledge_library));
      taskLibraryField.value = value.knowledge_library;
    }
    if (selectionEditor.open) loadTaskLibraries();
  }
  function validateTaskSelection() {
    if (!$('task-knowledge-query').value.trim()) return;
    if (taskLibraryField.selectedOptions[0]?.disabled) {
      window.AnalysisInput?.open('input');
      selectionEditor.open = true;
      taskLibraryField.focus();
      throw Error('本轮所选知识库不可访问，请核对资料范围或重新选择知识库。');
    }
  }
  function renderDifyDocuments() {
    const host = $('knowledge-documents-list'); host.replaceChildren();
    const filtering = $('knowledge-documents-search').value.trim() || $('knowledge-documents-filter').value;
    if (documents.length) renderDocumentsTable(host, documents);
    else text(host, 'p', filtering ? '没有符合筛选条件的文档。' : '尚未上传文档。', 'empty');
    $('knowledge-documents-status').textContent = catalog.total ? `已显示 ${documents.length} / ${catalog.total} 个版本` : '';
    if (documents.length < catalog.total) host.append(action('加载更多文档', () => load(true)));
  }
  let resetCompanyPreview;
  $('knowledge-company-preview').addEventListener('toggle', safe(async event => {
    if (!event.currentTarget.open || resetCompanyPreview) return;
    const host = event.currentTarget.querySelector('[data-company-preview-host]');
    const { mount } = await import('/knowledge-company-preview.mjs');
    resetCompanyPreview ||= mount(host, {identity, capture, kbApi, openDocuments, text, action, ...window.KnowledgeImport});
  }));
  function renderDocumentsTable(host, items) {
    const table = document.createElement('table'); table.className = 'knowledge-documents-table';
    table.innerHTML = '<thead><tr><th scope="col">名称</th><th scope="col">来源</th><th scope="col">上传时间</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const item of items) {
      const row = document.createElement('tr');
      row.dataset.documentId = item.id;
      const name = document.createElement('td');
      name.append(action(documentName(item), () => detail(item.id)));
      if (item.logical !== item.filename) text(name, 'small', item.filename, 'hint');
      row.append(name);
      text(row, 'td', item.metadata?.source || '用户上传');
      text(row, 'td', fmt(item.uploaded));
      const state = text(row, 'td', item.status === 'ready' && item.step !== 'attachment' && !item.active
        ? '非活动版本' : STATE[item.status] || item.status);
      if (item.error_message || item.status === 'processing')
        text(state, 'small', item.error_message || STEP[item.step], 'hint');
      const operations = document.createElement('td');
      operations.append(action('查看详情', () => detail(item.id)));
      row.append(operations); body.append(row);
    }
    table.append(body); host.append(table);
  }
  function shortAge(seconds) {
    if (seconds === null || seconds === undefined) return '未知';
    if (seconds < 60) return `${Math.max(1, Math.round(seconds))} 秒前`;
    if (seconds < 5400) return `${Math.round(seconds / 60)} 分钟前`;
    return `${Math.round(seconds / 3600)} 小时前`;
  }
  function renderQueue(data) {
    const host = $('knowledge-queue'); host.replaceChildren();
    const counts = data.counts || {}, worker = data.worker || {};
    const head = document.createElement('p'); head.className = 'queue-head';
    const dot = document.createElement('span');
    dot.className = 'dot ' + (worker.online ? 'ok' : worker.seen ? 'warn' : 'off');
    const title = worker.online
      ? (worker.state === 'busy' ? `入库进程正在处理 · ${worker.current_logical || '其他资料'}` : '入库进程在线 · 空闲')
      : worker.seen
        ? (worker.state === 'stopped' ? '入库进程已退出' : `入库进程无响应 · 最近心跳 ${shortAge(worker.age)}`)
        : '入库进程尚未在本机启动';
    text(head, 'strong', title); head.prepend(dot);
    if (worker.seen) text(head, 'span', `最近心跳 ${shortAge(worker.age)} · 本次已处理 ${worker.processed} 份 · ${worker.host}:${worker.pid}`, 'hint');
    host.append(head);
    text(host, 'p', `排队 ${counts.pending || 0} · 处理中 ${counts.processing || 0} · 待审阅 ${counts.review || 0} · 失败 ${counts.failed || 0} · 已发布 ${counts.ready || 0}`, 'hint');
    if (!worker.online && data.waiting) {
      const note = document.createElement('p'); note.className = 'note warn';
      note.textContent = `有 ${data.waiting} 份资料在排队，但没有进程在处理。在本机运行 uv run stock-research-workbench knowledge-worker 常驻处理，或加 --once 处理完即退出。`;
      host.append(note);
    }
    for (const item of data.attention || []) {
      const row = document.createElement('div'); row.className = 'queue-attention';
      text(row, 'span', `${STATE[item.status] || item.status} · ${item.logical}`, item.status === 'failed' ? 'error-text' : 'hint');
      if (item.status === 'failed') text(row, 'span', item.error_message || '处理失败', 'hint');
      row.append(action('查看', () => detail(item.id)));
      host.append(row);
    }
  }
  async function queueStatus(reload = true) {
    clearTimeout(queueTimer);
    const key = identity();
    if (!key) { $('knowledge-queue').replaceChildren(); waiting = null; return; }
    let busy = waiting;
    try {
      const data = await kbApi('knowledge/queue');
      if (key !== identity()) return;
      renderQueue(data);
      busy = data.waiting || 0;
      // 队列从有到空：列表里的状态已经过期，补一次重载。load() 内部以 reload=false
      // 调用本函数，避免两边互相触发。
      if (reload && waiting !== null && waiting > 0 && busy === 0) await load();
      waiting = busy;
    } catch (error) {
      if (key !== identity()) return;
      const host = $('knowledge-queue');
      host.replaceChildren();
      text(host, 'p', '入库进度读取失败，可刷新重试。', 'hint');
    }
    queueTimer = setTimeout(() => queueStatus(), busy ? 4000 : 8000);
  }
  async function load(append = false) {
    clearTimeout(timer);
    const resume = surface === 'catalog' && baseIdentity() && window.KnowledgeImport?.shouldResume(capture());
    if (resume) {
      if (resume.existing && resume.library !== libraryId) {
        libraryId = resume.library;
        identityReset(false);
      }
      goCreate(resume.existing, true);
    }
    const extend = append === true;
    const requestEpoch = ++epoch;
    const key = identity();
    $('knowledge-access').hidden = Boolean(key); $('knowledge-body').hidden = !key;
    if (!key) {
      documents = []; catalog = {total: 0, review: 0};
      $('knowledge-queue').replaceChildren();
      closeDetail(); clearTimeout(queueTimer); waiting = null;
      renderLanding(); renderDifyDocuments(); window.DesktopLibrary?.resetKnowledge();
      return;
    }
    if (!libraryCards.length) loadLibraries().catch(error => {if(key===identity())notice(error.message,true);});
    queueStatus(false);
    if (surface === 'tools') {
      const tab = section.querySelector('[data-dify-kb-tab].active')?.dataset.difyKbTab;
      if (tab === 'search' || tab === 'processing') openTab(tab).catch(error => notice(error.message, true));
    } else if (!profile) loadProfile();
    try {
      const offset = extend ? documents.length : 0;
      const limit = extend ? PAGE : Math.min(500, Math.max(PAGE, documents.length));
      const params = new URLSearchParams({limit, offset});
      const listing = surface === 'documents';
      const status = listing ? $('knowledge-documents-filter').value : '';
      if (status) params.set('status', status);
      if (listing) {
        params.set('q', $('knowledge-documents-search').value.trim());
        params.set('order', newestFirst ? 'desc' : 'asc');
      }
      const data = await kbApi(`knowledge/documents?${params}`);
      if (requestEpoch !== epoch || key !== identity()) return;
      documents = extend ? documents.concat(data.items) : data.items; catalog = data;
      renderLanding(); renderDifyDocuments();
      if (!section.hidden && data.items.some(item => ['pending', 'processing'].includes(item.status))) timer = setTimeout(() => load(), 4000);
    } catch (error) {
      if (requestEpoch === epoch) {
        $('knowledge-documents-status').textContent = '文档读取失败。可用「刷新」重试。';
        notice(error.message, true);
      }
    }
  }
  function sourceLocation(location = {}) {
    const {page, slide, paragraph, line, sheet, cells, row, table_block, json_pointer, extracted_text_offset} = location;
    return [page && `第 ${page} 页`, slide && `第 ${slide} 张幻灯片`, sheet && `工作表 ${sheet}`,
      table_block && `表格 ${table_block}`, cells, row && `第 ${row} 行`, line && `第 ${line} 行`,
      paragraph && `第 ${paragraph} 段`, json_pointer !== undefined && `JSON ${json_pointer || '根节点'}`,
      extracted_text_offset > 0 && `片段起始字符 ${extracted_text_offset + 1}`].filter(Boolean).join(' · ') || '来源文档';
  }
  function chunkText(host, chunks) {
    for (const chunk of chunks || []) {
      const article = document.createElement('article'); article.className = 'source-excerpt';
      text(article, 'span', sourceLocation(chunk.location || chunk.locator || chunk.loc), 'hint');
      if (chunk.heading && chunk.heading !== chunk.text) text(article, 'p', chunk.heading, 'hint');
      text(article, 'p', chunk.text || chunk.original || '', 'source-text');
      parentContext(article, chunk);
      if (chunk.original && chunk.original !== chunk.text) {
        const original = document.createElement('details');
        text(original, 'summary', '对照原文'); text(original, 'p', chunk.original, 'source-text'); article.append(original);
      }
      if (Object.keys(chunk.fields || {}).length || Object.keys(chunk.normalized_fields || {}).length) {
        const details = document.createElement('details'); text(details, 'summary', '结构化字段');
        text(details, 'pre', JSON.stringify({fields: chunk.fields, normalized_fields: chunk.normalized_fields}, null, 2), 'mono'); article.append(details);
      }
      host.append(article);
    }
  }
  function parentContext(host, chunk) {
    if (!chunk.parent_context) return;
    const details = text(host, 'details', '', 'knowledge-parent-context');
    text(details, 'summary', '父块上下文');
    text(details, 'p', chunk.parent_context, 'source-text');
  }
  function renderOrigin(host,origin) {
    if (!origin?.title) return;
    text(host,'p',origin.title+' · 获取于 '+fmt(origin.fetched_at),'hint');
    if (/^https?:\/\//i.test(origin.url)) {
      const link=text(host,'a','打开原始来源','btn tiny');link.href=origin.url;
      link.target='_blank';link.rel='noopener noreferrer';
    }
  }
  async function detail(id, viewing=()=>true) {
    const key = identity();
    const request = ++detailRequest;
    const current = () => key === identity() && request === detailRequest && viewing();
    const [item, versions] = await Promise.all([kbApi('knowledge/documents/' + id), kbApi(`knowledge/documents/${id}/versions`)]);
    if (!current()) return;
    const summary = documents.find(doc => doc.id === id);
    if (summary && (summary.status !== item.status || summary.active !== item.active)) {
      Object.assign(summary, {status: item.status, active: item.active, step: item.step});
      renderLanding(); renderDifyDocuments();
    }
    const host = $('knowledge-detail'); host.replaceChildren(); host.hidden = false;
    if (linkedDocument) window.ConsoleNavigation.documentChanged(['document',scope,libraryId,id].join('/'));
    text(host, 'h2', documentName(item));
    text(host, 'p', `${item.filename} · 上传于 ${fmt(item.uploaded)} · ${item.chunks?.length || 0} 个片段`, 'hint');
    if (item.error_message) text(host, 'p', item.error_message, 'error-text');
    text(host, 'p', `${STATE[item.status] || item.status} · ${item.active ? '活动版本' : '非活动版本'} · ${item.id}`, 'hint');
    if (item.vector_index && item.step !== 'attachment') {
      const {indexed, total, dimension} = item.vector_index;
      text(host, 'p', total ? `当前向量索引已收录 ${indexed} / ${total} 段${dimension ? ` · ${dimension} 维` : ''}` : '待发布后可核对向量索引覆盖情况。', 'hint');
    }
    if (item.review) text(host, 'p', `历史候选审阅 · ${item.review.decision === 'approve' ? '已批准' : '已拒绝'} · ${fmt(item.review.at)}`, 'hint');
    text(host, 'p', `来源：${item.metadata.source} · 文档日期 ${item.metadata.document_date || '未知'} · 可用日期 ${item.metadata.available_date} · 失效日期 ${item.metadata.valid_to || '未声明'}`, 'hint');
    renderOrigin(host,item.metadata?.origin);
    const tags = Object.keys(TAG_LABEL).filter(key => item.metadata[key]?.length);
    if (tags.length) text(host, 'p', tags.map(key => `${TAG_LABEL[key]}：${item.metadata[key].join('、')}`).join(' · '), 'hint');
    if (versions.length > 1) {
      const history = document.createElement('details'); history.className = 'knowledge-version-history'; text(history, 'summary', `版本历史 · ${versions.length} 个版本`);
      for (const version of versions) {
        const row = text(history, 'p', `${version.id.slice(0, 8)}${version.id === id ? '（当前查看）' : ''} · ${STATE[version.status] || version.status}${version.active ? ' · 活动版本' : ''} · ${fmt(version.uploaded)}`, 'hint');
        if(version.id!==id)row.append(action('查看此版本',()=>detail(version.id)));
      }
      text(history, 'p', '检索按截止日期选用当时有效的最新版本；下架不退回到旧版本。', 'hint');
      host.append(history);
    }
    for (const warning of item.warnings || []) text(host, 'p', typeof warning === 'string' ? warning : JSON.stringify(warning), 'note warn');
    const actions = document.createElement('div'); actions.className = 'actions mt-16';
    const close = action('关闭详情', closeDetail); close.classList.add('knowledge-detail-close'); actions.append(close);
    if (item.metadata.company_labels_from) actions.append(action('查看补标前版本', () => detail(item.metadata.company_labels_from)));
    if (!item.metadata.legacy) actions.append(action('下载原件', async () => {
      const original = await kbApi(`knowledge/documents/${id}/original`);
      const raw = Uint8Array.from(atob(original.data), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([raw], {type: 'application/octet-stream'}));
      const link = document.createElement('a'); link.href = url; link.download = original.filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }));
    if (item.status === 'failed') actions.append(action('重试处理', async () => { await kbApi(`knowledge/documents/${id}/retry`, 'POST', {}); await load(); await detail(id); }));
    if (!item.active && ['review', 'rejected'].includes(item.status)) actions.append(action('按 RAG 重新入队', async () => {
      if (!confirm('资料将按当前知识库的 RAG 设置处理，成功后自动发布。历史审阅和原件会保留，未批准的候选不会加入索引。继续？')) return;
      await kbApi(`knowledge/documents/${id}/rag-requeue`, 'POST', {});
      if (!current()) return;
      await load();
      if (current()) await detail(id);
    }));
    if (item.active) actions.append(action('下架此版本', async () => {
      if (!confirm('下架后该版本不再参与检索与任务证据，加密原件与历史引用仍保留。下架不退回旧版本。继续？')) return;
      await kbApi(`knowledge/documents/${id}/retire`, 'POST', {}); await load(); await detail(id);
    }));
    actions.append(action('永久删除', async () => {
      if (!confirm(`确定永久删除「${item.filename}」的这个版本？删除后无法恢复。`)) return;
      await kbApi('knowledge/documents/' + id, 'DELETE'); leaveDocumentLink(); host.hidden = true; await load();
    }));
    host.append(actions);
    const excerpts = document.createElement('details'); excerpts.open = true; text(excerpts, 'summary', '清洗后的来源片段与定位');
    chunkText(excerpts, item.chunks); host.append(excerpts);
    if (!item.chunks?.length) text(excerpts, 'p', '尚未生成可查看的清洗片段。', 'hint');
    if (item.status === 'review') await review(id, host, item, current);
    if (!current()) return;
    window.DesktopLibrary?.document(item, versions);
    host.scrollIntoView({block: 'start', behavior: 'smooth'});
  }
  async function review(id, host, sourceDocument, current = () => true) {
    const key = identity();
    const batch = await kbApi(`knowledge/documents/${id}/review`);
    if (key !== identity() || !current()) return;
    if (!batch.extraction?.complete) { text(host, 'p', '当前资料需要人工处理原件或补充字段，尚无完整的模型候选可批准。请核对警告，修正后上传新版本。', 'note warn'); return; }
    const group = document.createElement('section'); group.className = 'review-group';
    text(group, 'h3', '历史模型候选');
    text(group, 'p', '可继续审批这批候选，也可选择「按 RAG 重新入队」直接处理原文。只有勾选且批准的候选会随资料发布。', 'hint');
    for (const candidate of batch.extraction.candidates || []) {
      const card = document.createElement('article'); card.className = 'source-excerpt';
      const label = document.createElement('label'); label.className = 'check';
      const check = document.createElement('input'); check.type = 'checkbox'; check.value = candidate.id; check.disabled = !candidate.validated;
      label.append(check, document.createTextNode(`${candidate.kind} · ${candidate.subject} · ${candidate.predicate || ''} ${candidate.object || candidate.value || ''} ${candidate.unit || ''}`));
      card.append(label); text(card, 'blockquote', candidate.quote || '', 'source-text');
      text(card, 'p', `${candidate.validated ? '校验通过，仍须核对' : '校验未通过，不可批准'} · 声明 ${candidate.assertion} · 片段 ${candidate.chunk} · 原文字符 ${candidate.start}–${candidate.end} · 有效期 ${candidate.valid_from || '未知'} 至 ${candidate.valid_to || '未知'}`, 'hint');
      if (candidate.validation_errors?.length) text(card, 'p', candidate.validation_errors.join('；'), 'error-text');
      const source = sourceDocument.chunks?.find(chunk => chunk.ordinal === candidate.chunk) || sourceDocument.chunks?.[candidate.chunk];
      if (source) { const original = window.document.createElement('details'); text(original, 'summary', '查看完整来源片段'); text(original, 'p', source.text, 'source-text'); card.append(original); }
      group.append(card);
    }
    const actions = window.document.createElement('div'); actions.className = 'actions';
    for (const [label, decision] of [['批准所选并继续处理', 'approve'], ['拒绝本批候选', 'reject']]) actions.append(action(label, async () => {
      const ids = decision === 'approve' ? [...group.querySelectorAll('input:checked')].map(input => input.value) : [];
      if (!confirm(decision === 'approve' ? `批准 ${ids.length} 条候选并继续处理？` : '拒绝本批候选并保留旧活动版本？')) return;
      await kbApi(`knowledge/documents/${id}/review`, 'POST', {decision, digest: batch.digest, approved_ids: ids});
      await load(); await detail(id);
    }));
    group.append(actions); host.append(group);
  }
  function renderGroups(container, data, referenceContext) {
    const found = data.results || data.citations || [], groups = data.groups || [];
    const order = groups.length ? groups.map(group => group.logical) : [...new Set(found.map(item => item.logical || item.document_id))];
    for (const slot of order) {
      const items = found.filter(item => (item.logical || item.document_id) === slot);
      if (!items.length) continue;
      const group = groups.find(item => item.logical === slot) || {};
      const wrap = document.createElement('section'); wrap.className = 'evidence-group';
      const head = document.createElement('div'); head.className = 'section-head';
      text(head, 'h4', group.filename || items[0].filename || slot);
      const state = group.expired ? `已于 ${group.valid_to} 失效` : group.valid_to ? `有效期至 ${group.valid_to}` : '未声明有效期';
      text(head, 'span', state, group.expired ? 'tag expired' : 'tag');
      wrap.append(head);
      const hits = group.hits ?? items.length, shown = group.shown ?? items.length;
      const meta = [`文档日期 ${group.document_date || items[0].metadata?.document_date || '未知'}`];
      if (group.available_date) meta.push(`可用 ${group.available_date}`);
      meta.push(hits > shown ? `命中 ${hits} 段，显示 ${shown} 段` : `命中 ${shown} 段`, `槽位 ${slot}`);
      text(wrap, 'p', meta.join(' · '), 'hint');
      for (const item of items) {
        const article = document.createElement('article'); article.className = 'source-excerpt';
        text(article, 'h4', item.citation_id);
        text(article, 'p', item.text || item.quote || '', 'source-text');
        text(article, 'p', `文档日期 ${item.metadata?.document_date || '未知'} · ${sourceLocation(item.location)}`, 'hint');
        for (const warning of item.warnings || []) text(article, 'p', warning, 'note warn');
        renderCitation(article, item, referenceContext); wrap.append(article);
      }
      container.append(wrap);
    }
    if (data.logical_total && data.logical_total > groups.length) text(container, 'p', `另有 ${data.logical_total - groups.length} 个版本命中但未进入前 ${data.limit || ''} 段，可提高片段数或补充条件后再检索。`, 'hint');
  }
  function renderCitation(host, item, context) {
    const reference = context ? {...context, knowledgeLibrary:item.library_id || context.knowledgeLibrary || 'default'} : capture();
    const position = AnalysisMode.capture();
    const card = document.createElement('div');
    const current = () => card.isConnected && reference.key === memoryKey && AnalysisMode.current(position);
    const source = document.createElement('div');
    source.setAttribute('aria-live', 'polite');
    const button = action('查看来源定位', async () => {
      if (!current()) return;
      if (!reference.knowledgeScope) {
        source.textContent = '此运行未保存资料范围，无法定位来源。';
        return;
      }
      source.textContent = '正在读取来源…';
      try {
        const citation = encodeURIComponent(item.citation_id).replace('%3A', ':');
        const cite = await kbApi('knowledge/citations/' + citation, 'GET', undefined, undefined, reference);
        if (!current()) return;
        source.replaceChildren();
        text(source, 'p', `${cite.document.filename} · 版本 ${cite.document.id}`, 'hint');
        chunkText(source, [cite.chunk]); renderOrigin(source, cite.document.metadata?.origin);
        source.append(action('查看文档与版本', () => {
          if (!current()) return;
          const resource = ['document', reference.knowledgeScope, reference.knowledgeLibrary, cite.document.id].join('/');
          window.ConsoleNavigation.navigate('knowledge', {resource});
        }));
      } catch (error) {
        if (current()) source.textContent = [403, 404].includes(error.status)
          ? '来源已删除或当前无权访问。' : '无法读取来源。' + error.message;
      }
    });
    button.dataset.knowledgeCitation = item.citation_id;
    button.setAttribute('aria-label', `查看来源定位 ${item.filename || item.citation_id}`);
    card.append(button, source); host.append(card);
  }
  function taskReference(task, context = AnalysisMode.capture()) {
    const request = task.metadata?.request;
    return {...context, knowledgeScope:request?.knowledge_scope || task.metadata?.workflow?.flow?.selection?.knowledge_scope,
      knowledgeLibrary:request?.knowledge_library};
  }
  const outcomeText = data => data.status === 'unavailable' ? '知识库不可访问'
    : data.results?.length ? `知识库命中 ${data.results.length} 段` : '知识库未命中';
  function aliasHint(host, data) {
    if (!data.aliases?.length) return;
    const pairs = data.aliases.map(item => `${item.alias} → ${item.canonical.join(' / ')}`).join('；');
    text(host, 'p', `已按别名扩展查询：${pairs}。资料按原文写法入库，扩词只发生在查询侧。`, 'hint');
  }
  function anchorHint(host, data) {
    if (!data.anchors?.length) return;
    const items = data.anchors.map(item => {
      const origin = item.source === 'param' ? '参数指定' : '查询识别';
      const scope = item.slots?.length ? `${item.slots.length} 份资料` : '语料里没有对应资料';
      return `${item.value}（${origin} · ${scope}）`;
    });
    text(host, 'p', `已锚定主体：${items.join('；')}。锚定只决定先看谁的资料，不改变证据本身。`, 'hint');
  }
  function renderEvidence(host, data, referenceContext) {
    host.replaceChildren();
    const found = data.citations || data.results || [];
    const groups = data.groups || [];
    text(host, 'h3', groups.length ? `来源证据 · ${found.length} 段 · ${groups.length} 个版本` : `来源证据 · ${found.length} 条`);
    const scope = [`截止日期 ${data.as_of || '今天'}`];
    if (data.start_date) scope.push(`文档日期不早于 ${data.start_date}`);
    if (data.limit) scope.push(`片段上限 ${data.limit} 段`);
    text(host, 'p', `${scope.join(' · ')}。来源声明与模型推断需要分别核对；日期未知、证据不足与冲突不代表事实已被确认。`, 'hint');
    aliasHint(host, data);
    anchorHint(host, data);
    if (!found.length) text(host, 'p', data.status === 'unavailable'
      ? '本轮所选知识库不可访问。' : '没有找到满足权限与截止时间的证据。', 'empty');
    renderGroups(host, data, referenceContext);
    for (const warning of data.warnings || []) text(host, 'p', typeof warning === 'string' ? warning : JSON.stringify(warning), 'note warn');
    if (data.conflicts?.length) { const d = document.createElement('details'); text(d, 'summary', `冲突候选 ${data.conflicts.length} 项`); text(d, 'pre', JSON.stringify(data.conflicts, null, 2), 'mono'); host.append(d); }
    window.DesktopLibrary?.searchRendered(host, data);
  }
  /* 汇总回答：把 search 的结构化结果排成「摘录 → 关系 → 推断」，
     推断永远带 citation_id，且明确标注它是规则推断而不是模型结论。 */
  function renderAnswer(host, data) {
    host.replaceChildren();
    const found = data.results || [], groups = data.groups || [], relations = data.relations || [];
    const wrap = document.createElement('section'); wrap.className = 'answer';
    text(wrap, 'h3', `汇总回答 · ${found.length} 段证据 · ${groups.length} 个版本`);
    const scope = [`截止日期 ${data.as_of || '今天'}`];
    if (data.start_date) scope.push(`文档日期不早于 ${data.start_date}`);
    if (data.limit) scope.push(`片段上限 ${data.limit} 段`);
    scope.push(data.mode === 'evidence_extract' ? '规则汇总，非模型生成' : String(data.mode || '规则汇总'));
    text(wrap, 'p', scope.join(' · '), 'hint');
    aliasHint(wrap, data);
    anchorHint(wrap, data);
    if (!found.length) {
      text(wrap, 'p', '证据不足。请核对文档发布状态，或放宽日期和筛选条件。', 'note warn');
      host.append(wrap); window.DesktopLibrary?.searchRendered(host, data); return;
    }
    text(wrap, 'p', '下面按固定顺序拼接：关系证据 → 条件性推断 → 冲突。推断都标明了依据片段，但不等于事实；影响规模、因果关系和收益都无法由此得出。', 'note');

    text(wrap, 'h4', `关系证据 · ${relations.length} 条`);
    if (!relations.length) text(wrap, 'p', '本次没有命中带有效期的关系证据。', 'hint');
    for (const edge of relations) {
      const row = document.createElement('div'); row.className = 'answer-edge';
      text(row, 'p', `${edge.subject} —${edge.predicate}→ ${edge.object}`);
      text(row, 'p', `有效期 ${edge.valid_from || '未知'} 至 ${edge.valid_to || '未声明'} · [${edge.doc}:${edge.chunk}]`, 'hint');
      wrap.append(row);
    }

    const inferences = data.inferences || [];
    text(wrap, 'h4', `条件性推断 · ${inferences.length} 条`);
    if (!inferences.length) text(wrap, 'p', '本次未触发条件性推断：需要同时命中「供应商关系」与停产、延期、短缺、制裁、火灾一类事件证据，且两侧都没有警告。', 'hint');
    for (const item of inferences) {
      const card = document.createElement('article'); card.className = 'answer-edge';
      text(card, 'p', item.text);
      text(card, 'p', `依据 ${item.evidence_ids.join('、')} · ${item.kind === 'bounded_rule_inference' ? '有界规则推断' : item.kind}`, 'hint');
      card.append(action('查看依据原文', async () => {
        if (card.querySelector('.citation-pop')) return;
        const pop = document.createElement('div'); pop.className = 'citation-pop';
        for (const ref of item.evidence_ids) {
          const cite = await kbApi('knowledge/citations/' + ref);
          text(pop, 'p', `${ref} · ${cite.document.filename} · 文档日期 ${cite.document.metadata?.document_date || '未知'}`, 'hint');
          chunkText(pop, [cite.chunk]);
        }
        card.append(pop);
      }));
      wrap.append(card);
    }

    const conflicts = data.conflicts || [];
    if (conflicts.length) {
      text(wrap, 'h4', `冲突候选 · ${conflicts.length} 项（不自动择一）`);
      for (const item of conflicts) {
        const row = document.createElement('div'); row.className = 'answer-conflict';
        const label = item.field || [item.subject, item.field, item.period, item.unit].filter(Boolean).join(' · ');
        text(row, 'p', item.status === 'same_period_unit_different_source_values'
          ? `${label}：同主体、同周期、同单位，不同来源数值不同`
          : `${label}：取值不同，可能是周期或口径不同`);
        for (const source of item.sources || []) text(row, 'p', `${JSON.stringify(source.value)} · ${source.document_date || '日期未知'} · ${source.citation_id}`, 'hint');
        wrap.append(row);
      }
    }

    if (data.warnings?.length) {
      const box = document.createElement('div'); box.className = 'note warn';
      text(box, 'h4', '需要注意');
      for (const warning of data.warnings) text(box, 'p', typeof warning === 'string' ? warning : JSON.stringify(warning));
      wrap.append(box);
    }

    const details = document.createElement('details');
    text(details, 'summary', `展开 ${found.length} 段来源原文`);
    renderGroups(details, data);
    wrap.append(details);
    if (data.answer) {
      const raw = document.createElement('details');
      text(raw, 'summary', '纯文本（可复制进报告）');
      text(raw, 'pre', data.answer, 'mono');
      wrap.append(raw);
    }
    host.append(wrap); window.DesktopLibrary?.searchRendered(host, data); host.scrollIntoView({block: 'start'});
  }
  function evidence(data, context = AnalysisMode.capture()) {
    let host = $('knowledge-report-evidence');
    if (!host) { host = document.createElement('section'); host.id = 'knowledge-report-evidence'; ($('analysis-pane-report') || $('inspector-content')).append(host); }
    renderEvidence(host, data, {...context,knowledgeLibrary:data.library_id || context.knowledgeLibrary || 'default'});
    host.scrollIntoView({block: 'start'});
  }
  const CONFIG_LABELS = {provider: '服务类型', base_url: '服务地址', model: '模型名称', version: '模型版本', timeout_seconds: '单次超时（秒）', allow_external: '允许向远程服务发送资料与查询'};
  function renderIndex(embedding) {
    activeModel = embedding.dimension ? embedding.active_model : '';
    const state = embedding.index_state || (activeModel ? 'ready' : 'disabled');
    $('knowledge-active-mode').textContent = {
      disabled: '关键词检索', unbuilt: '向量索引待建立',
      config_changed: '向量配置已变更，待重建索引', ready: '混合检索可用'
    }[state];
    $('knowledge-active-model').textContent = activeModel ? `活动索引 ${activeModel} · ${embedding.dimension} 维`
      : state === 'unbuilt' ? `模型 ${embedding.model}。可重建索引，为已有资料补齐向量。` : '全文索引和资料关系可用。';
    updateRecallLabels();
  }
  async function loadActiveIndex() {
    const key = identity();
    const embedding = await kbApi('knowledge/config');
    if (key === identity()) renderIndex(embedding);
  }
  function applyProfile() {
    const current = profile || LIBRARY_DEFAULTS;
    $('knowledge-name').value = current.name;
    $('knowledge-description').value = current.description;
    $('knowledge-icon').value = current.icon;
    $('knowledge-top-k').value = $('knowledge-top-range').value = current.top_k;
    $('knowledge-retrieval').value = current.retrieval;
    $('knowledge-visibility').textContent = scope === 'local' ? '本机工作区' : '当前私有空间';
    $('knowledge-limit').value = current.top_k;
    $('knowledge-query-mode').disabled = !profile;
    $('knowledge-query-mode').value = '';
    updateRecallLabels();
    renderLanding();
  }
  function loadProfile() {
    if (profile) return Promise.resolve();
    if (!profileRequest) {
      const key = identity(), status = $('knowledge-profile-status');
      const pending = kbApi('knowledge/profile').then(data => {
        if (profileRequest !== pending || key !== identity()) return;
        profile = data;
        applyProfile();
        $('knowledge-profile').querySelector('[type="submit"]').disabled = false;
        status.textContent = '';
      }).catch(error => {
        if (profileRequest !== pending || key !== identity()) return;
        status.textContent = error.message.startsWith('NOT_FOUND')
          ? '请重启控制台以启用知识库设置。' : `读取设置失败 · ${error.message}`;
      }).finally(() => { if (profileRequest === pending) profileRequest = null; });
      profileRequest = pending;
    }
    return profileRequest;
  }
  $('knowledge-configure-index').onclick = () => {
    const advanced = $('knowledge-advanced');
    advanced.open = true;
    const editor = $('knowledge-configs').querySelector('details');
    if (editor) editor.open = true;
    advanced.scrollIntoView({block: 'nearest'});
    advanced.querySelector('summary').focus({preventScroll: true});
  };
  $('knowledge-top-range').oninput = event => { $('knowledge-top-k').value = event.target.value; };
  $('knowledge-top-k').oninput = event => {
    if (event.target.validity.valid && event.target.value) $('knowledge-top-range').value = event.target.value;
  };
  $('knowledge-profile').onsubmit = safe(async event => {
    event.preventDefault();
    const key = identity(), button = event.currentTarget.querySelector('[type="submit"]');
    const status = $('knowledge-profile-status');
    button.disabled = true;
    status.textContent = '正在保存…';
    try {
      const data = await kbApi('knowledge/profile', 'PUT', {
        name: $('knowledge-name').value, description: $('knowledge-description').value, icon: $('knowledge-icon').value,
        top_k: Number($('knowledge-top-k').value), retrieval: $('knowledge-retrieval').value
      });
      if (key !== identity()) return;
      profile = data;
      applyProfile();
      searchForm.dispatchEvent(new Event('input'));
      status.textContent = '设置已保存。';
    } catch (error) {
      if (key === identity()) status.textContent = `保存失败 · ${error.message}`;
    } finally {
      if (key === identity()) button.disabled = false;
    }
  });
  async function configs() {
    const key = identity();
    const path = 'knowledge/config';
    const [cfg, indexes] = await Promise.all([kbApi(path), kbApi('knowledge/indexes')]);
    if (key !== identity()) return;
    renderIndex(cfg);
    const host = $('knowledge-configs');
    const expanded = new Set([...host.querySelectorAll('details[open]')].map(el => el.dataset.config));
    host.replaceChildren();
    const details = document.createElement('details'); details.className = 'input-editor';
    details.dataset.config = path; details.open = expanded.has(path); text(details, 'summary', '语义检索 · Embedding');
    const form = document.createElement('form'); form.className = 'card stack'; const fields = {};
    form.onsubmit = event => event.preventDefault();
    const grid = document.createElement('div'); grid.className = 'grid-2';
    for (const [name, label] of Object.entries(CONFIG_LABELS)) {
      if (!(name in cfg)) continue;
      const field = document.createElement('label'); field.className = 'field'; text(field, 'span', label);
      let input;
      if (name === 'provider') {
        input = document.createElement('select');
        for (const [value, label] of [['none', '仅关键词检索'], ['ollama', 'Ollama'], ['openai_compatible', '外部 API（OpenAI 兼容）']]) {
          if (cfg.embeddings_required && value === 'none') continue;
          input.add(new Option(label, value));
        }
        input.value = cfg[name];
      } else { input = document.createElement('input'); input.type = typeof cfg[name] === 'boolean' ? 'checkbox' : typeof cfg[name] === 'number' ? 'number' : 'text'; if (input.type === 'checkbox') input.checked = cfg[name]; else input.value = cfg[name]; if (input.type === 'number') input.step = 'any'; }
      fields[name] = input; field.append(input); grid.append(field);
    }
    form.append(grid);
    const secretField = document.createElement('label'); secretField.className = 'field'; text(secretField, 'span', `API Key · ${cfg.has_secret ? '已保存，留空保留' : '尚未设置'}`);
    const secret = document.createElement('input'); secret.type = 'password'; secret.autocomplete = 'new-password'; secretField.append(secret); form.append(secretField);
    const hint = text(form, 'p', '', 'hint');
    fields.base_url.type = 'url';
    fields.allow_external.closest('label').classList.add('check');
    const showProvider = () => {
      const provider = fields.provider.value, compatible = provider === 'openai_compatible';
      fields.base_url.placeholder = compatible ? 'https://服务商地址/v1' : 'http://127.0.0.1:11434';
      fields.model.placeholder = compatible ? '服务商提供的 Embedding 模型名' : 'embeddinggemma';
      hint.textContent = compatible
        ? '填写服务商给出的 HTTPS API 地址和模型名。可粘贴完整 /embeddings 地址。远程接入需勾选外发授权。'
        : provider === 'ollama' ? '可使用本机 Ollama，服务端须已安装填写的模型。'
          : '选择模型服务后，先保存配置并测试连接，再重建索引。';
    };
    fields.provider.onchange = showProvider;
    showProvider();
    const feedback = text(form, 'p', '', 'hint'); feedback.setAttribute('role', 'status');
    const buttons = document.createElement('div'); buttons.className = 'actions';
    if (cfg.provider === 'none') {
      buttons.append(action('填写本地 Ollama 示例', () => {
        fields.provider.value = 'ollama'; fields.base_url.value = 'http://127.0.0.1:11434';
        fields.model.value = 'embeddinggemma'; fields.allow_external.checked = false;
        fields.provider.dispatchEvent(new Event('change'));
        fields.model.focus();
      }));
    }
    buttons.append(action('保存配置', async () => {
      const body = {};
      for (const [name, input] of Object.entries(fields)) body[name] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
      if (secret.value) body.api_key = secret.value;
      if (!form.reportValidity()) return;
      await kbApi(path, 'PUT', body);
      if (key !== identity()) return;
      secret.value = '';
      await configs();
      const status = $('knowledge-configs').querySelector(`[data-config="${path}"] [role="status"]`);
      if (key === identity() && status) status.textContent = '配置已保存。测试连接后可重建索引。';
    }), action('测试连接', async () => {
      if (!confirm('测试会使用已保存的配置。向量连接测试仅发送两条固定测试文本，远程服务可能计费。继续？')) return;
      try {
        const result = await kbApi('knowledge/test', 'POST', {});
        if (key !== identity()) return;
        feedback.textContent = result.message || (result.status === 'lexical_only' ? '当前使用关键词检索。'
          : `测试成功 · ${result.model} · ${result.dimension} 维。可以重建索引。`);
      } catch (error) {
        if (key === identity()) feedback.textContent = `测试失败 · ${error.message}`;
      }
    }));
    form.append(buttons); details.append(form); host.append(details);
    const target = $('knowledge-indexes'); target.replaceChildren();
    const generations = Array.isArray(indexes) ? indexes : indexes.items || indexes.generations || [];
    if (!generations.length) text(target, 'p', '尚无向量索引；规则检索仍可使用。', 'hint');
    for (const item of generations) text(target, 'p', `${item.status} · ${item.model || '规则检索'} · 维度 ${item.dimension ?? '—'} · ${item.id}`, 'source-excerpt');
  }
  function init() {
    $('knowledge-asof').value = localInput(new Date()).slice(0, 10);
  }
  async function uploadDocumentFile(file, options = {}) {
    if (!file || !file.size || file.size > 10 * 1024 * 1024) throw new Error('请选择 1 字节至 10 MiB 的受支持文件');
    const key = identity(), context = options.context || capture();
    const data = await window.KnowledgeImport.fileData(file);
    const metadata = {source: '用户上传', available_date: localInput(new Date()).slice(0, 10), ...(options.metadata || {})};
    if (!options.context && (!key || key !== identity())) throw new Error('资料库已切换，请重新上传');
    return kbApi('knowledge/documents', 'POST', {filename:file.name, data, logical:options.logical||file.name,
      metadata, chunk_size:options.chunkSize ?? 1600, segmentation:options.segmentation},undefined,context);
  }
  const retrievalMode = () => $('knowledge-query-mode').value || profile?.retrieval || LIBRARY_DEFAULTS.retrieval;
  const searchForm = $('knowledge-search');
  const searchButton = searchForm.querySelector('[type="submit"]');
  function updateRecallLabels() {
    const stock = $('knowledge-preset').value === 'stock';
    const stockField = $('knowledge-stock');
    stockField.disabled = stockField.closest('label').hidden = !stock;
    $('knowledge-entity-label').textContent = stock ? '主体名称' : '名称或术语';
    $('knowledge-query-count').textContent = `${$('knowledge-query').value.length} / ${$('knowledge-query').maxLength}`;
    $('knowledge-limit-label').textContent = `Top K ${$('knowledge-limit').value || '—'}`;
    $('knowledge-retrieval-label').textContent = retrievalMode() === 'auto' && activeModel ? '混合检索' : stock ? '关键词与关系' : '关键词检索';
  }
  function searchStatus(message) {
    const node = $('knowledge-search-status');
    node.textContent = message;
    node.hidden = !message;
  }
  function clearResults(summary = '运行测试后查看命中片段。') {
    $('knowledge-results-title').textContent = '召回结果';
    $('knowledge-results-summary').textContent = summary;
    $('knowledge-results').replaceChildren();
    $('knowledge-answer-result').replaceChildren();
  }
  function clearRecall() {
    searchForm.reset();
    $('knowledge-rag-options').open = false;
    $('knowledge-asof').value = localInput(new Date()).slice(0, 10);
    $('knowledge-history').replaceChildren();
    $('knowledge-history-table').hidden = $('knowledge-history-pages').hidden = true;
    $('knowledge-history-status').textContent = '正在读取记录…';
    updateRecallLabels();
    searchStatus('');
    clearResults();
  }
  function restoreRecall(filters) {
    ++searchRequest;
    $('knowledge-query-mode').value = filters.retrieval || '';
    $('knowledge-preset').value = filters.preset || 'stock';
    $('knowledge-query').value = filters.query;
    $('knowledge-limit').value = filters.limit;
    for (const [name, id] of Object.entries(FILTER_FIELDS)) $(id).value = filters[name] || '';
    $('knowledge-search-filters').open = true;
    searchForm.dispatchEvent(new Event('input'));
    searchStatus('');
    clearResults('已载入记录中的条件。运行测试可查看当前结果。');
    $('knowledge-query').focus();
  }
  async function loadHistory(page) {
    const key = identity(), request = ++historyRequest;
    const current = () => key === identity() && request === historyRequest;
    const status = $('knowledge-history-status');
    try {
      const data = await kbApi(`knowledge/recall-history?page=${page}`);
      if (!current()) return;
      const host = $('knowledge-history');
      host.replaceChildren();
      for (const item of data.items) {
        const row = document.createElement('tr');
        const button = action(item.filters.query, () => restoreRecall(item.filters));
        button.className = 'kb-history-query';
        button.title = item.filters.query;
        text(row, 'td', '').append(button);
        text(row, 'td', String(item.hits));
        text(row, 'td', fmt(item.at));
        host.append(row);
      }
      historyPage = data.page;
      const pages = Math.max(1, Math.ceil(data.total / data.page_size));
      $('knowledge-history-table').hidden = !data.items.length;
      $('knowledge-history-pages').hidden = pages === 1;
      $('knowledge-history-page').textContent = `${historyPage} / ${pages}`;
      $('knowledge-history-prev').disabled = historyPage <= 1;
      $('knowledge-history-next').disabled = historyPage >= pages;
      status.textContent = data.total ? '' : '暂无查询记录。';
    } catch (error) {
      if (current()) status.textContent = error.message.startsWith('NOT_FOUND')
        ? '重启控制台后可保存查询记录。' : `读取记录失败 · ${error.message}`;
    }
  }
  $('knowledge-history-prev').onclick = () => loadHistory(historyPage - 1);
  $('knowledge-history-next').onclick = () => loadHistory(historyPage + 1);
  $('knowledge-limit').addEventListener('invalid', () => { $('knowledge-search-filters').open = true; });
  $('knowledge-retrieval-label').onclick = safe(() => openTab('processing'));
  searchForm.addEventListener('input', () => {
    updateRecallLabels();
    if (searchButton.disabled || $('knowledge-results').childElementCount || $('knowledge-answer-result').childElementCount) {
      searchStatus('查询条件已更改，请重新运行测试。');
    }
  });
  async function explainEmptyRecall(host, current) {
    let queue;
    try { queue = await kbApi('knowledge/queue', 'GET', undefined, AbortSignal.timeout(5000)); }
    catch { return; }
    if (!current() || !host.isConnected) return;
    const counts = queue.counts || {}, messages = [];
    if (queue.waiting) {
      messages.push(queue.worker?.online
        ? `有 ${queue.waiting} 份资料正在等待处理，索引完成后可重新运行测试。`
        : `有 ${queue.waiting} 份资料待处理，知识库处理进程未运行。用控制台的同一配置启动 knowledge-worker 后，再运行测试。`);
    }
    if (counts.review) messages.push(`有 ${counts.review} 份资料待审核，发布后才能召回。`);
    if (counts.failed) messages.push(`有 ${counts.failed} 份资料处理失败，可查看失败原因并重试。`);
    if (!queue.total) messages.push('当前知识库还没有文档，请先添加资料。');
    if (messages.length) {
      for (const message of messages) text(host, 'p', message, 'hint');
      host.append(action('查看文档状态', () => openDocuments()));
    }
  }
  function renderRecall(data, current) {
    const host = $('knowledge-results');
    const found = data.results || [];
    const mode = data.retrieval_mode === 'hybrid' ? '混合检索' : data.preset === 'stock' ? '关键词与关系' : '关键词检索';
    clearResults(`${mode} · Top K ${data.limit} · 截止 ${data.as_of}`);
    $('knowledge-results-title').textContent = `${found.length} 个召回片段`;
    aliasHint(host, data);
    anchorHint(host, data);
    if (!found.length) {
      text(host, 'p', '没有匹配的片段。请核对截止日期、已填写的筛选条件和文档发布状态。', 'hint');
      const availability = document.createElement('div');
      availability.setAttribute('role', 'status');
      host.append(availability);
      explainEmptyRecall(availability, current);
    }
    for (const item of found) {
      const card = document.createElement('article'); card.className = 'kb-hit';
      const heading = document.createElement('div'); heading.className = 'kb-hit-header';
      const ordinal = Number(item.citation_id.split(':').at(-1)) + 1;
      text(heading, 'span', `片段 ${ordinal} · ${[...item.text].length} 字符`);
      text(heading, 'span', `排序分 ${item.score.toFixed(4)}`).title = '本次检索的排序分数';
      card.append(heading);
      const match = item.ranking;
      if (match) {
        const signals = [];
        if (match.keyword_rank) signals.push(`关键词第 ${match.keyword_rank}`);
        if (match.vector_rank) signals.push(`向量第 ${match.vector_rank}（余弦相似度 ${match.vector_similarity.toFixed(3)}）`);
        if (match.stock_context) signals.push('股票主体或关系');
        if (signals.length) text(card, 'p', signals.join(' · '), 'hint');
      }
      const excerpt = document.createElement('details');
      text(excerpt, 'summary', item.text.slice(0, 260) + (item.text.length > 260 ? '…' : ''), 'source-text');
      if (item.heading && item.heading !== item.text) text(excerpt, 'p', item.heading, 'hint');
      text(excerpt, 'p', item.text, 'source-text');
      parentContext(excerpt, item);
      const date = item.metadata?.document_date || '未知';
      text(excerpt, 'p', `文档日期 ${date} · ${sourceLocation(item.location)}`, 'hint');
      card.append(excerpt);
      const tags = [...new Set(Object.keys(TAG_LABEL).flatMap(name => item.metadata?.[name] || []))].slice(0, 5);
      if (tags.length) text(card, 'p', tags.join(' · '), 'hint');
      for (const warning of item.warnings || []) text(card, 'p', warning, 'hint');
      const source = document.createElement('footer');
      text(source, 'span', item.filename);
      source.append(action('打开文档', () => openDocuments(item.document_id)));
      card.append(source); host.append(card);
    }
    for (const warning of data.warnings || []) text(host, 'p', warning, 'hint');
    window.DesktopLibrary?.searchRendered(host, data);
  }
  function searchFilters() {
    const body = {query: $('knowledge-query').value.trim(), limit: Number($('knowledge-limit').value), preset: $('knowledge-preset').value};
    for (const [name, id] of Object.entries(FILTER_FIELDS)) if (!$(id).disabled && $(id).value.trim()) body[name] = $(id).value.trim();
    if (profile) body.retrieval = retrievalMode();
    return body;
  }
  const ragButton = $('knowledge-rag-answer'), ragModel = $('knowledge-rag-model');
  function populateRagModels() {
    const previous = ragModel.value;
    const enabled = profiles.filter(item => item.enabled && !window.ModelDirectory?.readiness(item, 'analysis'));
    ragModel.replaceChildren(...enabled.map(item => new Option(item.name, item.id)));
    const preferred = enabled.find(item => item.id === previous) || enabled.find(item => item.id === settings?.default_model_id);
    if (preferred) ragModel.value = preferred.id;
    if (!enabled.length) ragModel.add(new Option('请先在模型服务中启用模型', ''));
  }
  $('knowledge-rag-options').ontoggle = event => { if (event.currentTarget.open) populateRagModels(); };
  function renderGenerated(data) {
    const result = data.rag, host = $('knowledge-answer-result');
    const scope = identity();
    text(host, 'h3', '基于资料的回答');
    if (result.status !== 'answered') {
      text(host, 'p', result.status === 'failed' ? `生成失败（${result.code}）。可查看召回片段，检查模型后重试。`
        : result.message || '现有证据不足以回答。', 'note warn');
      return;
    }
    text(host, 'p', result.simulated ? `${result.model} · 模拟回答` : `${result.model} · 模型生成`, 'hint');
    const references = new Map(data.results.map(hit => [hit.citation_id, hit]));
    for (const section of result.sections) {
      const block = text(host, 'div', '', 'answer-edge');
      text(block, 'p', section.text, 'source-text');
      const links = text(block, 'div', '', 'actions');
      for (const id of section.citation_ids) {
        const source = references.get(id);
        if (!source) continue;
        const excerpt = document.createElement('div'); excerpt.className = 'citation-pop'; excerpt.hidden = true;
        const control = action(source.filename + ' · 片段 ' + (Number(id.split(':').at(-1)) + 1), async () => {
          if (!excerpt.childElementCount) {
            const citation = await kbApi('knowledge/citations/' + id);
            if (scope !== identity() || !excerpt.isConnected) return;
            chunkText(excerpt, [citation.chunk]);
          }
          excerpt.hidden = !excerpt.hidden;
          control.setAttribute('aria-expanded', String(!excerpt.hidden));
        });
        control.setAttribute('aria-expanded', 'false');
        links.append(control); block.append(excerpt);
      }
    }
  }
  async function runRecall(kind = 'search') {
    if (!searchForm.reportValidity() || !$('knowledge-query').value.trim()) {
      $('knowledge-query').focus();
      return;
    }
    const answer = kind === 'answer', generated = kind === 'rag', answerButton = $('knowledge-answer');
    if (searchButton.disabled) return;
    const model = generated && profiles.find(item => item.enabled && item.id === ragModel.value);
    if (generated && !model) { searchStatus('请先在模型服务中启用回答模型。'); return; }
    if (generated && !confirm(`本轮可向「${model.name}」发送问题与命中的资料片段。继续生成回答？`)) return;
    searchButton.disabled = answerButton.disabled = ragButton.disabled = true;
    const key = identity(), request = ++searchRequest, filters = searchFilters(), signature = JSON.stringify(filters);
    const current = () => key === identity() && request === searchRequest;
    const label = answer ? '汇总证据' : generated ? '检索并生成回答' : '检索';
    searchStatus(`正在${label}…`);
    window.DesktopLibrary?.searchLoading(label);
    try {
      const record = Boolean(profile) && kind === 'search';
      const body = generated ? {...filters, model_id: model.id, send_to_model: true} : record ? {...filters, record} : filters;
      const data = await kbApi('knowledge/' + kind, 'POST', body);
      if (current()) {
        if (signature === JSON.stringify(searchFilters())) {
          searchStatus('');
          if (answer) {
            clearResults('已汇总当前查询的证据。');
            renderAnswer($('knowledge-answer-result'), data);
          } else {
            renderRecall(data, () => current() && signature === JSON.stringify(searchFilters()));
            if (generated && ragModel.value === model.id) renderGenerated(data);
          }
        } else window.DesktopLibrary?.searchDiscarded();
      }
      if (record && key === identity()) await loadHistory(1);
    } catch (error) {
      if (current()) {
        searchStatus(`读取失败 · ${error.message}`);
        window.DesktopLibrary?.searchError(error.message);
      }
    } finally { searchButton.disabled = answerButton.disabled = ragButton.disabled = false; }
  }
  searchForm.onsubmit = safe(event => {
    event.preventDefault();
    return runRecall();
  });
  $('knowledge-answer').onclick = safe(() => runRecall('answer'));
  ragButton.onclick = safe(() => runRecall('rag'));
  $('knowledge-rebuild').onclick = safe(async () => {
    if (!confirm('按已保存的配置重建索引？启用远程 Embedding 时会发送资料并可能计费，失败时保留旧索引。')) return;
    const button = $('knowledge-rebuild'); button.disabled = true;
    try { await kbApi('knowledge/rebuild', 'POST', {}); notice('索引重建完成。'); await configs(); } finally { button.disabled = false; }
  });
  return {init, load, reset, identityReset, scope: () => scope, taskScope: () => taskScopeField.value,
    taskLibraryName: () => taskLibraryField.selectedOptions[0]?.textContent || LIBRARY_DEFAULTS.name,
    restore, selection, validateTaskSelection, evidence, renderEvidence, renderCitation, taskReference, outcomeText,
    sourceLocation, open:openDocuments, close(){leaveDocumentLink();closeDetail();}, openLinkedDocument, closeLinkedDocument,
    add:() => goCreate(true), processing: safe(() => openTab('processing'))};
})();
