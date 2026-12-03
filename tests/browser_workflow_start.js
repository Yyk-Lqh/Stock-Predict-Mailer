/* Run via gstack browse eval in the disposable console at port 18794. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18794') throw Error('Use the disposable workflow fixture');
  const wait = async (predicate, message) => {
    for (let i=0; i<450; i++) {
      const value=predicate();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const button=(host,label)=>[...host.querySelectorAll('button')].find(el=>el.textContent.trim()===label&&!el.hidden&&!el.disabled);
  const press=(host,label)=>{const action=button(host,label);assert(action,'Missing action: '+label);action.click();};
  const set=(control,value)=>{
    assert(control,'Input unavailable for '+value);control.value=value;
    control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const panel=()=>$('desktop-node-config');
  const field=(label,host=panel())=>[...host.querySelectorAll('label')].find(el=>[...el.childNodes]
    .some(item=>item.nodeType===Node.TEXT_NODE&&item.textContent.trim()===label))?.querySelector('input,select,textarea');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const ui=part=>$('workflow-chat-'+part);
  const stage=async name=>{
    window.workflowStartQA={stage:name};
    await wait(()=>window.workflowStartContinue===name,'Screenshot gate timed out: '+name);
  };
  const pick=(kind, index=0)=>{
    const item=$('workflow-node-library').querySelector('[data-node-type="'+kind+'"]:not(:disabled):not([hidden])');
    assert(item,'Node unavailable: '+kind);item.click();
    return graph().nodes.filter(node=>node.data.type===kind)[index];
  };
  const add=(origin,port,kind,index)=>{
    card(origin.id).querySelector('.out[data-port="'+port+'"]').click();
    return pick(kind,index);
  };
  const save=()=>press(panel(),'保存节点');
  const jinja=ref=>'{{ vars['+JSON.stringify(ref)+'] | workflow_json }}';
  const template=()=>panel().querySelector('[data-config-key=template]');
  const selectOutput=ref=>{
    panel().querySelector('[aria-label="添加输出变量"]').click();
    set(panel().querySelector('[aria-label="输出变量名"]'),'result');
    panel().querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const flowName='资料与分支验收';
  const runForm=()=>document.querySelector('[data-workflow-run-form][open] form');
  const latest=()=>ui('messages').querySelector('.wfchat-run:last-child');
  const configureField=(name,label,kind,initial,description,options)=>{
    press(panel(),'添加字段');
    const row=panel().querySelector('.workflow-config-row:last-child');
    set(field('变量名',row),name);set(field('显示标签',row),label);set(field('值类型',row),kind);
    if(initial!==undefined)set(field('默认值（JSON，可留空）',row),JSON.stringify(initial));
    if(description)set(field('说明',row),description);
    if(options)set(field('选项（每行一项）',row),options.join('\n'));
    return row;
  };
  const verify=async()=>{
    await wait(()=>memoryKey&&window.WorkflowChat&&$('workflow-canvas-nav'),'Console did not initialize');
    await DesktopWorkbench.setMode('hall');set($('conversation-message'),'普通模式独立草稿');
    await DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    await wait(()=>$('wfcat-new')&&!document.querySelector('.workflow-catalog').hidden,'Workflow directory unavailable');
    $('wfcat-new').click();$('workflow-canvas-empty').click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Node library unavailable');
    assert($('workflow-node-library').textContent.includes('Webhook 触发'),'Trigger status missing');
    const start=pick('input');
    configureField('route','选择路径','select','行情','决定本轮使用的处理路径',['行情','财报']);
    configureField('count','数量','number',0);
    configureField('enabled','复核开关','boolean',false);
    configureField('rules','约束','object');
    const fixed=configureField('market','市场','short','本地');
    field('隐藏并预填',fixed).click();
    configureField('document','参考文件','file',undefined,'从默认知识库选择已处理的文件');
    save();
    assert(graph().nodes[0].data.config.fields.length===6,'Input fields did not save');
    card(start.id).click();
    panel().querySelector('.workflow-config-row:first-child').open=true;
    await stage('input');
    const route=add(start,'value','branch');
    press(panel(),'＋ ELIF');
    const outlets=[...panel().querySelectorAll('.workflow-branch-group')];
    for(const [index,label] of ['行情','财报'].entries()){
      const group=outlets[index];press(group,'＋ 添加条件');
      const row=group.querySelector('.workflow-branch-condition');
      set(row.querySelector('[aria-label="条件变量"]'),start.id+'.route');
      set(row.querySelector('[aria-label="运算符"]'),'equals');
      set(row.querySelector('[aria-label="比较值"]'),label);
    }
    save();
    const [aPort,bPort]=graph().nodes.find(node=>node.id===route.id).data.config.cases;
    const quote=add(route,aPort.id,'template',0);
    panel().querySelector('[aria-label="删除输入变量"]').click();
    set(field('节点名称'),'行情路径');
    set(template(),`行情 ${jinja(start.id+'.market')} ${jinja(start.id+'.count')} ${jinja(start.id+'.enabled')}`);save();
    const filing=add(route,bPort.id,'template',1);
    panel().querySelector('[aria-label="删除输入变量"]').click();
    set(field('节点名称'),'财报路径');
    set(template(),`财报 ${jinja(start.id+'.rules')}`);save();
    const merge=add(quote,'value','aggregate');
    set(field('汇合方式'),'exclusive');
    const connect=panel().querySelector('.desktop-flow-connect');
    set(connect.elements.source,filing.id);
    connect.elements.source.dispatchEvent(new Event('change',{bubbles:true}));
    set(connect.elements.target,merge.id);
    connect.elements.target.dispatchEvent(new Event('change',{bubbles:true}));
    connect.requestSubmit();
    card(merge.id).click();
    set(field('汇合方式'),'exclusive');
    for(const source of [quote,filing]) {
      press(panel(),'添加聚合来源');
      set(field('上游变量',panel().querySelector('.workflow-config-row:last-child')),source.id+'.value');
    }
    save();
    assert(graph().edges.some(link=>link.source===filing.id&&link.target===merge.id),'Second branch not connected');
    const out=add(merge,'value','output',0);
    set(field('节点名称'),'分支结果');
    selectOutput(merge.id+'.value');save();
    const extraction=add(start,'document','document');
    set(field('上游文件引用'),start.id+'.document');save();
    add(extraction,'value','output',1);
    set(field('节点名称'),'资料摘录');
    selectOutput(extraction.id+'.value');save();
    DesktopWorkbench.fitCanvas();
    card(merge.id).click();
    await stage('merge');

    card(filing.id).click();
    set(template(),jinja('missing.value'));save();
    press($('desktop-focus'),'校验流程');
    const issue=await wait(()=>[...window.document.querySelectorAll('dialog.workflow-issues[open] button')]
      .find(el=>el.textContent.includes('变量引用无效')),'Missing error diagnosis');
    issue.click();
    assert(template().getAttribute('aria-invalid')==='true','Issue did not locate template field');
    await stage('error');
    set(template(),`财报 ${jinja(start.id+'.rules')}`);save();

    const scope={...AnalysisMode.capture(),knowledgeScope:'local',knowledgeLibrary:'default'};
    const file=await api('knowledge/documents','POST',{filename:'workflow-qa.txt',data:btoa('Reviewed synthetic reference.'),metadata:{}},undefined,scope);
    for(let i=0;i<50;i++) {
      const result=await api('knowledge/documents','GET',undefined,undefined,scope);
      if(result.items.some(item=>item.id===file.id&&item.status==='ready'))break;
      await new Promise(resolve=>setTimeout(resolve,120));
    }
    press($('desktop-focus'),'运行流程');
    const form=await wait(runForm,'Canvas run input form did not open');
    form.requestSubmit();
    assert(form.querySelector('[role=status]').textContent.includes('约束'),'Required field feedback missing');
    assert(form.elements.count.value==='0'&&form.elements.enabled.value==='false','Falsy defaults were dropped');
    await wait(()=>[...form.elements.document.options].some(option=>option.value===file.id&&!option.disabled),'Ready document not listed');
    set(form.elements.document,file.id);set(form.elements.rules,'{}');set(form.elements.message,'画布运行');
    form.requestSubmit();
    await wait(()=>$('desktop-node-runtime').textContent.includes('行情 本地 0 false')&&
      $('desktop-node-runtime').textContent.includes('Reviewed synthetic reference.'),'Canvas outputs missing');
    window.document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const dialog=await wait(()=>window.document.querySelector('dialog.workflow-chat-dialog[open]'),'Save dialog did not open');
    set(dialog.querySelector('[name=name]'),flowName);dialog.querySelector('form').requestSubmit();
    const saved=await wait(()=>[...window.document.querySelectorAll('.wfcat-card')].find(el=>el.textContent.includes(flowName)),'Saved card missing');
    press(saved,'在对话中使用');
    await wait(()=>ui('choose').textContent===flowName&&!ui('send').disabled,'Saved dialog flow unavailable');
    await wait(()=>!ui('send').disabled&&[...ui('input-document').options].some(option=>option.value===file.id&&!option.disabled),
      'Chat file unavailable');
    assert(!ui('input-market'),'Prefill was exposed in chat');
    set(ui('input-route'),'财报');set(ui('input-rules'),'{}');set(ui('input-document'),file.id);set(ui('message'),'对话运行');
    ui('send').click();
    await wait(()=>{
      if(ui('feedback').classList.contains('warn')&&ui('feedback').textContent)throw Error(ui('feedback').textContent);
      return latest()?.textContent.includes('财报 {}')&&latest()?.textContent.includes('Reviewed synthetic reference.');
    },'Chat outputs missing');
    assert(!latest().querySelector('details[data-step="'+quote.id+'"]'),'Inactive path appeared in the chat timeline');
    await stage('timeline');
    press(latest(),'在画布查看本次运行');
    await wait(()=>card(out.id)?.dataset.status==='completed','Saved run could not open from chat');
    ui('nav').click();await DesktopWorkbench.setMode('hall');
    await wait(()=>$('conversation-message').value==='普通模式独立草稿','Mode switch erased standard draft');
    sessionStorage.setItem('workflow-start-qa-flow',flowName);
    window.workflowStartQA={stage:'passed'};
  };
  const restore=async name=>{
    await wait(()=>memoryKey&&$('workflow-canvas-nav'),'Console did not initialize after reload');
    DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    const saved=await wait(()=>[...document.querySelectorAll('.wfcat-card')].find(el=>el.textContent.includes(name)&&!el.closest('.workflow-catalog').hidden),
      'Flow card not restored');
    saved.click();
    await wait(()=>graph().nodes.some(node=>node.data.type==='aggregate'),'Saved aggregator not restored');
    assert(graph().nodes.find(node=>node.data.type==='aggregate').data.config.mode==='exclusive','Aggregation mode lost after reload');
    assert(graph().nodes.find(node=>node.data.type==='input').data.config.fields.some(field=>field.widget==='select'),'Input definition lost after reload');
    assert(graph().edges.length===8,'Saved links were lost after reload');
    const start=graph().nodes.find(node=>node.data.type==='input');
    const other=graph().nodes.find(node=>node.data.type==='template');
    const menu=()=>[...document.querySelectorAll('.canvas-context-menu:not([hidden])')].find(item=>item.checkVisibility());
    const right=id=>{
      const node=card(id), rect=node.getBoundingClientRect();
      node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:rect.left+15,clientY:rect.top+15,button:2}));
      return menu();
    };
    const changeType=id=>{
      const action=[...right(id).querySelectorAll('[role=menuitem]')].find(item=>item.firstElementChild?.textContent==='更改节点');
      assert(action&&!action.disabled,'Change node type action missing for '+id);action.click();
    };
    changeType(start.id);
    assert($('workflow-node-library').textContent.includes('当前入口连接 2 条线'),'Entry replacement did not show the affected links');
    const previousConfirm=window.confirm;
    window.confirm=()=>true;
    try {
      const remove=[...right(start.id).querySelectorAll('button')].find(item=>item.firstElementChild?.textContent==='删除');
      assert(remove,'Delete action missing from entry menu');
      remove.click();
      changeType(other.id);
      pick('input');
      assert(graph().nodes.find(node=>node.data.type==='input')?.id===other.id,'Repair did not retain the replacement node ID');
      $('desktop-workflow-undo').click();
      $('desktop-workflow-undo').click();
      assert(graph().nodes.some(node=>node.id===start.id&&node.data.type==='input')&&graph().edges.length===8,
        'Entry replacement and deletion were not reversible');
    } finally {
      window.confirm=previousConfirm;
    }
    sessionStorage.removeItem('workflow-start-qa-flow');
    window.workflowStartQA={stage:'restored'};
  };
  const previous=sessionStorage.getItem('workflow-start-qa-flow');
  window.workflowStartQA={stage:'starting'};
  (previous?restore(previous):verify()).catch(error=>{window.workflowStartQA={stage:'failed',error:error.stack};});
  return 'Workflow input and aggregation acceptance started';
})()
