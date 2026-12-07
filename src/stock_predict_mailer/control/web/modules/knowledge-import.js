/* The import surface retains each source draft and follows real document receipts. */
window.KnowledgeImport = (() => {
  const sources=[['upload','▤','导入已有文本'],['notion','▣','同步自 Notion 内容'],['web','◎','同步自 Web 站点']];
  const tools=[['jina','Jina Reader'],['firecrawl','Firecrawl'],['watercrawl','WaterCrawl']];
  const names={notion:'Notion',...Object.fromEntries(tools)};
  const availability={connected:'已配置',unconfigured:'未配置',failed:'连接失败',unavailable:'暂未接入'};
  const statuses={pending:'等待处理',processing:'处理中',review:'待审阅',ready:'可检索',failed:'处理失败',
    rejected:'已拒绝',deleting:'等待删除',unavailable:'文档不可用'};
  const defaults={formats:['.pdf','.docx','.pptx','.txt','.md','.html','.htm','.csv','.tsv','.xlsx','.json'],
    max_files:5,max_file_bytes:10*1024*1024,chunk_size:1600};
  const drafts=new Map();
  let active, host, timer;
  const mk=(tag,cls)=>Object.assign(document.createElement(tag),{className:cls||''});
  const id=()=>crypto.randomUUID().replaceAll('-','');
  const storage=(context,suffix)=>'knowledge.import.'+context.knowledgeScope+'.'+suffix;
  const scopeKey=context=>context.knowledgeScope==='private'?context.key:'local';
  const draftKey=(context,slot)=>context.workspace+'.'+storage(context,slot);
  function read(context,slot){
    if(context.knowledgeScope!=='private')return AnalysisMode.read(storage(context,slot),'shared');
    try{return JSON.parse(sessionStorage.getItem(draftKey(context,slot)));}catch(_){return null;}
  }
  function write(context,slot,value){
    if(context.knowledgeScope!=='private')return AnalysisMode.write(storage(context,slot),value,'shared');
    try{
      const key=draftKey(context,slot);
      if(value===null)sessionStorage.removeItem(key);
      else sessionStorage.setItem(key,JSON.stringify(value));
    }catch(_){/* Storage is optional. */}
  }
  const visible=draft=>active===draft&&!host.hidden&&document.body.dataset.view==='knowledge';
  const current=draft=>job(draft);
  function job(draft, source=draft.source==='web'?draft.tool:draft.source){
    return draft.jobs[source] ||= {source,step:1,items:[],selected:{},size:draft.rules?.chunk_size||1600};
  }
  function persist(draft){
    const context=draft.bridge.context;
    if(context.workspace!==AnalysisMode.workspaceId())return;
    const {source,tool,jobs,target,library,name,description}=draft;
    const plain=Object.fromEntries(Object.entries(jobs).map(([key,value])=>{
      const {step,items,selected,size,query,addresses,topicTags,segmentation,previewKey,history=[]}=value;
      return [key,{source:key,step,selected,size,query,addresses,topicTags,segmentation,previewKey,
        items:items.map(({file,segments,pollError,...item})=>item),
        history:history.map(({pollError,...item})=>item)}];
    }));
    const value={source,tool,jobs:plain,target,library,name,description};
    if(drafts.get(draftKey(context,draft.slot))===draft)write(context,draft.slot,value);
    if(!draft.existing&&target){
      const slot='library.'+target+'.'+scopeKey(context), key=draftKey(context,slot);
      if(!drafts.has(key))drafts.set(key,draft);
      if(drafts.get(key)===draft)write(context,slot,value);
    }
  }
  function call(draft,path,method='GET',body,library=draft.target||draft.library){
    return api('knowledge/'+path,method,body,undefined,{...draft.bridge.context,knowledgeLibrary:library});
  }
  function button(label,fn,primary=false,id=''){
    const control=mk('button',primary?'btn primary':'btn');
    control.type='button';control.textContent=label;
    if(id)control.id=id;
    control.onclick=fn;return control;
  }
  function label(host,caption,control){
    const field=text(host,'label','','field');text(field,'span',caption);field.append(control);return control;
  }
  function same(draft,entry){return visible(draft)&&current(draft)===entry;}
  function message(draft,entry,value){
    entry.message=value;
    if(same(draft,entry))render();
  }
  function refreshView(draft,entry){
    persist(draft);if(same(draft,entry))render();
  }
  async function ensureTarget(draft){
    if(draft.target)return draft.target;
    if(!draft.name.trim())throw Error('请先填写知识库名称。');
    if(!draft.creation){
      draft.creation=call(draft,'libraries','POST',{id:draft.library,name:draft.name.trim(),description:draft.description},'default')
        .then(value=>{draft.target=value.id;draft.name=value.name;persist(draft);return value.id;})
        .finally(()=>{draft.creation=null;});
    }
    return draft.creation;
  }
  function settings(draft){
    if(draft.reading)return draft.reading;
    const library=draft.target||'default';
    draft.reading=Promise.allSettled([call(draft,'import/options','GET',undefined,library),call(draft,'sources')])
      .then(([rules,connections])=>{
        if(rules.status==='fulfilled'&&(draft.target||'default')===library){
          draft.rules=rules.value;
          draft.settingsError='';
        }
        else if(rules.status==='rejected')draft.settingsError=rules.reason.message;
        if(connections.status==='fulfilled'){
          draft.connections=Object.fromEntries(connections.value.items.map(item=>[item.id,item]));
          draft.connectionError='';
        }else draft.connectionError=connections.reason.message;
        if (visible(draft) && !current(draft).configuring) {
          const index = host.querySelector('.knowledge-segment-index');
          if (current(draft).step === 2 && index) renderIndexStatus(index, draft);
          else render();
        }
      }).finally(()=>{draft.reading=null;});
    return draft.reading;
  }
  function open(container,bridge){
    host=container;
    const library=bridge.context.knowledgeLibrary;
    const slot=(bridge.existing?'library.'+library:'new')+'.'+scopeKey(bridge.context);
    const key=draftKey(bridge.context,slot);
    let saved=read(bridge.context,slot)||{};
    let draft=drafts.get(key);
    if(!bridge.existing&&!bridge.resume&&(draft?.target||saved.target)){saved={};draft=null;}
    if(!draft){
      draft={slot, existing:bridge.existing,library:bridge.existing?library:id(),target:bridge.existing?library:'',
        name:bridge.existing?bridge.name:'',description:'',source:'upload',tool:'jina',jobs:{},...saved};
      for(const entry of Object.values(draft.jobs)){
        for(const item of entry.items){
          if(item.status==='sending'||entry.source==='upload'&&item.status==='candidate'){
            item.status='submit_failed';item.error=item.preview?'上次提交尚未确认，可以重试。':'请重新选择原文件以继续。';
          }
        }
        if(entry.step===2&&!entry.items.some(item=>item.status==='candidate'))entry.step=1;
      }
      drafts.set(key,draft);
    }
    draft.bridge=bridge;active=draft;
    write(bridge.context,'open',{existing:bridge.existing,library,key:scopeKey(bridge.context)});
    persist(draft);render();settings(draft);schedule();
  }
  function shouldResume(context){
    const record=read(context,'open');
    return record?.key===scopeKey(context)?record:null;
  }
  function leave(){
    if(active){
      const context=active.bridge.context;
      write(context,'open',null);
      persist(active);
    }
    active=null;clearTimeout(timer);
  }
  function choose(draft,source){
    draft.source=source;persist(draft);render();schedule();
  }
  function renderIndexStatus(index, draft) {
    index.replaceChildren();
    const ready = draft.rules?.index_state === 'ready';
    const name = {ready:'关键词与向量', disabled:'关键词', unbuilt:'向量索引待建立',
      config_changed:'向量配置待重建'}[draft.rules?.index_state];
    if (name) {
      const policy = draft.rules.retrieval === 'lexical' ? '关键词检索'
        : ready || draft.rules.embeddings_required ? '自动混合检索' : '自动使用关键词';
      text(index, 'p', [name, draft.rules.embedding_model, policy, 'Top K ' + draft.rules.top_k].filter(Boolean).join(' · '));
      text(index, 'p', draft.rules.embeddings_required ? '每个分段完成向量化后才发布。索引由知识库设置管理。'
        : '索引和默认召回参数由知识库设置管理。', 'hint');
    } else text(index, 'p', draft.settingsError || '正在读取知识库设置…', 'hint');
    if (draft.settingsError) index.append(button('重试读取设置', () => settings(draft)));
  }
  function settingsPanel(draft, entry, main) {
    const layout = mk('div', 'knowledge-segment-layout'); main.append(layout);
    const form = mk('form', 'knowledge-segment-form'), side = mk('section', 'knowledge-segment-preview');
    form.id = 'knowledge-segment-form';
    side.setAttribute('aria-label', '分段预览'); layout.append(form, side);
    const defaultsForSize = size => ({mode:'general', separator:'', overlap:Math.min(160, Math.floor(size / 10)),
      normalize_space:false, remove_contacts:false, parent_size:3200, parent_separator:'\n\n'});

    const group = (legend, hint) => {
      const box = mk('fieldset', 'knowledge-segment-group'); form.append(box);
      text(box, 'legend', legend);
      if (hint) text(box, 'p', hint, 'hint');
      return box;
    };
    const split = group('分段规则', '保留文件的来源定位。结构化表格按原有行和字段处理。');
    const modes = mk('div', 'knowledge-segment-modes'); split.append(modes);
    const modeOptions = [['general','通用分段','按结构和长度切分，直接检索分段。'],
      ['parent_child','父子分段','检索子块，展开父块阅读上下文。']];
    for (const [value, title, help] of modeOptions) {
      const card = mk('label', 'knowledge-segment-mode'); modes.append(card);
      const radio = mk('input'); radio.type = 'radio'; radio.name = 'segment-mode'; radio.value = value;
      card.append(radio);
      const caption = text(card, 'span', '');
      text(caption, 'strong', title); text(caption, 'small', help);
    }
    const parent = mk('div', 'knowledge-segment-fields'); split.append(parent);
    const children = mk('div', 'knowledge-segment-fields'); split.append(children);
    const limit = (host, title, min, max) => {
      const field = mk('input'); field.type = 'number'; field.min = min; field.max = max; field.required = true;
      return label(host, title, field);
    };
    const separatorOptions = mk('datalist'); separatorOptions.id = 'knowledge-separators';
    form.append(separatorOptions);
    for (const [value, caption] of [['\\n','换行'],['\\n\\n','空行'],['。','句号'],['；','分号']])
      separatorOptions.append(new Option(caption, value));
    const separator = (host, title) => {
      const field = mk('input'); field.maxLength = 48;
      field.setAttribute('list', separatorOptions.id);
      field.placeholder = '留空自动 · \\n 表示换行';
      return label(host, title, field);
    };
    const decodeSeparator = field => field.value.replaceAll('\\n','\n').replaceAll('\\t','\t');
    const encodeSeparator = value => value.replaceAll('\n','\\n').replaceAll('\t','\\t');
    const parentSeparator = separator(parent, '父块分隔符');
    const parentSize = limit(parent, '父块最大长度（字符）', 400, 4000);
    const childSeparator = separator(children, '分段分隔符');
    const size = limit(children, '分段最大长度（字符）', 400, 4000);
    const overlap = limit(children, '相邻分段重叠（字符）', 0, 400);
    const cleaning = group('文本清洗');
    const check = title => {
      const input = mk('input'); input.type = 'checkbox';
      const field = text(cleaning, 'label', '', 'check');
      field.append(input, document.createTextNode(title));
      return input;
    };
    const whitespace = check('将连续空白折叠为单个空格');
    const contacts = check('从检索文本移除网址和电子邮件地址');
    const tagsBox = group('主题标签', '标签随本批资料保存，可在召回测试中筛选。');
    const topics = mk('input'); topics.maxLength = 1000; topics.placeholder = '例如：财报、供应链';
    label(tagsBox, '主题标签（可选，逗号分隔）', topics);
    const tagList = text(tagsBox, 'p', '', 'knowledge-segment-tags hint');
    const index = mk('div', 'knowledge-segment-index');
    group('目标知识库检索').append(index); renderIndexStatus(index, draft);
    const candidates = entry.items.filter(item => item.status === 'candidate');
    const companiesBox = group('公司标签', '按资料填写公司全称。一行一个，也可用顿号分隔。');
    for (const item of candidates) {
      const field = mk('textarea'); field.rows = 2; field.maxLength = 4100;
      field.value = item.companyTags || '';
      field.placeholder = '可选';
      label(companiesBox, item.name, field);
      field.oninput = () => {
        item.companyTags = field.value;
        field.setCustomValidity(invalidLabels(companyLabels(field.value)) ? '最多 40 个公司，每个不超过 100 个字符。' : '');
        persist(draft);
      };
    }

    text(side, 'h3', '分段预览');
    const fileSelect = mk('select'); label(side, '预览来源', fileSelect);
    for (const item of candidates) fileSelect.add(new Option(item.name, item.key));
    fileSelect.value = candidates.some(item => item.key === entry.previewKey) ? entry.previewKey : candidates[0]?.key || '';
    fileSelect.disabled = candidates.length < 2;
    const status = text(side, 'p', '', 'hint'); status.setAttribute('role', 'status');
    const result = mk('div', 'knowledge-segment-results'); side.append(result);
    if (entry.items.some(item => item.status !== 'candidate')) {
      const issues = mk('details'); side.append(issues);
      text(issues, 'summary', '查看其他资料状态');
      listItems(draft, entry, issues, entry.items.filter(item => item.status !== 'candidate'));
    }

    const actions = mk('div','actions knowledge-segment-actions'); layout.append(actions);
    const back = button('返回数据源', () => { entry.step = 1; refreshView(draft, entry); });
    const previewButton = button('查看分段预览', renderPreview);
    const reset = button('重置分段规则', () => {
      entry.size = draft.rules?.chunk_size || 1600;
      entry.segmentation = null;
      loadFields(); invalidate();
    });
    const start = mk('button', 'btn primary'); start.type = 'submit'; start.textContent = '开始导入';
    start.setAttribute('form', form.id);
    actions.append(back, reset, previewButton, start);
    start.disabled = candidates.length === 0;

    let revision = 0;
    const selected = () => candidates.find(item => item.key === fileSelect.value);
    const available = item => item?.preview || item?.file?.size <= (draft.rules?.preview_max_bytes || 512 * 1024);
    function loadFields() {
      const value = {...defaultsForSize(entry.size), ...entry.segmentation};
      form.elements['segment-mode'].value = value.mode;
      size.value = entry.size; overlap.value = value.overlap; childSeparator.value = encodeSeparator(value.separator);
      parentSize.value = value.parent_size; parentSeparator.value = encodeSeparator(value.parent_separator);
      whitespace.checked = value.normalize_space; contacts.checked = value.remove_contacts;
      topics.value = entry.topicTags || '';
      parent.hidden = value.mode !== 'parent_child'; parentSize.disabled = parentSeparator.disabled = parent.hidden;
      setBounds();
      updateTags();
    }
    function updateTags() { tagList.textContent = topicTags(topics.value).join(' · '); }
    function setBounds() {
      overlap.max = Math.min(400, Math.floor(size.valueAsNumber / 2) || 0);
      parentSize.min = Math.max(400, size.valueAsNumber || 0);
    }
    function captureRules() {
      const mode = form.elements['segment-mode'].value;
      parent.hidden = mode !== 'parent_child'; parentSize.disabled = parentSeparator.disabled = parent.hidden;
      setBounds();
      const boundary = decodeSeparator(childSeparator), parentBoundary = decodeSeparator(parentSeparator);
      childSeparator.setCustomValidity([...boundary].length > 24 ? '分隔符最多 24 个字符' : '');
      parentSeparator.setCustomValidity([...parentBoundary].length > 24 ? '分隔符最多 24 个字符' : '');
      entry.size = size.valueAsNumber || '';
      entry.segmentation = {mode, separator:boundary, overlap:overlap.valueAsNumber,
        parent_size:parentSize.valueAsNumber || 3200, parent_separator:parentBoundary,
        normalize_space:whitespace.checked, remove_contacts:contacts.checked};
      entry.topicTags = topics.value;
      updateTags();
    }
    function invalidate() {
      revision++; result.replaceChildren();
      previewButton.disabled = !available(selected());
      status.textContent = !selected() ? '暂无可预览的资料。' : previewButton.disabled
        ? '此文件超过 512 KiB，入库后可查看实际分段。' : '选择「查看分段预览」试跑当前规则。';
      persist(draft);
    }
    form.oninput = event => {
      if (companiesBox.contains(event.target)) return;
      captureRules();
      if (event.target === topics) persist(draft);
      else invalidate();
    };
    fileSelect.onchange = () => { entry.previewKey = fileSelect.value; invalidate(); };
    form.onsubmit = event => {
      event.preventDefault();
      captureRules(); submit(draft, entry);
    };

    async function renderPreview() {
      if (!form.reportValidity()) return;
      const item = selected(), request = ++revision;
      const options = {chunk_size:entry.size, segmentation:entry.segmentation, detailed:true};
      previewButton.disabled = true; status.textContent = '正在解析并切分…'; result.replaceChildren();
      if (matchMedia('(max-width: 900px)').matches) side.scrollIntoView({block:'start'});
      const currentRequest = () => request === revision && form.isConnected && same(draft, entry) && entry.step === 2;
      try {
        const body = item.preview ? {id:item.preview} : {filename:item.name, data:await fileData(item.file)};
        const library = draft.target || (item.preview ? draft.library : 'default');
        const data = await call(draft, 'import/segments', 'POST', {...body, ...options}, library);
        if (!currentRequest()) return;
        status.textContent = data.count ? '共 ' + data.count + ' 段' + (data.items.length < data.count
          ? ' · 显示前 ' + data.items.length + ' 段' : '') : '当前规则未生成可索引的分段。';
        for (const [index, chunk] of data.items.entries()) {
          const card = mk('article','knowledge-segment-result'); result.append(card);
          text(card,'strong','分段 ' + (index + 1) + ' · ' + [...chunk.text].length + ' 字符');
          text(card,'small',KnowledgeUI.sourceLocation(chunk.location),'hint');
          text(card,'p',chunk.text,'source-text');
          if (chunk.parent_context) {
            const detail = text(card,'details','');
            text(detail,'summary','父块上下文'); text(detail,'p',chunk.parent_context,'source-text');
          }
        }
        for (const warning of data.warnings) text(result,'p',warning,'hint');
      } catch (error) {
        if (currentRequest()) status.textContent = error.message + '。可更改规则后重试。';
      } finally {
        if (currentRequest()) previewButton.disabled = false;
      }
    }
    loadFields(); invalidate();
  }
  async function fileData(file) {
    let data = '';
    const bytes = new Uint8Array(await file.arrayBuffer());
    for (let offset = 0; offset < bytes.length; offset += 8192)
      data += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    return btoa(data);
  }
  const topicTags = value => [...new Set(value.split(/[，,、]/).map(tag => tag.trim()).filter(Boolean))];
  const companyLabels = value => [...new Set(value.split(/[\r\n、，]/).map(tag => tag.trim()).filter(Boolean))];
  const invalidLabels = values => values.length > 40 || values.some(value => [...value].length > 100);

  function filesPanel(draft,entry,main){
    const rules=draft.rules||defaults;
    const file=mk('input');file.type='file';file.accept=rules.formats.join(',');file.multiple=true;
    file.hidden=true;file.id='knowledge-create-file';
    const drop=mk('div','knowledge-dropzone');main.append(drop);
    drop.append(button('选择文件',()=>file.click(),true,'knowledge-upload-from-create'),file);
    text(drop,'p',`也可拖放文件。支持 ${rules.formats.join('、')}，每次最多 ${rules.max_files} 个，每个不超过 ${rules.max_file_bytes/1024/1024} MiB。`,'hint');
    text(drop,'p','选择文件后先核对分段与标签，点击「开始导入」才会提交。','hint');
    file.onchange=()=>selectFiles(draft,entry,[...file.files]);
    for(const event of ['dragover','dragleave','drop'])drop.addEventListener(event,value=>{
      value.preventDefault();drop.classList.toggle('is-dragging',event==='dragover');
      if(event==='drop')selectFiles(draft,entry,[...value.dataTransfer.files]);
    });
    if(entry.items.length)listItems(draft,entry,main);
    if(entry.items.some(item=>item.status==='candidate'))
      main.append(button('继续分段与标签',()=>{entry.step=2;refreshView(draft,entry);},true));
    if(entry.items.some(item=>item.doc))
      main.append(button('查看处理结果',()=>{entry.step=3;refreshView(draft,entry);schedule();}));
  }
  function selectFiles(draft,entry,files){
    if(!files.length||entry.busy)return;
    if(!draft.target&&!draft.name.trim())return message(draft,entry,'请先填写知识库名称。');
    const rules=draft.rules||defaults;
    const metadata={available_date:localInput(new Date()).slice(0,10)};
    const items=files.slice(0,rules.max_files).map(file=>{
      let error;
      if(!file.size)error='文件为空';
      else if(file.size>rules.max_file_bytes)error='文件体积超过上限';
      else if(!rules.formats.some(ext=>file.name.toLowerCase().endsWith(ext)))error='文件格式不支持';
      return {key:id(),name:file.name,file,metadata,status:error?'invalid':'candidate',error};
    });
    keepPrevious(entry);
    entry.items=items;
    entry.previewKey = '';
    entry.message=files.length>rules.max_files?`本批只接收前 ${rules.max_files} 个文件，请另开一批处理其余文件。`:'';
    entry.step=items.some(item=>item.status==='candidate')?2:1;
    refreshView(draft,entry);
  }
  function connectionPanel(draft,entry,main){
    const connection=draft.connections?.[entry.source];
    const state=connection?.state;
    const panel=mk('section','knowledge-source-panel');main.append(panel);
    if(!connection){
      text(panel,'h3',draft.connectionError?'来源状态暂未读取':'正在读取来源状态');
      if(draft.connectionError){text(panel,'p',draft.connectionError,'error-text');panel.append(button('重试读取',()=>settings(draft)));}
      return false;
    }
    const name=names[entry.source];
    text(panel,'h3',name+' '+(entry.source==='notion'?{connected:'已绑定',unconfigured:'未绑定'}[state]||availability[state]:availability[state]));
    if(connection.tested_at)text(panel,'p',[connection.workspace,'连接测试 '+fmt(connection.tested_at)].filter(Boolean).join(' · '),'hint');
    if(connection.error)text(panel,'p',connection.error,'error-text');
    if(state==='unavailable'){
      text(panel,'p','当前控制台尚无该工具的读取适配器。可选择 Jina Reader。','hint');return false;
    }
    if(!entry.configuring){
      if(state!=='connected')text(panel,'p',entry.source==='notion'?'使用官方内部集成令牌，先在 Notion 中向集成共享要导入的页面。':'保存并测试 Reader API Key 后可预览公开网页。','hint');
      panel.append(button(state==='connected'?'更换凭据':entry.source==='notion'?'去绑定':'配置工具',()=>{
        entry.configuring=true;render();
      },state!=='connected'));
      if(state==='connected'||state==='failed')panel.append(button(entry.source==='notion'?'解除绑定':'清除配置',async()=>{
        try{
          await call(draft,'sources/'+entry.source,'DELETE');
          keepPrevious(entry);entry.pages=[];entry.selected={};entry.items=[];
          await settings(draft);
        }
        catch(error){message(draft,entry,error.message);}
      }));
      return state==='connected';
    }
    const secret=mk('input');secret.type='password';secret.autocomplete='new-password';
    secret.placeholder=entry.source==='notion'?'粘贴内部集成令牌':'粘贴 Reader API Key';
    label(panel,entry.source==='notion'?'Notion 集成令牌':'Reader API Key',secret);
    const actions=mk('div','actions mt-12');panel.append(actions);
    if(entry.source==='notion'){
      const guide=text(panel,'a','管理 Notion 内部集成','hint');
      guide.href='https://www.notion.so/my-integrations';guide.target='_blank';guide.rel='noopener noreferrer';
    }
    const cancel=button('取消配置',()=>{entry.configuring=false;entry.message='配置已取消，表单内容已保留。';render();});
    actions.append(cancel,button('保存并测试',async event=>{
      if(!secret.value.trim()){secret.focus();return;}
      const control=event.currentTarget;control.disabled=cancel.disabled=true;
      const status=text(panel,'p','正在测试连接…','hint');
      try{
        await call(draft,'sources/'+entry.source,'PUT',{token:secret.value.trim()});
        entry.configuring=false;entry.message='连接测试通过。';entry.pages=null;
        await settings(draft);
      }catch(error){
        entry.message=error.message;status.textContent=error.message;status.className='error-text';
      }finally{secret.value='';control.disabled=cancel.disabled=false;}
    },true));
    return false;
  }
  async function findPages(draft,entry,append=false){
    const request=entry.searchRequest=(entry.searchRequest||0)+1;
    entry.searching=true;entry.error='';
    try{
      const value=await call(draft,'sources/notion/pages','POST',{q:entry.query||'',cursor:append?entry.cursor:null});
      if(request!==entry.searchRequest)return;
      const pages=new Map((append?entry.pages:[]).map(item=>[item.id,item]));
      for(const item of value.items)pages.set(item.id,item);
      entry.pages=[...pages.values()];entry.cursor=value.next_cursor;
    }catch(error){
      if(request===entry.searchRequest){entry.error=error.message;await settings(draft);}
    }finally{
      if(request===entry.searchRequest){entry.searching=false;if(same(draft,entry)&&entry.step===1)render();}
    }
  }
  function notionPages(draft,entry,main){
    const query=mk('input');query.type='search';query.placeholder='按页面标题搜索';query.value=entry.query||'';query.maxLength=100;
    label(main,'选择共享给集成的页面',query);
    query.oninput=()=>{entry.query=query.value;persist(draft);};
    main.append(button('搜索页面',()=>findPages(draft,entry)));
    if(entry.error)text(main,'p',entry.error,'error-text');
    if(!entry.pages&&!entry.searching&&!entry.error)queueMicrotask(()=>findPages(draft,entry));
    if(entry.searching)text(main,'p','正在读取页面…','hint');
    if(entry.pages&&!entry.pages.length)text(main,'p','暂无匹配页面。请核对共享权限或搜索词。','hint');
    const list=mk('div','knowledge-source-pages');main.append(list);
    const selected=Object.values(entry.selected);
    const caption=text(main,'p',`已选 ${selected.length} 个页面`,'hint');
    const next=button('读取所选页面',()=>preview(draft,entry,Object.keys(entry.selected)),true);
    next.disabled=!selected.length||entry.busy;
    for(const page of new Map([...selected,...(entry.pages||[])].map(item=>[item.id,item])).values()){
      const row=text(list,'label','','check'), check=mk('input');
      check.type='checkbox';check.checked=Boolean(entry.selected[page.id]);row.append(check,document.createTextNode(page.title));
      check.onchange=()=>{
        if(check.checked&&Object.keys(entry.selected).length>=defaults.max_files){
          check.checked=false;caption.textContent='每批最多选择 5 个页面。';return;
        }
        if(check.checked)entry.selected[page.id]=page;else delete entry.selected[page.id];
        next.disabled=!Object.keys(entry.selected).length||entry.busy;
        caption.textContent=`已选 ${Object.keys(entry.selected).length} 个页面`;persist(draft);
      };
    }
    if(entry.cursor)main.append(button('加载更多页面',()=>findPages(draft,entry,true)));
    main.append(next);
  }
  function webPanel(draft,entry,main){
    const field=mk('textarea');field.rows=3;field.value=entry.addresses||'';field.placeholder='https://example.com/report';
    label(main,'公开网页地址（每行一个，最多 5 个）',field);
    field.oninput=()=>{entry.addresses=field.value;persist(draft);};
    const read=button('读取网页预览',()=>preview(draft,entry,lines(field.value)),true);
    read.disabled=Boolean(entry.busy);main.append(read);
  }
  async function preview(draft,entry,inputs,retry=false){
    if(entry.busy)return;
    if(!inputs.length||inputs.length>defaults.max_files)return message(draft,entry,'请提供 1 至 5 条来源。');
    if(!draft.target&&!draft.name.trim())return message(draft,entry,'请先填写知识库名称。');
    entry.busy=true;message(draft,entry,'正在读取来源，请稍候。');
    try{
      const response=await call(draft,'sources/'+entry.source+'/preview','POST',{items:inputs},draft.target||draft.library);
      const items=response.items.map(item=>({key:id(),input:item.input,name:item.title||entry.selected[item.input]?.title||item.input,
        preview:item.id,url:item.url,excerpt:item.excerpt,status:item.error?'preview_failed':'candidate',error:item.error}));
      if(retry){
        entry.items=entry.items.map(item=>item.status==='preview_failed'?items.find(newItem=>newItem.input===item.input)||item:item);
      }else {
        keepPrevious(entry);
        entry.items=items;
      }
      entry.step=1;
      entry.message=items.some(item=>item.error)?'部分来源读取失败，可重试失败项。':'已读取来源，请核对预览。';
      if(response.items.some(item=>item.code==='SOURCE_AUTH'))await settings(draft);
    }catch(error){entry.message=error.message;}
    finally{entry.busy=false;refreshView(draft,entry);}
  }
  function keepPrevious(entry){
    const receipts=entry.items.filter(item=>item.doc||item.error)
      .map(({file,segments,excerpt,preview,...item})=>item);
    if(receipts.length)entry.history=[...receipts,...(entry.history||[])].slice(0,20);
  }
  async function submit(draft,entry,one=null){
    if(entry.busy)return;
    const candidates=one?[one]:entry.items.filter(item=>item.status==='candidate');
    if(!candidates.length){message(draft,entry,'请先选择可导入的资料。');return;}
    const tags=topicTags(entry.topicTags||'');
    if(tags.length>40||tags.some(value=>value.length>100))
      return message(draft,entry,'最多添加 40 个主题标签，每个不超过 100 个字符。');
    const invalid = candidates.find(item => invalidLabels(companyLabels(item.companyTags || '')));
    if (invalid) return message(draft,entry,`${invalid.name} 最多填写 40 个公司标签，每个不超过 100 个字符。`);
    if(entry.source!=='upload')entry.message='';
    entry.busy=true;entry.step=3;refreshView(draft,entry);
    try{
      const target=await ensureTarget(draft);
      for(const item of candidates){
        item.status='sending';item.error='';refreshView(draft,entry);
        const companies = companyLabels(item.companyTags || '');
        try{
          const result=item.preview
            ? await call(draft,'import/submit','POST',{id:item.preview,chunk_size:entry.size,topics:tags,companies,segmentation:entry.segmentation})
            : await draft.bridge.upload(item.file,{context:{...draft.bridge.context,knowledgeLibrary:target},chunkSize:entry.size,
              segmentation:entry.segmentation, metadata:{...item.metadata,topics:tags,companies}});
          item.doc=result.id;item.status=result.status;item.error=result.error_message;
        }catch(error){item.status='submit_failed';item.error=error.message;}
        refreshView(draft,entry);
      }
      if(visible(draft))await draft.bridge.refresh(target);
    }catch(error){
      entry.step=1;entry.message=error.message;
    }finally{
      entry.busy=false;refreshView(draft,entry);schedule();
    }
  }
  function listItems(draft,entry,main,items=entry.items){
    const list=mk('div','knowledge-import-list');main.append(list);
    for(const item of items){
      const row=mk('article','knowledge-import-row');list.append(row);
      text(row,'strong',item.name);
      text(row,'span',statuses[item.status]||({candidate:'待确认',sending:'正在提交',invalid:'无效文件',
        preview_failed:'读取失败',submit_failed:'提交失败'})[item.status]||item.status,'tag');
      if(item.url)text(row,'p',item.url,'hint');
      if(item.error)text(row,'p',item.error,'error-text');
      if(item.status==='unavailable')text(row,'p','当前知识库找不到这份文档，或你已无权访问。可回到文档列表核对。','hint');
      if(item.pollError)text(row,'p','暂时无法读取这份文档的状态 · '+item.pollError+'。将自动重试。','error-text');
      if(item.excerpt&&entry.step!==3){
        const details=mk('details');row.append(details);
        text(details,'summary','正文预览');text(details,'p',item.excerpt,'source-text');
      }
      const actions=mk('div','actions');row.append(actions);
      if(item.doc&&item.status!=='unavailable'){
        actions.append(button('查看文档',()=>draft.bridge.viewDocument(draft.target,item.doc)));
        if(item.status==='ready')actions.append(button('召回测试',()=>draft.bridge.recall(draft.target)));
        if(item.status==='failed')actions.append(button('重试处理',async()=>{
          try{const result=await call(draft,'documents/'+item.doc+'/retry','POST',{});
            item.status=result.status;item.error=result.error_message;refreshView(draft,entry);schedule();}
          catch(error){message(draft,entry,error.message);}
        }));
      }
      if(items===entry.items&&item.status==='submit_failed'){
        if(item.file||item.preview)actions.append(button('重试提交',()=>submit(draft,entry,item)));
        else text(actions,'span','请选择原文件以重试。','hint');
      }
    }
    if(items===entry.items&&items.some(item=>item.status==='preview_failed'))main.append(button('重试读取失败项',()=>
      preview(draft,entry,entry.items.filter(item=>item.status==='preview_failed').map(item=>item.input),true)));
  }
  function previousImports(draft,entry,main){
    if(!entry.history?.length)return;
    const history=mk('details','knowledge-import-history');
    text(history,'summary',`近期导入 · ${entry.history.length} 条`);
    listItems(draft,entry,history,entry.history);
    main.append(history);
  }
  function schedule(){
    clearTimeout(timer);
    const draft=active;
    if(!draft||!visible(draft)||!draft.target)return;
    const items=Object.values(draft.jobs).flatMap(entry=>[...entry.items,...(entry.history||[])])
      .filter(item=>item.doc&&['pending','processing'].includes(item.status));
    if(!items.length)return;
    timer=setTimeout(async()=>{
      const responses=await Promise.allSettled([call(draft,'queue'),...items.map(item=>call(draft,'documents/'+item.doc))]);
      const [queue,...details]=responses;
      draft.worker=queue.status==='fulfilled'?queue.value.worker:null;
      draft.queueError=queue.status==='rejected'?queue.reason.message:'';
      let published=false;
      for(const [index,result]of details.entries()){
        const item=items[index];
        if(result.status==='fulfilled'){
          item.status=result.value.status;item.error=result.value.error_message;
          delete item.pollError;
          published ||= result.value.status==='ready';
        }else if(result.reason.status===404){
          item.status='unavailable';
          delete item.error;
          delete item.pollError;
        }else item.pollError=result.reason.message;
      }
      persist(draft);
      if(visible(draft)){if(current(draft).step===3)render();if(published)draft.bridge.refresh(draft.target);schedule();}
    },1800);
  }
  function resultPanel(draft,entry,main){
    text(main,'h2','处理结果');
    text(main,'p',draft.rules?.embeddings_required ? '文件依次解析、分段并生成向量，完成索引后才可检索。'
      : '文件接收后依次解析、分段、建立索引，显示「可检索」时即可用于召回。','hint');
    if(entry.items.some(item=>['pending','processing'].includes(item.status))){
      if(draft.queueError)text(main,'p','暂时无法读取处理队列 · '+draft.queueError+'。将自动重试。','error-text');
      else if(draft.worker&&!draft.worker.online){
        const note=text(main,'div','','note warn');
        text(note,'p','文件已保存，当前入库进程离线。使用启动控制台的同一配置启动入库进程，队列会自动继续。');
        text(note,'code','uv run stock-research-workbench --config config/local.toml runtime start knowledge_worker');
      } else if(draft.worker?.online)text(main,'p','入库进程在线，状态将自动更新。','hint');
    }
    listItems(draft,entry,main);
    const more=button('继续添加资料',()=>{entry.step=1;refreshView(draft,entry);});
    more.disabled=Boolean(entry.busy);main.append(more);
    if(draft.target)main.append(button('查看文档列表',()=>draft.bridge.viewDocument(draft.target),true));
    previousImports(draft,entry,main);
  }
  function render(){
    const draft=active;
    if(!draft||!visible(draft))return;
    const entry=job(draft), head=mk('div','knowledge-step-head'), main=mk('div','knowledge-create-body');
    host.replaceChildren(head,main);head.append(button('← 返回知识库',draft.bridge.back));
    const steps=mk('ol','knowledge-steps');steps.setAttribute('aria-label','导入步骤');head.append(steps);
    ['选择数据源','分段与标签','处理结果'].forEach((title,index)=>{
      const row=mk('li');steps.append(row);
      const control=button(title,()=>{entry.step=index+1;entry.configuring=false;refreshView(draft,entry);});
      control.disabled=entry.busy||index+1>=entry.step||index===1&&!entry.items.some(item=>item.status==='candidate');
      if(index+1===entry.step)control.setAttribute('aria-current','step');
      text(control,'span',String(index+1),'knowledge-step-number').setAttribute('aria-hidden','true');
      row.append(control);
    });
    text(main,'h1',draft.target?'添加资料':'创建知识库');
    if(draft.target)text(main,'p','目标知识库 · '+draft.name,'hint');
    else{
      const fields=mk('div','knowledge-create-target');main.append(fields);
      const name=mk('input');name.value=draft.name;name.maxLength=80;name.required=true;
      const description=mk('input');description.value=draft.description;description.maxLength=500;
      label(fields,'知识库名称',name);label(fields,'描述（可选）',description);
      name.oninput=()=>{draft.name=name.value;persist(draft);};
      description.oninput=()=>{draft.description=description.value;persist(draft);};
      fields.append(button('创建空知识库',async event=>{
        if(!name.reportValidity())return;
        const control=event.currentTarget;control.disabled=true;
        try{const target=await ensureTarget(draft);if(visible(draft))await draft.bridge.viewDocument(target);}
        catch(error){message(draft,entry,error.message);}
        finally{control.disabled=false;}
      }));
    }
    if(entry.message)text(main,'p',entry.message,'hint').setAttribute('role','status');
    if(entry.step===2){settingsPanel(draft,entry,main);return;}
    if(entry.step===3){resultPanel(draft,entry,main);return;}
    text(main,'h2','选择数据源');
    const options=mk('div','knowledge-source-options');options.setAttribute('role','group');options.setAttribute('aria-label','资料来源');main.append(options);
    for(const [key,icon,title]of sources){
      const control=button('',()=>choose(draft,key));
      control.dataset.knowledgeSource=key;control.classList.toggle('selected',draft.source===key);
      control.setAttribute('aria-pressed',String(draft.source===key));
      text(control,'span',icon,'knowledge-source-mark').setAttribute('aria-hidden','true');
      text(control,'span',title);options.append(control);
    }
    options.onkeydown=event=>{
      const keys=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'];
      if(!keys.includes(event.key))return;
      event.preventDefault();
      const index=sources.findIndex(([key])=>key===draft.source);
      const next=sources[(index+(keys.indexOf(event.key)%2?1:2))%3][0];
      choose(draft,next);host.querySelector('[data-knowledge-source="'+next+'"]')?.focus();
    };
    if(draft.source==='upload'){filesPanel(draft,entry,main);previousImports(draft,entry,main);return;}
    if(draft.source==='web'){
      const group=mk('div','actions knowledge-web-tools');group.setAttribute('role','group');group.setAttribute('aria-label','网页读取工具');
      main.append(group);
      for(const [key,title]of tools){
        const status=draft.connections?.[key]?.state;
        const choice=button(title+(status?' · '+availability[status]:''),()=>{draft.tool=key;persist(draft);render();});
        choice.setAttribute('aria-pressed',String(draft.tool===key));group.append(choice);
      }
    }
    if(!connectionPanel(draft,entry,main)){previousImports(draft,entry,main);return;}
    if(draft.source==='notion')notionPages(draft,entry,main);else webPanel(draft,entry,main);
    if(entry.items.length)listItems(draft,entry,main);
    if(entry.items.some(item=>item.status==='candidate'))
      main.append(button('下一步',()=>{entry.step=2;refreshView(draft,entry);},true));
    if(entry.items.some(item=>item.doc))
      main.append(button('查看处理结果',()=>{entry.step=3;refreshView(draft,entry);schedule();}));
    previousImports(draft,entry,main);
  }
  return {open,leave,shouldResume,fileData,companyLabels,invalidLabels};
})();
