/* Composer tools use existing model, execution and mail authorization contracts. */
function matchesExpert(expert, query) {
  const normalize = value => value.normalize('NFKC').toLowerCase();
  const searchable = normalize([expert.name, expert.group, expert.description, ...(expert.aliases || []), ...(expert.tags || [])].join(' '));
  return normalize(query).trim().split(/\s+/).every(word => searchable.includes(word));
}

function renderExpertTags(host, tags) {
  if (!tags?.length) return;
  const list = text(host, 'span', '', 'expert-tags');
  for (const tag of tags) text(list, 'span', tag);
}

window.ComposerControls = (() => {
  const dock=$('analysis-composer'),toolbar=dock.querySelector('.analysis-composer-controls'),send=$('analysis-send'),message=$('conversation-message');
  const icons={plus:'M12 5v14M5 12h14',shield:'M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6ZM9 12l2 2 4-4',mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8',arrow:'M12 19V5m-6 6 6-6 6 6',stop:'M6 6h12v12H6Z',next:'m10 6 6 6-6 6',files:'M6 3h8l4 4v14H6zM14 3v5h4M9 13h6m-6 4h6',mode:'M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6',expert:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 20a8 6 0 0 1 16 0',skills:'M12 3v18M3 12h18M6 6l12 12M6 18 18 6',connectors:'m10 13 4-4m-7 1-3 3a4 4 0 0 0 6 6l3-3m-2-8 3-3a4 4 0 0 1 6 6l-3 3'};
  const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
  icons.bolt='M13 2 5 13h6l-1 9 9-12h-6z';
  icons.reset='M4 10a8 8 0 1 1 2 8M4 5v5h5';
  const button=(id,label,markup)=>{const b=document.createElement('button');b.id=id;b.type='button';b.className='composer-tool';b.setAttribute('aria-label',label);b.title=label;b.innerHTML=markup;return b;};
  const left=document.createElement('div'),right=document.createElement('div');left.className='composer-tools-left';right.className='composer-tools-right';
  const plus=$('analysis-data-open');plus.className='composer-tool composer-add';plus.onclick=null;
  const permission=button('composer-permission','操作权限',icon('shield')+'<span></span>');
  const expertButton=button('composer-expert','选择专家',icon('expert')+'<span></span>');
  const toolButton=button('composer-tools','本轮工具',icon('skills')+'<span>工具</span>');
  const effort=button('composer-effort','选择模型与推理强度','<span class="composer-priority-badge" hidden>'+icon('bolt')+'</span><span class="composer-model-name"></span><span class="composer-effort-label"></span>');
  const modelName=effort.querySelector('.composer-model-name'), effortLabel=effort.querySelector('.composer-effort-label');
  const priorityBadge=effort.querySelector('.composer-priority-badge');
  const options=document.createElement('div');options.className='composer-analysis-options';options.append(effort);
  const effortTip=text(options,'span','选择推理强度','composer-effort-tip');
  effortTip.id='composer-effort-tip';effortTip.setAttribute('role','tooltip');
  text(effortTip,'kbd','Ctrl+Shift+M');
  effort.removeAttribute('title');effort.setAttribute('aria-describedby',effortTip.id);
  effort.setAttribute('aria-keyshortcuts','Control+Shift+M');
  const voice=button('composer-voice','语音输入',icon('mic'));
  voice.setAttribute('aria-pressed','false');
  send.innerHTML=icon('arrow');send.className='composer-send';send.setAttribute('aria-label','发送消息');send.title='发送消息 · Enter';
  const cancel=$('task-cancel');cancel.innerHTML=icon('stop');cancel.className='composer-tool';cancel.setAttribute('aria-label','停止任务');cancel.title='停止任务';
  $('analysis-session-label').hidden=true;
  left.append(plus,permission,expertButton,toolButton);right.append(options,voice,cancel,send);toolbar.prepend(left);toolbar.append(right);
  let active=null,trigger=null,flushEffort=null,paintPriority=null,refreshExpertPreparation=null;
  let refreshToolPreview=null, cancelToolPreview=null;
  let prioritySupported=false, priorityChoice=null;
  const general={id:'general',name:'通用分析',group:'综合研究',description:'沿用标准预测解读、依据与风险提示',tags:['预测解读','风险提示']};
  let experts=[general];
  let selectedTools = [];
  let inheritedTools = false;
  const marketId = 'stock:daily_bars';
  const marketContextId = 'stock:market_context';
  let marketSelection, marketContextSelection;
  const marketTicker = () => {
    const subject = window.AnalysisInput?.currentPrediction()?.subject;
    return typeof subject === 'string' && /^(?:(?:sh|sz)[0-9]{6}|[0-9]{6}\.(?:sh|sz))$/i.test(subject)
      ? subject.toUpperCase() : '';
  };
  const marketSelected = () => Boolean(marketSelection && AnalysisMode.current(marketSelection) &&
    marketSelection.cid === $('conversation-id').value && marketSelection.expert === currentExpert().id &&
    marketSelection.ticker === marketTicker());
  const marketContextSelected = () => Boolean(marketContextSelection && AnalysisMode.current(marketContextSelection) &&
    marketContextSelection.cid === $('conversation-id').value && currentExpert().id === 'general' &&
    marketContextSelection.ticker === marketTicker());
  const toolConsent = id => id === marketId ? marketSelected() : id === marketContextId ? marketContextSelected() : true;
  const panel=document.createElement('div');panel.className='composer-popover';panel.hidden=true;panel.id='composer-popover';panel.setAttribute('role','dialog');dock.append(panel);
  const desktop=matchMedia('(min-width: 761px)');
  const useCategories=()=>desktop.matches&&!dock.classList.contains('desktop-canvas-composer');
  const levels=['light','medium','high','extreme','ultra'],labels=['轻度','中','高','极高','Ultra'];
  const effective=()=>$('task-effort').value||settings?.default_reasoning_effort||'high';
  function close(focus=false){flushEffort?.();cancelToolPreview?.();refreshToolPreview=cancelToolPreview=null;flushEffort=paintPriority=refreshExpertPreparation=null;panel.hidden=true;trigger?.setAttribute('aria-expanded','false');if(focus)trigger?.focus();active=null;}
  function row(label,callback,selected=false,host=panel){const b=document.createElement('button');b.type='button';b.className='composer-menu-row';b.textContent=label;b.onclick=callback;if(selected){b.classList.add('selected');b.setAttribute('aria-current','true');}host.append(b);return b;}
  function title(text){const h=document.createElement('h3');h.textContent=text;panel.append(h);panel.setAttribute('aria-label',text);}
  function note(text){const p=document.createElement('p');p.className='hint';p.textContent=text;panel.append(p);}
  function files(host) {
    row('填写预测与客观事实',()=>{close();AnalysisInput.open('input');},false,host);
    row('导入预测 JSON',()=>{close();AnalysisInput.open('input');$('prediction-import').click();},false,host);
  }
  function settingsPage(tab) {
    close();
    window.ConsoleNavigation.navigate('settings', {panel: tab, focus: true});
  }
  function openKnowledgeQuery() {
    close(); AnalysisInput.open('input');
    const query = $('task-knowledge-query'); query.closest('details').open = true; query.focus();
  }
  function modelChoices(host,actions=host,select=pickModel) {
    const directory = window.ModelDirectory;
    const query = document.createElement('input');
    query.type = 'search'; query.placeholder = '名称或模型 ID'; query.setAttribute('aria-label', '搜索分析模型');
    host.append(query);
    const results = text(host, 'div', '', 'model-choice-results');
    const draw = () => {
      results.replaceChildren();
      const term = query.value.trim().toLowerCase();
      let found = false;
      for (const [source, label] of Object.entries(directory?.sources || {})) {
        const items = profiles.filter(profile => profile.provider === source &&
          [profile.name, profile.model, label].join(' ').toLowerCase().includes(term));
        if (!items.length) continue;
        found = true;
        text(results, 'p', label, 'hint model-choice-source');
        for (const profile of items) {
          const reason = directory.readiness(profile, AnalysisMode.active() === 'standard' ? 'analysis' : 'chat');
          const button = row(profile.name, () => select(profile.id), profile.id === AnalysisMode.model(), results);
          button.disabled = Boolean(reason);
          if (reason) text(results, 'p', reason, 'hint model-choice-reason');
        }
      }
      if (!found) text(results, 'p', term ? '没有匹配的分析模型。' : '尚无模型。', 'hint');
    };
    query.oninput = draw;
    draw();
    directory?.refresh().then(() => { if (host.isConnected && !results.contains(document.activeElement)) draw(); });
    if (AnalysisMode.read('model')) row('使用全局默认模型',()=>select(null),false,actions);
    row('管理模型…',()=>settingsPage('models'),false,actions);
  }
  function fieldChoices(host,id) {
    const field=$(id);
    for (const option of field.options) {
      row(option.textContent,()=>{field.value=option.value;changed(field);close(true);},option.selected,host);
    }
  }
  function currentExpert() {
    return experts.find(expert=>expert.id===$('task-expert').value) || experts[0];
  }
  function expertRuntime() {
    if (consoleConfigState !== 'ready') return {reason:'工具配置暂不可确认，请稍后重新打开。'};
    if (settings?.agents?.main?.endpoint_id && !AnalysisMode.read('model')) return {reason:'当前使用外部主 Agent。请配置本机主 Agent，或切回通用分析。'};
    const model = profiles.find(item => item.enabled && item.id === AnalysisMode.model());
    if (!model) return {reason:'当前没有可用模型，请先选择模型。'};
    if (model.provider === 'mock') return {reason:'Mock 模型仅模拟分析，无法按需调用工具。'};
    if (model.provider === 'openai_compatible' && model.has_secret === false) return {reason:'当前模型缺少 API 密钥，请到模型服务检查配置。'};
    if (!(model.provider === 'ollama' ? window.ModelDirectory?.entry(model.id)?.capabilities : model.workflow_capabilities)?.includes('tool_calls')) return {reason:'当前模型未声明工具调用能力，将使用已有资料。'};
    const catalog = window.ToolsCenter?.installedCatalog() || [];
    return {model, toolCount: catalog.filter(item => item.id !== marketId && !item.general_only &&
      item.available && selectedTools.includes(item.id)).length};
  }
  function selectExpert(id) {
    const expert = experts.find(item => item.id === id);
    if (!expert || AnalysisMode.active() !== 'standard' || $('task-form').inert) return false;
    if (expert.id !== currentExpert().id) marketSelection = null;
    $('task-expert').value = id;
    draftWrite(draftSnapshot());
    update();
    return true;
  }
  function canFillExpertQuestion(expert) {
    return expert.id === currentExpert().id && Boolean(expert.sample_question) &&
      AnalysisMode.active() === 'standard' && document.body.dataset.view === 'analysis' &&
      !$('task-form').inert && !window.DesktopInteractions?.draftBlocked() && !message.value.trim();
  }
  function fillExpertQuestion(expertId) {
    const expert = currentExpert();
    if (expert.id !== expertId || !canFillExpertQuestion(expert)) return false;
    message.value = expert.sample_question;
    message.dispatchEvent(new Event('input', {bubbles:true}));
    draftWrite(draftSnapshot());
    close();
    message.focus();
    message.setSelectionRange(message.value.length, message.value.length);
    return true;
  }
  function expertPreparation(host, expert) {
    const details = text(host, 'details', '', 'expert-preparation input-editor');
    text(details, 'summary', '本轮准备');
    if (expert.required) text(details, 'p', `需要的资料 · ${expert.required}`, 'hint');
    if (expert.output) text(details, 'p', `预期产物 · ${expert.output}`, 'hint');
    let fill;
    if (expert.sample_question) {
      text(details, 'p', `示例问题 · ${expert.sample_question}`, 'hint');
      fill = row('填入示例问题', () => fillExpertQuestion(expert.id), false, details);
      fill.dataset.expertExampleFill = '';
    }
    const runtime = text(details, 'p', '', 'hint'); runtime.dataset.expertRuntime = ''; runtime.role = 'status';
    const knowledge = text(details, 'p', '', 'hint'); knowledge.dataset.expertKnowledge = '';
    const market = expert.market ? text(details, 'label', '', 'check') : null;
    const field = market && document.createElement('input');
    const caption = market && document.createElement('span');
    if (market) {
      field.type = 'checkbox'; field.dataset.expertMarket = '';
      market.append(field, caption);
      field.onchange = () => {
        const ticker = marketTicker();
        marketSelection = field.checked && ticker && expertRuntime().model ?
          {...AnalysisMode.capture(), cid:$('conversation-id').value, expert:expert.id, ticker} : null;
        writeTools(marketSelection ? [...selectedTools, marketId] : selectedTools.filter(id => id !== marketId));
      };
    }
    row('填写分析资料', () => {
      close(); AnalysisInput.open('input'); $('analysis-tab-input').focus();
    }, false, details);
    row('配置本轮知识检索', openKnowledgeQuery, false, details);
    row('选择本轮工具', () => show('tools', toolButton), false, details);
    refreshExpertPreparation = () => {
      if (!details.isConnected) return;
      if (fill) {
        fill.disabled = !canFillExpertQuestion(expert);
        fill.title = message.value.trim() ? '当前已有问题，可在专家目录用示例新建分析' : '填入后可编辑';
      }
      const state = expertRuntime();
      const label = state.reason || `${state.model.name} 声明支持工具调用 · ${state.toolCount ? `${Math.min(state.toolCount, 12)} 项只读上下文工具可供补查` : '本轮无可用只读上下文工具'}`;
      if (runtime.textContent !== label) runtime.textContent = label;
      const query = $('task-knowledge-query').value.trim();
      knowledge.textContent = !query ? '本轮未设置知识检索。' : $('task-knowledge-consent').checked
        ? '已勾选允许将本轮获准检索的资料送入模型。' : '已设置检索问题，尚未允许将资料送入模型。';
      if (market) {
        const ticker = marketTicker();
        const installed = ToolsCenter.installedCatalog()?.some(item => item.id === marketId && item.installed);
        field.disabled = !ticker || !state.model || !installed;
        field.checked = !field.disabled && marketSelected();
        caption.textContent = !installed ? '先在工具中心安装沪深日线' : ticker ?
          `允许本轮按需查询 ${ticker} 的沪深日线` : '填写受支持的沪深代码后可授权日线查询';
      }
    };
    refreshExpertPreparation();
  }
  function expertChoices(host) {
    const selected = currentExpert();
    const stale=$('task-expert').value && selected.id!==$('task-expert').value;
    const choices = stale ? experts : [selected, ...experts.filter(expert => expert !== selected)];
    if(stale)text(host,'p','草稿中的专家当前不可用，请重新选择。','hint');
    const search=document.createElement('input');
    search.type='search';search.placeholder='搜索专家';search.setAttribute('aria-label','搜索专家');
    host.append(search);
    if (!stale && selected.id !== 'general') expertPreparation(host, selected);
    const list=text(host,'div','','composer-expert-list');
    function filter() {
      const groups=new Map();
      list.replaceChildren();
      for(const expert of choices) {
        if(!matchesExpert(expert,search.value))continue;
        const section = !stale && selected === expert && expert.id !== 'general' ? '当前选择' : expert.group;
        if(!groups.has(section)) {
          const group=text(list,'div','');
          group.setAttribute('role','group');group.setAttribute('aria-label',section);
          text(group,'h4',section,'hint');groups.set(section,group);
        }
        const entry=row(expert.name,()=>{
          if (selectExpert(expert.id)) close(true);
        },!stale&&selected.id===expert.id,groups.get(section));
        text(entry,'small',expert.description,'hint');
        renderExpertTags(entry, expert.tags);
      }
      if(!groups.size)text(list,'p','没有匹配的专家。','hint');
    }
    search.oninput=filter;filter();
    row('安装或管理专家',()=>{
      close();window.ConsoleNavigation.navigate('settings',{panel:'experts',focus:true});
    },false,host);
    row('角色协作设置',()=>settingsPage('roles'),false,host);
  }
  function connectors(host) {
    const search=document.createElement('input');
    search.type='search';search.placeholder='搜索连接器';search.setAttribute('aria-label',search.placeholder);
    const list=document.createElement('div');list.className='composer-connector-list';
    const entries=[
      ['知识库',$('task-knowledge-query').value.trim()?window.KnowledgeUI.taskLibraryName():'本轮未启用',openKnowledgeQuery],
      ['邮件投递',$('task-notify').checked?'本轮启用':'本轮关闭',()=>{
        close();
        if(window.MailRecipients)window.MailRecipients.open();
        else show('permission',permission);
      }],
      ...(AnalysisMode.active()==='standard' ? [] : servers.map(server=>[server.name,server.enabled?'已启用':'已停用',()=>{close();showView('tools');}])),
    ];
    function filter() {
      const query=search.value.trim().toLocaleLowerCase();
      list.replaceChildren();
      for (const [name,status,open] of entries) {
        if (!name.toLocaleLowerCase().includes(query)) continue;
        text(row(name,open,false,list),'small',status);
      }
      if (!list.childElementCount) text(list,'p','没有找到匹配的连接器。','hint');
    }
    search.oninput=filter;host.append(search,list);filter();
    if (AnalysisMode.active()==='standard') {
      row('选择本轮工具…', () => show('tools', toolButton), false, host);
      return;
    }
    const authorized = settings?.agents?.main?.tools || [];
    if (authorized.length) {
      const group = document.createElement('fieldset');
      text(group, 'legend', '本模式的上下文工具');
      const chosen = new Set(AnalysisMode.tools());
      const fields = new Map();
      for (const binding of authorized) {
        const access = window.ToolsCenter.toolAccess(binding);
        const label = document.createElement('label'); label.className = 'check';
        const field = document.createElement('input'); field.type = 'checkbox'; field.checked = chosen.has(binding);
        field.disabled = Boolean(access.reason);
        fields.set(binding, field);
        field.onchange = () => {
          if (field.checked) chosen.add(binding); else chosen.delete(binding);
          AnalysisMode.write('tools', [...chosen]);
        };
        label.append(field, document.createTextNode([access.label, access.reason].filter(Boolean).join(' · ')));
        group.append(label);
      }
      host.append(group);
      row('恢复主 Agent 默认工具', () => {
        AnalysisMode.write('tools', null);
        chosen.clear();
        for (const binding of AnalysisMode.tools()) chosen.add(binding);
        for (const [binding, field] of fields) field.checked = chosen.has(binding);
      }, false, host);
    } else {
      text(host, 'p', '主 Agent 尚未配置只读工具。请先发现工具、保存只读授权，再加入主 Agent 的读取工具。', 'hint');
    }
    row('配置主 Agent 读取工具…', () => {close();settingsPage('roles');}, false, host);
    row('管理工具中心…',()=>{close();showView('tools');},false,host);
  }
  function writeTools(ids) {
    selectedTools = [...new Set(ids)].slice(0, 12);
    inheritedTools = false;
    if (!selectedTools.includes(marketId)) marketSelection = null;
    if (!selectedTools.includes(marketContextId)) marketContextSelection = null;
    draftWrite(draftSnapshot());
    update();
  }
  function toolReason(item) {
    if (!item?.installed) return '已卸载或未安装';
    if (!item.available) return item.reason;
    if (item.id === marketId && (!currentExpert().market || !marketTicker() || !expertRuntime().model)) {
      return '需要适用专家、沪深标的和支持工具调用的模型';
    }
    if (item.id === marketContextId && (currentExpert().id !== 'general' || !marketTicker())) {
      return '选择通用分析并填写有效的沪深代码后可授权';
    }
    return '';
  }
  function toolChoices(host) {
    const scope = AnalysisMode.capture(), cid = $('conversation-id').value;
    const owns = () => host.contains(search) && active === 'tools' && AnalysisMode.current(scope) && cid === $('conversation-id').value;
    const search = text(host, 'input', '');
    search.type = 'search'; search.placeholder = '搜索已安装工具';
    search.setAttribute('aria-label', search.placeholder);
    const status = text(host, 'p', '正在读取已安装工具…', 'hint');
    status.role = 'status';
    if (currentExpert().id !== 'general') text(host, 'p', expertRuntime().reason ||
      `${currentExpert().name}会在需要证据时补查，每轮最多调用两项。`, 'hint');
    const list = text(host, 'div', '', 'composer-connector-list composer-tool-choices');
    const previewLine = text(host, 'p', '', 'hint');
    previewLine.dataset.toolPreview = '';
    previewLine.role = 'status';
    previewLine.hidden = true;
    const retryPreview = row('重试参数预检', () => { search.focus(); refreshToolPreview(true); }, false, host);
    retryPreview.hidden = true;
    const clear = row('清空本轮选择', () => {writeTools([]); paint();}, false, host);
    row('打开工具中心', () => {close(); ConsoleNavigation.navigate('tools');}, false, host);
    let error = '';
    let loading = true;
    let checked = new Map(), previewKey, previewCatalog, timer, controller;
    const reasonFor = item => toolReason(item) || checked.get(item?.id)?.reason || '';
    function paint() {
      if (!owns()) return;
      const catalog = ToolsCenter.installedCatalog() || [];
      const available = catalog.filter(item => item.installed);
      const stale = selectedTools.filter(id => reasonFor(catalog.find(item => item.id === id)) || !toolConsent(id));
      status.textContent = error || (loading ? '正在读取已安装工具…' :
        inheritedTools ? '此草稿使用旧版工具设置，请重新选择本轮工具。' :
        stale.length ? '草稿中的部分工具当前不可用或需要重新授权。请复核选择。' :
        available.some(item => !reasonFor(item)) ? `已选 ${selectedTools.length} 项，最多 12 项。` : '当前没有可用于本轮的已安装工具。');
      clear.disabled = !selectedTools.length && !inheritedTools;
      const focused = document.activeElement;
      const focusKey = list.contains(focused) && (focused.dataset.analysisTool || focused.dataset.removeAnalysisTool);
      const offset = list.scrollTop;
      list.replaceChildren();
      if (error) { row('重试读取', read, false, list); return; }
      const query = search.value.trim().normalize('NFKC').toLowerCase();
      for (const item of [
        ...available, ...selectedTools.filter(id => !available.some(item => item.id === id)).map(id => ({id, name:id}))
      ]) {
        if (![item.name, item.source, item.description].join(' ').normalize('NFKC').toLowerCase().includes(query)) continue;
        const reason = reasonFor(item);
        const label = text(list, 'label', '', 'check');
        const field = document.createElement('input'); field.type = 'checkbox';
        field.dataset.analysisTool = item.id;
        field.checked = selectedTools.includes(item.id) && toolConsent(item.id);
        const selected = selectedTools.includes(item.id);
        field.disabled = Boolean(reason && !field.checked) || (!selected && selectedTools.length >= 12);
        label.append(field);
        const caption = text(label, 'span', [item.name, item.source].filter(Boolean).join(' · '));
        if (reason) text(caption, 'small', reason);
        else if (item.id === marketId) text(caption, 'small', `允许本轮按需查询 ${marketTicker()} 的沪深日线`);
        else if (item.id === marketContextId) text(caption, 'small', `允许本轮在价格不足时查询 ${marketTicker()} 的历史收盘价`);
        else if (item.kind === 'builtin') text(caption, 'small', item.requirements);
        if (reason && selected && !field.checked) {
          const remove = row('移除 ' + item.name, () => {
            writeTools(selectedTools.filter(id => id !== item.id)); paint(); search.focus();
          }, false, list);
          remove.dataset.removeAnalysisTool = item.id;
        }
        field.onchange = () => {
          if (item.id === marketId) marketSelection = field.checked && !reason ?
            {...scope, cid, expert:currentExpert().id, ticker:marketTicker()} : null;
          if (item.id === marketContextId) marketContextSelection = field.checked && !reason ?
            {...scope, cid, ticker:marketTicker()} : null;
          writeTools(field.checked && !reason ? [...selectedTools, item.id] : selectedTools.filter(id => id !== item.id));
          paint();
          ([...list.querySelectorAll('input')].find(input => input.dataset.analysisTool === item.id && !input.disabled) || search).focus();
        };
      }
      if (query && !list.childElementCount && !loading) text(list, 'p', '没有匹配的工具。', 'hint');
      list.scrollTop = offset;
      if (focusKey) ([...list.querySelectorAll('[data-analysis-tool]:not(:disabled),[data-remove-analysis-tool]')].find(node =>
        (node.dataset.analysisTool || node.dataset.removeAnalysisTool) === focusKey) || search).focus({preventScroll:true});
    }
    cancelToolPreview = () => { clearTimeout(timer); controller?.abort(); };
    refreshToolPreview = (force = false) => {
      if (!owns() || loading || error) return;
      const current = AnalysisInput.currentPrediction();
      const subject = typeof current?.subject === 'string' ? current.subject.trim() : '';
      const generated_at = typeof current?.generated_at === 'string' && Number.isFinite(Date.parse(current.generated_at)) ? current.generated_at : null;
      const payload = {subject, generated_at};
      const key = JSON.stringify(payload), catalog = ToolsCenter.installedCatalog();
      if (!force && key === previewKey && catalog === previewCatalog) return;
      previewKey = key; previewCatalog = catalog;
      cancelToolPreview();
      checked = new Map(); retryPreview.hidden = true;
      const hasMcp = catalog?.some(item => item.installed && item.available && item.kind === 'mcp-tool');
      previewLine.hidden = !hasMcp;
      previewLine.textContent = subject ? '正在预检本轮 MCP 参数…' : '填写标的后可预检 MCP 工具参数。';
      paint();
      if (!hasMcp || !subject) return;
      const check = new AbortController(); controller = check;
      timer = setTimeout(async () => {
        try {
          const response = await api('memory/tools/preview', 'POST', payload,
            AbortSignal.any([check.signal, AbortSignal.timeout(8000)]), scope);
          if (!owns() || check.signal.aborted) return;
          checked = new Map(response.checks.map(item => [item.binding, item]));
          const invalid = response.checks.filter(item => item.reason).length;
          previewLine.textContent = invalid ? `${invalid} 项 MCP 工具与本轮资料不匹配。` :
            response.checks.length ? '已预检本轮 MCP 工具参数。' : '当前没有已授权的 MCP 工具可预检。';
          paint();
        } catch (_) {
          if (!owns() || check.signal.aborted) return;
          previewLine.textContent = '暂时无法预检 MCP 工具参数。发送时会再次校验。';
          retryPreview.hidden = false;
        }
      }, 180);
    };
    function read() {
      loading = true; error = ''; paint();
      ToolsCenter.loadInstalled().catch(failure => { error = failure.message; }).finally(() => {loading = false; paint(); refreshToolPreview?.();});
    }
    search.oninput = paint;
    read();
  }
  function categories() {
    panel.setAttribute('aria-label','对话工具');
    const nav=document.createElement('div');nav.className='composer-categories';nav.setAttribute('role','group');nav.setAttribute('aria-label','工具分类');
    const detail=document.createElement('section');detail.className='composer-category-detail';detail.id='composer-category-detail';
    const groups=[
      ['files','添加资料',host=>{
        files(host);
        row('上传知识资料',()=>{
          close();showView('knowledge');window.KnowledgeUI.add();
        },false,host);
      }],
      ['mode','分析模式',host=>fieldChoices(host,'task-complexity')],
      ...(AnalysisMode.active()==='standard'?[['expert','专家',expertChoices]]:[]),
      ['skills','分析技能',host=>{
        fieldChoices(host,'task-goal');
        const plugins=$('hall-plugins-open');
        if(plugins)row('打开插件面板',()=>{close();plugins.click();},false,host);
      }],
      ['connectors','连接器',connectors],
    ];
    const buttons=[];
    function select(index) {
      const [,label,render]=groups[index];
      buttons.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
      detail.setAttribute('aria-label',label);detail.replaceChildren();
      text(detail,'h3',label);render(detail);
    }
    groups.forEach(([glyph,label],index)=>{
      const category=button('composer-category-'+glyph,label,icon(glyph)+'<span></span>'+icon('next'));
      category.className='composer-category';category.querySelector('span').textContent=label;
      category.setAttribute('aria-controls',detail.id);
      category.onclick=()=>select(index);
      category.onkeydown=event=>{
        if(event.key==='ArrowRight'){event.preventDefault();select(index);detail.querySelector('button, input')?.focus();}
        if(event.key==='ArrowUp'||event.key==='ArrowDown'){
          event.preventDefault();buttons[(index+(event.key==='ArrowDown'?1:buttons.length-1))%buttons.length].focus();
        }
      };
      nav.append(category);buttons.push(category);
    });
    detail.onkeydown=event=>{
      if(event.key!=='ArrowLeft'||event.target.tagName!=='BUTTON')return;
      event.preventDefault();nav.querySelector('[aria-pressed="true"]').focus();
    };
    panel.append(nav,detail);select(0);
  }
  function positionOptions() {
    if(active!=='effort'&&active!=='models')return;
    const anchor=effort.getBoundingClientRect(), composer=dock.getBoundingClientRect();
    const right=Math.min(Math.max(anchor.right,panel.offsetWidth+8),document.documentElement.clientWidth-8);
    panel.style.setProperty('--options-right',`${composer.right-right}px`);
    panel.style.setProperty('--options-bottom',`${composer.bottom-anchor.top+5}px`);
    panel.style.setProperty('--options-room',`${Math.max(0,anchor.top-13)}px`);
  }
  function priorityOption() {
    const model=profiles.find(profile=>profile.enabled&&profile.id===AnalysisMode.model());
    if(!prioritySupported)return {note:'重启控制台并刷新页面后可使用。'};
    if(AnalysisMode.active()!=='standard')return {note:'优先处理适用于普通分析。'};
    if(settings?.agents?.main?.endpoint_id)return {note:'当前主 Agent 由远程端点执行。'};
    if(!model)return {note:'请先选择已启用的模型。'};
    if(model.provider==='mock')return {model, title:'模拟优先处理', note:'适用于下一次提交，Mock 不会计费。'};
    if(!model.priority_pricing)return {note:'在模型服务中确认支持并填写优先档价格。'};
    return {model, note:'下一次提交将请求更快处理，按优先档计算费用预算。'};
  }
  function prioritySelection(option=priorityOption()) {
    if(priorityChoice&&(!AnalysisMode.current(priorityChoice.scope)||priorityChoice.model!==option.model?.id))priorityChoice=null;
    return priorityChoice;
  }
  function priorityButton(host,prefix) {
    const group=document.createElement('div');group.className='composer-priority';
    const faster=button(prefix+'-priority','优先处理',icon('bolt'));faster.removeAttribute('title');
    group.append(faster);
    const tooltip=text(group,'span','','composer-priority-tip');tooltip.id=prefix+'-priority-tip';tooltip.role='tooltip';
    faster.setAttribute('aria-describedby',tooltip.id);
    const title=text(tooltip,'strong','优先处理'), detail=text(tooltip,'small','');
    paintPriority=()=>{
      const option=priorityOption(), enabled=Boolean(prioritySelection(option));
      title.textContent=option.title||'优先处理';detail.textContent=option.note;
      faster.setAttribute('aria-label',title.textContent);faster.setAttribute('aria-disabled',String(!option.model));
      faster.setAttribute('aria-pressed',String(enabled));
      host.dataset.priority=String(enabled);
    };
    faster.onclick=()=>{
      const option=priorityOption();if(!option.model)return;
      priorityChoice=prioritySelection(option)?null:{model:option.model.id,scope:AnalysisMode.capture()};
      update();
    };
    paintPriority();
    return group;
  }
  function effortPicker(host, {model, effective, select, resetEffort, openModels, prefix='composer'}) {
    host.setAttribute('aria-label','选择推理强度');
    const header=document.createElement('div');header.className='composer-effort-head';header.append(priorityButton(host,prefix));
    const value=text(header,'output','','composer-effort-value');
    const reset=button(prefix+'-effort-reset','恢复默认档位',icon('reset'));
    reset.classList.add('composer-effort-reset');
    header.append(reset);
    const modelChoice=button(prefix+'-effort-model','选择模型','<span></span>'+icon('next'));
    modelChoice.classList.add('composer-effort-model');
    modelChoice.querySelector('span').textContent=model;
    modelChoice.onclick=openModels;
    const hint=text(host,'p','Ultra 允许更多模型调用与更长执行时间，仍受工作区预算限制。','composer-ultra-hint');
    hint.id=prefix+'-ultra-hint';
    const scale=document.createElement('div');scale.className='composer-effort-scale';
    const rail=text(scale,'div','','composer-effort-rail');rail.setAttribute('aria-hidden','true');
    text(rail,'div','','composer-effort-fill');
    const ticks=text(scale,'div','','composer-effort-ticks');ticks.setAttribute('aria-hidden','true');
    ticks.append(...levels.map(()=>document.createElement('i')));
    const slider=document.createElement('input');
    slider.type='range';slider.min='0';slider.max='4';slider.step='.001';slider.value=String(Math.max(0,levels.indexOf(effective())));
    slider.setAttribute('aria-label','推理强度');
    let frame=0,dirty=false;
    const index=()=>Math.round(Number(slider.value));
    const paint=()=>{
      frame=0;
      const level=levels[index()], fill=Number(slider.value)*25+'%';
      scale.style.setProperty('--effort-fill',fill);
      if(host.dataset.effort===level && value.textContent)return;
      host.dataset.effort=level;
      value.textContent=labels[index()];
      slider.setAttribute('aria-valuetext',value.textContent);
      hint.hidden=level!=='ultra';
      if(hint.hidden)slider.removeAttribute('aria-describedby');
      else slider.setAttribute('aria-describedby',hint.id);
    };
    const commit=()=>{
      if(!dirty)return;dirty=false;
      if(frame)cancelAnimationFrame(frame);
      slider.value=String(index());paint();
      select(levels[index()]);
    };
    // Drag previews the continuous position. Release commits one semantic level.
    slider.oninput=()=>{dirty=true;if(!frame)frame=requestAnimationFrame(paint);};
    slider.onchange=commit;
    slider.onkeydown=event=>{
      const direction={ArrowLeft:-1,ArrowDown:-1,PageDown:-1,ArrowRight:1,ArrowUp:1,PageUp:1}[event.key];
      if(!direction&&!['Home','End'].includes(event.key))return;
      event.preventDefault();slider.value=String(event.key==='Home'?0:event.key==='End'?4:Math.max(0,Math.min(4,index()+direction)));
      dirty=true;commit();
    };
    reset.onclick=()=>{
      dirty=false;if(frame)cancelAnimationFrame(frame);
      resetEffort();
      slider.value=String(Math.max(0,levels.indexOf(effective())));paint();slider.focus();
    };
    scale.append(slider);host.append(header,modelChoice,hint,scale);
    paint();slider.focus();
    return commit;
  }
  function showEffort() {
    const field=$('task-effort');
    const select=level=>{if(field.value!==level){field.value=level;changed(field);}};
    flushEffort=effortPicker(panel,{model:modelName.textContent,effective,select,resetEffort:()=>select(''),openModels});
    positionOptions();
  }
  function show(kind,source){
    if(active===kind){close();return;}
    if(kind==='expert'&&!desktop.matches&&!$('report-inspector').hidden) {
      window.Workbench?.inspector(false);
      document.body.classList.add('report-dismissed');
    }
    close();active=kind;trigger=source;panel.replaceChildren();panel.hidden=false;
    panel.classList.toggle('composer-popover-left',['add','permission','expert','tools'].includes(kind));
    const cascade=kind==='add'&&useCategories();
    panel.classList.toggle('composer-cascade',cascade);
    panel.classList.toggle('composer-options-popover',kind==='effort'||kind==='models');
    panel.classList.toggle('composer-model-popover',kind==='models');
    panel.classList.toggle('expert-popover',kind==='expert');
    source.setAttribute('aria-expanded','true');
    if(kind==='add'){
      if(cascade)categories();
      else{title('添加分析资料');files(panel);}
    }else if(kind==='expert'){
      title('专家');expertChoices(panel);
      if (!ToolsCenter.installedCatalog()) ToolsCenter.loadInstalled().catch(() => {});
    }else if(kind==='tools'){
      title('本轮工具');toolChoices(panel);
    }else if(kind==='permission'){
      title('操作权限');
      row('仅分析与生成报告',()=>{$('task-notify').checked=false;changed($('task-notify'));showPermission();},!$('task-notify').checked);
      row('完成后发送授权邮件',()=>{$('task-notify').checked=true;changed($('task-notify'));showPermission();},$('task-notify').checked);
      const label=document.createElement('label');label.className='field';label.textContent='收件地址';
      const input=document.createElement('input');input.type='email';input.multiple=$('task-recipient').multiple;input.value=$('task-recipient').value;input.placeholder=input.multiple?'授权清单内的邮箱，多个用逗号分隔':'授权清单内的邮箱';input.setAttribute('aria-label','授权收件地址');
      input.oninput=()=>{$('task-recipient').value=input.value;changed($('task-recipient'));};label.append(input);panel.append(label);
      note('邮件仅向设置中的授权地址投递，未授权地址不会发送。');
    }else if(kind==='models'){
      title('选择模型');
      const back=button('composer-model-back','返回推理设置',icon('next')+'<span>推理设置</span>');
      back.onclick=()=>{show('effort',effort);$('composer-effort-model').focus();};
      panel.prepend(back);
      modelChoices(text(panel,'div','','composer-model-list'),panel);
      positionOptions();
    }else{showEffort();return;}
    const selected=kind==='models'?panel.querySelector('.selected'):null;
    (selected||panel.querySelector('button, input'))?.focus();
  }
  function openModels(){show('models',effort);}
  function showPermission(){active=null;show('permission',permission);}
  function changed(field){field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));update();}
  function pickModel(id){
    AnalysisMode.write('model', id);
    close(true); update(); window.DesktopWorkbench?.update();
  }
  for(const [node,kind]of [[plus,'add'],[permission,'permission'],[expertButton,'expert'],[toolButton,'tools'],[effort,'effort']]){
    node.setAttribute('aria-haspopup','dialog');node.setAttribute('aria-controls',panel.id);node.setAttribute('aria-expanded','false');
    node.onclick=()=>{if(trigger===node&&!panel.hidden)close();else show(kind,node);};
  }
  document.addEventListener('pointerdown',event=>{if(active&&!panel.contains(event.target)&&!trigger?.contains(event.target))close();});
  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.repeat||event.isComposing||!event.ctrlKey||!event.shiftKey||event.altKey||event.metaKey||event.key.toLowerCase()!=='m')return;
    if(!effort.getClientRects().length||getComputedStyle(effort).visibility!=='visible'||dock.inert||toolbar.inert||document.querySelector('dialog[open]'))return;
    event.preventDefault();show('effort',effort);
  });
  dock.addEventListener('keydown',event=>{if(event.key==='Escape'&&active){event.preventDefault();close(true);}});
  panel.addEventListener('keydown',event=>{
    if(active!=='models'||!['ArrowUp','ArrowDown'].includes(event.key))return;
    const items=[...panel.querySelectorAll('.composer-menu-row:not(:disabled)')];
    const current=items.indexOf(document.activeElement);
    if(current<0)return;
    event.preventDefault();
    const next=current+(event.key==='ArrowDown'?1:-1);
    items[(next+items.length)%items.length].focus();
  });
  function speechInput(control, input, capture, report) {
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
    let recognition;
    const label=value=>{control.title=value;control.setAttribute('aria-label',value);};
    const stop=()=>recognition?.stop();
    control.setAttribute('aria-pressed','false');
    if(!Speech){control.disabled=true;label('当前浏览器不支持语音输入');return stop;}
    control.onclick=()=>{
      if(recognition){stop();return;}
      const valid=capture(),base=input.value, session=new Speech();
      recognition=session;session.lang='zh-CN';session.interimResults=true;
      session.onstart=()=>{control.classList.add('listening');control.setAttribute('aria-pressed','true');label('停止语音输入');};
      session.onresult=event=>{if(valid()){input.value=(base+Array.from(event.results,result=>result[0].transcript).join('')).slice(0,input.maxLength>0?input.maxLength:undefined);input.dispatchEvent(new Event('input',{bubbles:true}));}};
      session.onerror=event=>{if(valid())report(event.error==='not-allowed'?'请允许麦克风权限后重试。':'语音输入未完成，请重试或直接输入文字。');};
      session.onend=()=>{recognition=null;control.classList.remove('listening');control.setAttribute('aria-pressed','false');label('语音输入');};
      try{session.start();}catch(_){session.onend();if(valid())report('无法启动语音输入，请检查麦克风权限。');}
    };
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
    return stop;
  }
  const stopSpeech=speechInput(voice,message,()=>{const scope=AnalysisMode.capture();return ()=>AnalysisMode.current(scope);},error=>notice(error,true));
  message.addEventListener('input', () => refreshExpertPreparation?.());
  $('task-form').addEventListener('submit',stopSpeech,true);
  function update(){
    if (marketSelection && !marketSelected()) marketSelection = null;
    if (marketContextSelection && !marketContextSelected()) marketContextSelection = null;
    refreshExpertPreparation?.();
    refreshToolPreview?.();
    plus.innerHTML=icon('plus');plus.title=$('analysis-data-status').textContent;
    permission.querySelector('span').textContent=$('task-notify').checked?'授权邮件':'仅分析';
    const expert=currentExpert();
    expertButton.hidden=AnalysisMode.active()!=='standard';
    toolButton.hidden=expertButton.hidden;
    const catalog = window.ToolsCenter?.installedCatalog();
    const stale = inheritedTools || selectedTools.some(id => (catalog && toolReason(catalog.find(item => item.id === id))) ||
      !toolConsent(id));
    const toolLabel = stale ? `工具 · ${selectedTools.length} 待复核` : selectedTools.length ? `工具 · ${selectedTools.length}` : '工具';
    toolButton.querySelector('span').textContent=toolLabel;
    toolButton.setAttribute('aria-label',stale ? '本轮工具，草稿选择待复核' : `本轮工具，已选 ${selectedTools.length} 项`);
    toolButton.title=toolButton.getAttribute('aria-label');
    const unavailable=$('task-expert').value && expert.id!==$('task-expert').value;
    const expertLabel=unavailable?'专家不可用，请重新选择':expert.name;
    expertButton.querySelector('span').textContent=expertLabel;
    expertButton.setAttribute('aria-label','选择专家，当前：'+expertLabel);
    expertButton.title=expertLabel;
    const selected=profiles.find(p=>p.enabled&&p.id===AnalysisMode.model());
    const issue = selected && window.ModelDirectory?.readiness(selected, 'analysis');
    modelName.textContent=selected ? selected.name + (issue ? ' · 待配置' : '') : '选择模型';
    if (issue) modelName.title = issue;
    else modelName.removeAttribute('title');
    effort.dataset.effort=effective();
    effortLabel.textContent=labels[levels.indexOf(effort.dataset.effort)]||'默认';
    priorityBadge.hidden=!prioritySelection();
    paintPriority?.();
    effort.setAttribute('aria-label',`选择模型与推理强度，${modelName.textContent}，${effortLabel.textContent}${priorityBadge.hidden?'':'，优先处理已开启'}`);
    positionOptions();
    window.DesktopWorkbench?.update();
  }
  function syncMenu() {
    const cascade=useCategories();
    if(!document.body.classList.contains('analysis-composer-visible') || (active==='add'&&panel.classList.contains('composer-cascade')!==cascade))close();
    plus.setAttribute('aria-label',cascade?'打开对话工具':'添加分析资料');
    positionOptions();
  }
  new MutationObserver(syncMenu).observe(document.body,{attributes:true,attributeFilter:['class']});
  desktop.addEventListener('change',syncMenu);
  new ResizeObserver(positionOptions).observe(dock);
  document.addEventListener('analysis-tools-updated', update);
  syncMenu();update();return {update,close,openModels,icon,button,effortPicker,effortLabel:level=>labels[levels.indexOf(level)]||'默认',modelChoices,speechInput,
    setExperts(catalog){experts=catalog?.[0]?.id==='general'?catalog:[general];update();}, selectExpert,fillExpertQuestion,
    applyExpert(request){
      delete request.expert_id;delete request.expert_market;
      const id=$('task-expert').value;
      if(AnalysisMode.active()!=='standard'||!id||id==='general')return;
      request.expert_id=id;
      if(currentExpert().market&&selectedTools.includes(marketId)&&marketSelected()&&expertRuntime().model)request.expert_market=true;
    },
    toolSnapshot: () => [...selectedTools],
    restoreTools(values, legacy = false) {
      selectedTools = Array.isArray(values) ? [...new Set(values.filter(value => typeof value === 'string'))].slice(0, 12) : [];
      inheritedTools = legacy;
      marketSelection = null;
      marketContextSelection = null;
      if (selectedTools.length) window.ToolsCenter?.loadInstalled().catch(() => {});
      update();
    },
    applyTools(request) {
      delete request.market_subject;
      const catalog = ToolsCenter.installedCatalog();
      if (catalog && selectedTools.some(id => toolReason(catalog.find(item => item.id === id)))) {
        throw Error('草稿中有工具暂不可用，请打开「工具」重新选择。');
      }
      if (selectedTools.includes(marketId) && !request.expert_market) throw Error('请为本轮重新授权沪深日线，或从工具选择中移除。');
      if (selectedTools.includes(marketContextId)) {
        if (!marketContextSelected()) throw Error('请在工具面板重新确认本轮沪深收盘行情授权。');
        request.market_subject = marketContextSelection.ticker;
      }
      request.tools = [...selectedTools];
      request.tool_selection = 'installed';
    },
    consumeExpertMarket(){marketSelection=marketContextSelection=null;refreshExpertPreparation?.();},
    prioritySelection, prioritySupported:()=>prioritySupported,setPrioritySupport:supported=>{prioritySupported=supported;},
    consumePriority(choice){if(choice&&choice===priorityChoice){priorityChoice=null;update();}}};
})();
