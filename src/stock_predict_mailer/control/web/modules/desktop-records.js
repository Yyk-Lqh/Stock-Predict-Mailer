/* Task records with stable pagination, an owner-scoped detail and a separate archive view. */
window.DesktopRecords = (() => {
  const host=$('record-list'),cache=new Map(),dates=new Map(),headings=new Map();
  let stage='idle',epoch=0,counts=null,filterTimer, restoreDetail=null, linkedRead=null;
  let tab='tasks', selected=null, lastRow=null;
  const scrolls={tasks:0, forecasts:0};
  const detailHost=$('record-detail'), taskPanel=$('task-records'), archivePanel=$('forecast-records');
  const range=$('record-mode');
  let rangeMode='standard', recordDay='', activitySupported=null;
  const selectedDay=()=>activitySupported ? recordDay : '';
  const activity=window.RecordsActivity.mount(selectDay);
  const context=()=> {
    const scope=AnalysisMode.capture();
    return rangeMode==='legacy' ? {...scope, mode:'legacy'} : scope;
  };
  const viewing=()=>document.body.dataset.view==='records';
  const feedback=document.createElement('div');feedback.id='desktop-record-feedback';feedback.className='desktop-record-feedback';feedback.hidden=true;
  const status=document.createElement('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const retry=document.createElement('button');retry.type='button';retry.className='btn tiny';retry.textContent='重新读取记录';retry.onclick=()=>loadRecords(true);retry.hidden=true;
  feedback.append(status,retry);host.before(feedback);
  const put=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
  function receipt(value,text=''){stage=value;feedback.hidden=!text;feedback.dataset.state=value;put(status,text);retry.hidden=!['failed','partial'].includes(value);}
  function reconcile(nodes){
    const focused=host.contains(document.activeElement)?document.activeElement:null;
    let cursor=host.firstChild;
    for(const node of nodes){if(node===cursor)cursor=cursor.nextSibling;else host.insertBefore(node,cursor);}
    while(cursor){const next=cursor.nextSibling;cursor.remove();cursor=next;}
    if(focused?.isConnected&&document.activeElement!==focused)focused.focus({preventScroll:true});
  }
  function utcDay(timestamp){const time=Date.parse(timestamp);return Number.isFinite(time)?new Date(time).toISOString().slice(0,10):'';}
  function dateLabel(timestamp){if(!dates.has(timestamp)){const value=new Date(timestamp);dates.set(timestamp,Number.isFinite(value.getTime())?value.toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}):'');}return selectedDay()?utcDay(timestamp):dates.get(timestamp);}
  const matchesState=task=>recordFilter==='all'||task.status.state===recordFilter||
    recordFilter==='active'&&['submitted','working'].includes(task.status.state);
  const matchesFilters=task=>matchesState(task)&&(!selectedDay()||utcDay(task.status.timestamp)===selectedDay());
  function taskRow(task){
    const row=recordRow(task);
    if(selectedDay()&&utcDay(task.status.timestamp))row.querySelector('.when').textContent=new Date(task.status.timestamp).toISOString().slice(5,16).replace('T',' ');
    return row;
  }
  function render(){
    const shown=[],ids=new Set(),timestamps=new Set();
    for(const task of records){
      const brief=taskBrief(task),meta=task.metadata,flow=meta?.workflow?.flow;
      ids.add(task.id);timestamps.add(task.status.timestamp||'');
      if(!matchesFilters(task))continue;
      const signature=JSON.stringify([task.status,brief,meta?.error,taskMode(task),meta?.request?.name,flow?.name,flow?.revision,meta?.workflow?.version]);
      let entry=cache.get(task.id);
      if(!entry){entry={node:taskRow(task)};cache.set(task.id,entry);}
      else if(entry.signature!==signature){const fresh=taskRow(task);entry.node.replaceChildren(...fresh.childNodes);Object.assign(entry.node.dataset,fresh.dataset);}
      entry.signature=signature;entry.node.onclick=()=>openDetail(task,entry.node);
      shown.push(entry.node);
    }
    for(const[id]of cache)if(!ids.has(id))cache.delete(id);
    for(const[timestamp]of dates)if(!timestamps.has(timestamp))dates.delete(timestamp);
    for(const chip of $('record-chips').querySelectorAll('[data-filter]')){
      const key=chip.dataset.filter,selected=key===recordFilter;
      put(chip, counts ? `${RECORD_FILTER[key]} ${counts[key]??0}` : RECORD_FILTER[key]);
      chip.classList.toggle('active',selected);chip.classList.toggle('is-empty',counts?.[key]===0);
      chip.setAttribute('aria-pressed',String(selected));
    }
    const nodes=[],usedHeadings=new Set();let prior='',index=0;
    const order=[...shown].sort((a,b)=>(Date.parse(b.dataset.recordedAt)||0)-(Date.parse(a.dataset.recordedAt)||0));
    for(const row of order){const label=dateLabel(row.dataset.recordedAt);if(label&&label!==prior){const key=index+++'|'+label;usedHeadings.add(key);if(!headings.has(key)){const heading=document.createElement('h3');heading.className='desktop-record-date';heading.textContent=label;headings.set(key,heading);}nodes.push(headings.get(key));}nodes.push(row);prior=label;}
    for(const[key]of headings)if(!usedHeadings.has(key))headings.delete(key);
    if(!shown.length){
      const filtered=Boolean(selectedDay()||recordQuery||recordFilter!=='all'||context().mode==='legacy');
      const empty=document.createElement('p');empty.className='empty';
      empty.textContent=stage==='loading'?'正在读取任务记录…':stage==='failed'?'本次记录尚未读取成功，请重试。':
        selectedDay()?'该日期没有匹配的任务。可清除日期或调整筛选。':filtered?'没有匹配的任务。可调整搜索词或筛选条件。':'暂无任务记录。';
      nodes.push(empty);
      if(!filtered&&!recordCursor&&!['loading','failed'].includes(stage))
        nodes.push(action('开始分析',()=>showView('analysis')));
    }
    reconcile(nodes);
    if(tab==='tasks')put($('record-count'),counts?`${counts[recordFilter]??0} 条匹配 · 已载入 ${shown.length} 条`:'尚未读取');
    $('record-more-wrap').hidden=!recordCursor;
  }
  const merge=(existing,fresh,prepend)=>{const incoming=new Map(fresh.map(task=>[task.id,task]));if(prepend)return [...incoming.values(),...existing.filter(task=>!incoming.has(task.id))];const known=new Set(existing.map(task=>task.id));return [...existing.map(task=>incoming.get(task.id)||task),...[...incoming.values()].filter(task=>!known.has(task.id))];};
  async function page({existing,fresh,cursor,pageCursor,reset,context,signal}){
    if(reset&&pageCursor==null)return {items:fresh,cursor:null,warning:''};
    const known=new Set(existing.map(task=>task.id)),overlap=fresh.some(task=>known.has(task.id));
    let items=merge(existing,fresh,reset),next=reset&&existing.length&&(overlap||pageCursor==null)?cursor:pageCursor,failures=0;
    if(reset){
      const latest=new Set(fresh.map(task=>task.id));
      const older=items.filter(task=>!latest.has(task.id)&&recordGroup(task.status.state)==='active');
      const updates=[];
      for(let index=0;index<older.length&&!signal.aborted;index+=4){
        const batch=older.slice(index,index+4);
        const results=await Promise.allSettled(batch.map(task=>api('tasks/'+encodeURIComponent(task.id),'GET',undefined,signal,context)));
        for(const result of results){
          if(result.status==='fulfilled'&&taskMode(result.value)===context.mode)updates.push(result.value);
          else failures++;
        }
      }
      items=merge(items,updates,false);
    }
    return {items:items.filter(matchesFilters),cursor:next,warning:failures?`${failures} 条较早的进行中记录未更新；保留原状态，可重新读取。`:''};
  }
  function loading(){
    clearTimeout(filterTimer);
    receipt('loading',records.length?`正在更新记录，保留当前已加载的 ${records.length} 条…`:'正在读取任务记录…');
    if(tab==='tasks')$('record-refresh').disabled=true;
    $('record-more').disabled=true;
  }
  function filterChanged(delay=0,keepActivity=false){
    ++epoch;stopRecordRequest();clearTimeout(filterTimer);clearTimeout(recordTimer);
    records=[];recordCursor=null;recordLoaded=recordBusy=false;counts=null;
    if(!keepActivity)resetActivity();
    persist();
    loading();render();
    if(delay)filterTimer=setTimeout(()=>loadRecords(true),delay);else loadRecords(true);
  }
  function selectDay(day){
    if(!activitySupported||day===recordDay)return;
    recordDay=day;activity.select(day);filterChanged(0,true);
  }
  function resetActivity(message){
    activity.reset(activitySupported===false?'当前控制台进程尚未加载贡献图接口。重启控制台后刷新页面即可查看贡献图。':message);
    activity.select(selectedDay());
  }
  function query(reset,before){
    const params=new URLSearchParams({mode:context().mode,state:recordFilter,q:recordQuery,limit:'30'});
    if(selectedDay())params.set('updated_day',recordDay);
    if(reset&&activitySupported)params.set('activity','1');
    if(before!=null)params.set('before',before);
    return params;
  }
  function persist(){
    AnalysisMode.write('records-view', {query:recordQuery, filter:recordFilter, range:rangeMode, tab, day:recordDay,
      detail:selected ? {id:selected.task.id, scroll:selected.scroll} : restoreDetail, scrolls});
  }
  function remember(){
    if(!viewing())return;
    if(selected&&tab==='tasks')selected.scroll=scrollY;
    else scrolls[tab]=scrollY;
    window.ForecastUI?.remember();
    clearTimeout(recordTimer);
    persist();
  }
  function restoreScroll(){
    const y=tab==='tasks'&&selected?selected.scroll:scrolls[tab], scope=AnalysisMode.capture(), revision=epoch;
    requestAnimationFrame(()=>{if(viewing()&&revision===epoch&&AnalysisMode.current(scope))scrollTo(0,y||0);});
  }
  function selectTab(value,restore=true){
    if(value!==tab){remember();tab=value;}
    taskPanel.hidden=tab!=='tasks'||Boolean(selected);
    detailHost.hidden=tab!=='tasks'||!selected;
    archivePanel.hidden=tab!=='forecasts';
    for(const control of $('records-tabs').querySelectorAll('button'))control.setAttribute('aria-pressed',String(control.dataset.recordTab===tab));
    $('record-refresh').disabled=tab==='tasks'?recordBusy:false;
    if(tab==='forecasts')window.ForecastUI?.enter({restoreDetail:restore});
    else if(!recordLoaded)loadRecords(true);else{renderRecords();activity.redraw();schedule();}
    if(restore)restoreScroll();
    persist();
  }
  function view(restore){
    const link=window.ConsoleNavigation.recordRoute();
    if(link){
      useRange(link.legacy?'legacy':AnalysisMode.active());
      if(selected?.task.id===link.id && owns(selected)) selectTab('tasks',restore);
      else readLinkedTask(link);
      return;
    }
    clearDetail();
    selectTab(tab,restore);
  }
  function schedule(){
    clearTimeout(recordTimer);
    if(viewing()&&tab==='tasks'&&(records.some(task=>recordGroup(task.status.state)==='active')|| selected && recordGroup(selected.task.status.state)==='active'))
      recordTimer=setTimeout(()=>{ if(viewing()&&tab==='tasks')refresh(); },3000);
  }
  function refresh(){
    if(tab==='forecasts')return window.ForecastUI?.refresh();
    if(selected)loadDetail(selected);
    else if(window.ConsoleNavigation.recordRoute())view(false);
    return loadRecords(true);
  }
  function clearDetail(){
    linkedRead?.controller.abort();linkedRead=null;
    selected?.read?.abort();
    lastRow=null;selected=restoreDetail=null;detailHost.replaceChildren();
  }
  function closeDetail(){
    const focus=lastRow;
    clearDetail();
    window.ConsoleNavigation.recordChanged('',false,true);
    selectTab('tasks');
    (focus?.isConnected && focus.checkVisibility() ? focus : $('records-heading')).focus({preventScroll:true});
  }
  function inspectRun(task){
    if(taskMode(task)!==AnalysisMode.active())return;
    useRange(AnalysisMode.active());
    openDetail(task,cache.get(task.id)?.node);
  }
  function openDetail(task,row,{restore=false,y=0,replaceRoute=false,freshTask=false}={}){
    if(taskMode(task)!==context().mode)return;
    if(!viewing())return window.ConsoleNavigation.recordChanged(task.id,context().mode==='legacy');
    if(!restore&&!selected&&tab==='tasks')scrolls.tasks=scrollY;
    if(!restore)window.ConsoleNavigation.recordChanged(task.id,context().mode==='legacy',replaceRoute);
    linkedRead?.controller.abort();linkedRead=null;
    lastRow=row;
    selected?.read?.abort();
    const entry={task,scope:AnalysisMode.capture(),ctx:context(),events:new Map(),more:false,scroll:y};
    restoreDetail=null;
    selected=entry;selectTab('tasks',false);
    drawDetail(entry,'正在读取任务详情…');
    if(!restore){detailHost.focus({preventScroll:true});scrollTo(0,0);}
    loadDetail(entry,{freshTask}).then(()=>{if(restore&&owns(entry))restoreScroll();});
  }
  async function readLinkedTask(link){
    if(linkedRead?.id===link.id)return;
    const scope=AnalysisMode.capture(), ctx=context(), y=restoreDetail?.id===link.id?restoreDetail.scroll:0;
    clearDetail();
    selectTab('tasks',false);
    const controller=new AbortController(), read=linkedRead={id:link.id,controller};
    const current=()=>linkedRead===read && AnalysisMode.current(scope) && viewing() &&
      window.ConsoleNavigation.recordRoute()?.id===link.id && context().mode===ctx.mode;
    taskPanel.hidden=true;detailHost.hidden=false;
    detailHost.append(action('返回任务列表',closeDetail));
    const status=text(detailHost,'p','正在读取任务详情…','hint');status.role='status';
    try{
      const task=await api('tasks/'+encodeURIComponent(link.id),'GET',undefined,controller.signal,ctx);
      if(!current())return;
      if(taskMode(task)!==ctx.mode)throw Object.assign(Error('任务与当前模式不匹配'),{status:403});
      linkedRead=null;
      openDetail(task,cache.get(task.id)?.node,{restore:true,y,freshTask:true});
      detailHost.focus({preventScroll:true});
    }catch(error){
      if(!current())return;
      const unavailable=[403,404].includes(error.status);
      status.textContent=unavailable?'当前身份或模式无法打开此任务，任务可能已删除。':'任务读取失败 · '+error.message;
      if(!unavailable)detailHost.append(action('重新读取',()=>readLinkedTask(link)));
      detailHost.focus({preventScroll:true});
    }finally{if(linkedRead===read)linkedRead=null;}
  }
  const owns=entry=>entry===selected&&AnalysisMode.current(entry.scope)&&entry.ctx.mode===context().mode;
  const request=(entry,suffix='',method='GET',body,signal)=>api('tasks/'+encodeURIComponent(entry.task.id)+suffix,method,body,signal,entry.ctx);
  async function loadDetail(entry,{append=false,freshTask=false}={}){
    if(entry.loading||!owns(entry))return;
    const read=entry.loading=Symbol();
    const controller=entry.read=new AbortController(),signal=controller.signal;
    const current=()=>owns(entry)&&entry.loading===read;
    const after=entry.cursor||0;
    try{
      const taskRead=freshTask ? Promise.resolve(entry.task) : request(entry,'','GET',undefined,signal);
      const result=await Promise.allSettled([taskRead,request(entry,'/events?after='+after,'GET',undefined,signal)]);
      if(!current())return;
      const [value,history]=result;
      if(value.status==='fulfilled')entry.task=value.value;
      let message=value.status==='rejected'?'任务读取失败 · '+value.reason.message:'';
      if(history.status==='fulfilled'){
        for(const event of history.value.events){entry.events.set(event.seq,event);entry.cursor=event.seq;}
        entry.more=history.value.events.length===100;
      } else message += (message?' · ':'')+'执行过程读取失败 · '+history.reason.message;
      if(entry.task.status.state==='completed'&&entry.task.artifacts?.length){
        try{entry.mail=await request(entry,'/mail','GET',undefined,signal);}
        catch(error){message+=(message?' · ':'')+'邮件回执读取失败 · '+error.message;}
      }
      if(current()){drawDetail(entry,message);if(append)detailHost.querySelector('.record-events')?.focus({preventScroll:true});schedule();}
    } finally {if(entry.loading===read){entry.loading=null;entry.read=null;}}
  }
  const toolActivityLabels={pending:'等待调用',running:'已发起，等候回执',returned:'取得证据',empty:'无结果',
    failed:'调用失败',before_dispatch_failed:'调用前失败',not_called:'未调用',unknown:'历史记录缺少调用回执',
    canceled:'任务取消时未取得回执',interrupted:'任务结束时未取得回执'};
  function drawToolActivity(task){
    const chosen=task.metadata?.request?.tools;
    if(!Array.isArray(chosen))return;
    const activity=task.metadata.tool_activity;
    const section=text(detailHost,'section','','mt-16');
    section.setAttribute('aria-label','本轮工具');
    text(section,'h3',`本轮工具（${chosen.length}）`);
    if(!chosen.length){text(section,'p','本轮未选择工具。','hint');return;}
    const list=text(section,'ul','','record-events');list.dataset.toolActivity='';
    for(const tool of chosen){
      const receipt=activity?.find(item=>item.binding===tool.id);
      const row=text(list,'li','');row.dataset.binding=tool.id;
      text(row,'strong',tool.name);
      text(row,'span',tool.source,'hint');
      text(row,'span',toolActivityLabels[receipt?.status]||'等待读取回执','tag');
      const details=[receipt?.attempts!=null?`已发起 ${receipt.attempts} 次`:'',receipt?.code,
        receipt?.result_source&&receipt.result_source!==tool.source?receipt.result_source:'',
        receipt?.as_of,receipt?.synthetic===true?'合成数据':receipt?.synthetic===null?'合成状态未声明':'',tool.id];
      text(row,'p',details.filter(Boolean).join(' · '),'hint');
    }
  }
  function drawDetail(entry,message=''){
    const task=entry.task, info=taskBrief(task), mode=entry.ctx.mode, state=task.status.state, workflow=task.metadata?.workflow, flow=workflow?.flow;
    const result=task.artifacts?.[0]?.parts?.[0]?.data;
    const header=document.createElement('div');header.className='section-head record-detail-head';
    header.append(action('返回任务列表',closeDetail));text(header,'h2',info.subject||task.metadata?.request?.name||flow?.name||'分析任务');
    text(header,'span',TASK_STATE[state]||state,'tag');
    detailHost.replaceChildren(header);
    const meta=document.createElement('dl');meta.className='kv';detailHost.append(meta);
    const expert=task.metadata?.request?.expert;
    if(expert) { text(meta,'dt','分析专家');text(meta,'dd',`${expert.name} · v${expert.version}`); }
    if(expert&&result?.execution?.model) { text(meta,'dt','实际模型');text(meta,'dd',result.execution.model); }
    for(const [label,value] of [['分析模式',RECORD_MODE[mode]],['更新时间',fmt(task.status.timestamp)],['任务 ID',task.id],['流程',flow?.name],['执行版本',flow?.revision||workflow?.version]]){
      if(value){text(meta,'dt',label);text(meta,'dd',value);}
    }
    if(task.metadata?.error){text(detailHost,'h3','失败原因');text(detailHost,'p',[task.metadata.error.code,task.metadata.error.message].filter(Boolean).join(' · '),'warn');}
    const operations=document.createElement('div');operations.className='actions mt-16';detailHost.append(operations);
    if(result?.analysis)operations.append(action('查看报告与证据',()=> {
      if (mode === 'standard' && (result.analysis.expert_review || result.analysis.tool_receipts)) return openRecord(task);
      return window.WorkflowChat?.showTaskReport(task.id,entry.ctx,()=>owns(entry)&&viewing());
    }));
    if(result?.knowledge) {
      const evidence = entry.knowledgePanel ||= document.createElement('section');
      operations.after(evidence);
      operations.append(action('查看知识证据', () => {
        if (!owns(entry) || !viewing()) return;
        window.KnowledgeUI.renderEvidence(evidence, result.knowledge, window.KnowledgeUI.taskReference(task, entry.ctx));
        evidence.scrollIntoView({block:'nearest'});
      }));
    }
    if(window.WorkflowChat?.hasResearchReport(task,entry.events))operations.append(action('下载研究报告',()=>
      window.WorkflowChat.downloadResearchReport(task.id,entry.ctx,()=>owns(entry)&&viewing())));
    if(result?.analysis?.forecast_evidence)operations.append(action('查看预测归档',()=>window.ForecastUI?.openTask(task.id,false,entry.ctx.mode)));
    if(flow?.id||info.conversation_id||workflow||result?.analysis)
      operations.append(action(flow?.id?'打开流程运行':mode==='professional' && workflow?'打开画布运行':
        info.conversation_id?'打开分析会话':'打开分析记录',()=>openRecord(task)));
    if(mode==='professional' && flow?.id)
      operations.append(action('打开画布快照',()=>window.DesktopWorkbench.openTaskRun(task)));
    if(mode!=='legacy'&&['submitted','working'].includes(state))operations.append(action('取消运行',()=>mutate(entry,false)));
    if(mode!=='legacy'&&['completed','failed','canceled'].includes(state))operations.append(action('删除记录',()=>mutate(entry,true)));
    const feedback=text(detailHost,'p',message,'hint');feedback.role='status';
    if(message.includes('失败'))operations.append(action('重新读取详情',()=>loadDetail(entry)));
    drawToolActivity(task);
    const mail=entry.mail||info.mail;
    text(detailHost,'h3','邮件回执','mt-16');
    text(detailHost,'p',mail?[MAIL_STATE[mail.status]||mail.status,mail.id,mail.error?.message].filter(Boolean).join(' · '):info.notify?'当前没有投递回执。':'本轮未请求邮件。','hint');
    if(mail?.deliveries?.length){
      const addresses=document.createElement('ul');detailHost.append(addresses);
      for(const receipt of mail.deliveries)text(addresses,'li',`${receipt.recipient} · ${MAIL_STATE[receipt.status]||receipt.status}`);
    }
    text(detailHost,'h3','执行过程','mt-16');
    const timeline=document.createElement('ol');timeline.className='record-events';timeline.tabIndex=-1;detailHost.append(timeline);
    for(const event of entry.events.values()){
      const item=document.createElement('li');timeline.append(item);
      text(item,'time',shortTime(event.timestamp),'hint');
      text(item,'strong',event.label||event.step||event.kind);
      if(event.status)text(item,'span',progressStates[event.status]||MAIL_STATE[event.status]||
        toolActivityLabels[event.status]||(event.status==='needs_input'?'等待用户处理':event.status),'tag');
      const details=[event.code, ...(Array.isArray(event.summary)?event.summary:[]), event.duration_ms!=null?event.duration_ms+' ms':''].filter(Boolean);
      if(details.length)text(item,'p',details.join(' · '),'hint');
    }
    if(!entry.events.size)text(detailHost,'p','暂无执行事件。','hint');
    if(entry.more)detailHost.append(action('载入更多事件',()=>loadDetail(entry,{append:true})));
    if(result?.workflow_outputs)for(const output of result.workflow_outputs){
      text(detailHost,'h3',output.label||'流程输出','mt-16');
      text(detailHost,'pre',typeof output.value==='string'?output.value:JSON.stringify(output.value,null,2),'record-output');
    }
  }
  async function mutate(entry,remove){
    if(entry.mutating||!owns(entry)||remove&&!confirm('删除这条任务及对应的进度和报告？'))return;
    entry.mutating=true;
    try{
      const value=await request(entry,remove?'':'/cancel',remove?'DELETE':'POST',remove?undefined:{});
      if(!AnalysisMode.sameOwner(entry.scope))return;
      if(remove){
        await window.Workbench?.removedTask(entry.task.id,entry.ctx);
        if(!AnalysisMode.current(entry.scope))return;
        renderRecords();if(owns(entry))closeDetail();
      }else if(AnalysisMode.current(entry.scope)){
        records=records.map(task=>task.id===value.id?value:task);
        renderRecords();
        if(owns(entry)){entry.read?.abort();entry.loading=null;entry.task=value;drawDetail(entry,'已取消运行。');await loadDetail(entry);}
        if(viewing()&&tab==='tasks')loadRecords(true);
      }
    }catch(error){if(owns(entry))drawDetail(entry,error.message+'。可刷新详情核对当前状态后重试。');}
    finally{entry.mutating=false;}
  }
  function setRange(mode){
    const active=AnalysisMode.active();
    const shown=mode==='legacy'||active==='legacy'?'legacy':active;
    const choices=active==='legacy'?['legacy']:[active,'legacy'];
    range.replaceChildren(...choices.map(id=>new Option(RECORD_MODE[id],id)));
    range.value=rangeMode=shown;
    $('desktop-record-scope').hidden=shown!=='legacy';
  }
  function useRange(mode){
    if(mode!=='legacy'&&mode!==AnalysisMode.active())return false;
    if(mode===context().mode)return true;
    remember();
    setRange(mode);
    recordDay='';activity.select('');
    clearDetail();detailHost.hidden=true;
    taskPanel.hidden=tab!=='tasks';
    window.ForecastUI?.identityChanged();
    filterChanged();
    if(tab==='forecasts')window.ForecastUI?.enter();
    return true;
  }
  range.onchange=()=>{
    if(!useRange(range.value))range.value=rangeMode;
    else if(window.ConsoleNavigation.recordRoute())closeDetail();
  };
  $('records-tabs').onclick=event=>{
    const value=event.target.closest('[data-record-tab]')?.dataset.recordTab;
    if(!value)return;
    if(value==='forecasts' && window.ConsoleNavigation.recordRoute()){
      clearDetail();
      window.ConsoleNavigation.recordChanged('',false,true);
    }
    selectTab(value);
  };
  function identityChanged(){
    ++epoch;stopRecordRequest();clearDetail();
    clearTimeout(filterTimer);clearTimeout(recordTimer);recordBusy=false;recordLoaded=false;recordCursor=null;
    const stored=AnalysisMode.read('records-view') || {};
    records=[]; recordFilter=Object.hasOwn(RECORD_FILTER,stored.filter)?stored.filter:'all'; recordQuery=stored.query || ''; counts=null;
    tab=stored.tab==='forecasts'?'forecasts':'tasks'; setRange(stored.range);
    recordDay=/^\d{4}-\d{2}-\d{2}$/.test(stored.day)?stored.day:'';
    resetActivity();
    $('record-query').value=recordQuery;cache.clear();dates.clear();headings.clear();
    selected=lastRow=null; restoreDetail=stored.detail || null;
    scrolls.tasks=stored.scrolls?.tasks || 0;scrolls.forecasts=stored.scrolls?.forecasts || 0;
    detailHost.hidden=true;detailHost.replaceChildren();
    taskPanel.hidden=tab!=='tasks';host.replaceChildren();$('record-count').textContent='尚未读取';$('record-more-wrap').hidden=true;
    receipt('idle');$('record-refresh').disabled=$('record-more').disabled=false;
    window.ForecastUI?.identityChanged();
    if(viewing())view(true);
  }
  window.addEventListener('pagehide',remember);
  return {active:()=>true,revision:()=>epoch,context,query,useRange,identityChanged,render,page,selectTab,view,remember,openDetail,inspectRun,refresh,schedule,filterChanged,
    setActivitySupport(value){activitySupported=value;resetActivity();},
    returnToTasks(){if(selected||window.ConsoleNavigation.recordRoute())closeDetail();else selectTab('tasks');},
    forecastCount(count){if(tab==='forecasts')put($('record-count'),count);},
    loading,
    loaded(warning,values,chart){counts=values;if(chart)activity.load(chart);receipt(warning?'partial':'ready',warning||'记录已更新。');},
    failed(error){if($('record-activity-scroll').hidden)resetActivity('任务数量读取失败，可重新读取记录。');receipt('failed','记录读取失败：'+error+'。当前记录和筛选已保留。');render();},
    finished(){if(tab==='tasks')$('record-refresh').disabled=false;$('record-more').disabled=false;}
  };
})();
