/* gstack acceptance against the disposable workflow console. */
(() => {
  if (location.hostname !== '127.0.0.1') throw Error('Use the disposable console fixture');
  const wait=async (check,message)=>{
    for(let index=0;index<400;index++){
      const found=check();if(found)return found;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  const assert=(check,message)=>{if(!check)throw Error(message);};
  const name='文档与变量节点浏览器验收', marker='workflow-data-nodes-reload';
  const field=(name,root=panel())=>[...root.querySelectorAll('label')].find(label=>[...label.childNodes]
    .some(item=>item.nodeType===Node.TEXT_NODE && item.textContent.trim()===name))?.querySelector('input,select');
  const button=(root,label)=>[...root.querySelectorAll('button')].find(control=>!control.disabled && control.textContent.trim()===label);
  const click=(root,label)=>{const target=button(root,label);assert(target,'Missing action '+label);target.click();};
  const set=(control,value)=>{
    assert(control,'Missing input '+value);control.value=value;
    assert(control.value===value,'Input did not accept '+value);control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const panel=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const config=id=>DesktopWorkbench.canvasSnapshot().graph.nodes.find(node=>node.id===id).data.config;
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(card=>
    !card.closest('.workflow-catalog').hidden && card.textContent.includes(name));
  const save=()=>click(panel(),'保存节点');
  const stage=async name=>{
    window.workflowDataNodesQA={stage:name};
    await wait(()=>window.workflowDataNodesContinue===name,'Screenshot gate '+name);
  };
  const pick=(root,label,ref)=>{
    root.querySelector('[aria-label="搜索'+label+'"]').click();
    const popup=document.querySelector('.workflow-knowledge-popup:popover-open');
    assert(popup,'Missing variable picker');
    set(popup.querySelector('input'),ref.split('.').at(-1));
    const choice=popup.querySelector('[data-ref="'+ref+'"]');
    assert(choice,'Variable not listed '+ref);choice.click();
  };
  const node=(id,type,label,x,config)=>({id,position:{x,y:90},data:{type,label,config}});
  const edge=(source,target)=>({source,target,condition:'always'});
  window.workflowDataNodesQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat,'Console did not start');
    applyTheme('light',false);DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      click(await wait(directory,'Saved workflow missing'),'打开画布');
      await wait(()=>card('merge'),'Saved graph missing');
      assert(config('merge').groups.length===2 && config('assign').assignments[1].value===false,'Saved rules not restored');
      select('merge');$('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('各组命中来源') && runtime().textContent.includes('false'),'Aggregation history not replayed');
      await stage('replay');sessionStorage.removeItem(marker);
      window.workflowDataNodesQA={stage:'completed',checks:['typed file picker','named text output','two assignment rules','false constant',
        'two independent groups','saved workflow','three single-node debug runs','document and group receipts','history after refresh']};
      return;
    }
    const scope={...AnalysisMode.capture(),mode:'professional',knowledgeScope:'local',knowledgeLibrary:'default'};
    const doc=await api('knowledge/documents','POST',{filename:'variable-node-review.txt',data:btoa('Synthetic parsed file.'),metadata:{}},undefined,scope);
    const graph={version:2,nodes:[
      node('start','input','上传',40,{fields:[{name:'one',type:'file',required:false},{name:'files',type:'file_list',required:true}]}),
      node('extract','document','文档提取器',285,{}),
      node('assign','assign','变量赋值',530,{name:'notes',value_type:'list',source:'extract.text'}),
      node('merge','aggregate','变量聚合器',775,{mode:'exclusive',value_type:'list',sources:[],empty:'omit'}),
      node('out','output','结果',1020,{format:'json',fields:[
        {name:'notes',type:'list',required:true,source:'merge.notes'},
        {name:'flag',type:'boolean',required:true,source:'merge.flag'}]}),
    ],edges:[{...edge('start','extract'),output:'one',input:'source'},edge('extract','assign'),edge('assign','merge'),edge('merge','out')]};
    await api('workflows/definitions','POST',{name,graph,draft:true},undefined,scope);
    $('workflow-canvas-nav').click();click(await wait(directory,'Draft not found'),'打开画布');
    await wait(()=>card('extract'),'Draft canvas missing');
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    select('extract');pick(panel(),'上游文件引用','start.files');
    assert(panel().textContent.includes('text') && panel().textContent.includes('列表'),'Document type did not update');
    save();assert(config('extract').mode==='list' && config('extract').source_mode==='variable','File selection did not replace the old typed input');
    await stage('document');
    select('assign');panel().querySelector('[aria-label="添加赋值规则"]').click();
    const last=panel().querySelector('.workflow-data-rule:last-child');
    set(field('目标变量名',last),'flag');set(field('目标类型',last),'boolean');
    set(field('赋值操作',last),'set');set(field('固定值（JSON）',last),'false');
    await stage('assign');save();
    assert(config('assign').assignments[0].source==='extract.text' && config('assign').assignments[1].value===false,'Assignment rules did not save');
    select('merge');field('聚合分组').click();
    const groups=()=>[...panel().querySelectorAll('.workflow-data-rule')];
    const first=groups()[0];assert(first,'Enabling grouping did not add a group');
    set(field('分组输出名',first),'notes');click(first,'添加分组变量');pick(first,'分组来源','assign.notes');
    click(panel(),'添加聚合组');
    const second=groups()[1];set(field('分组输出名',second),'flag');set(field('分组类型',second),'boolean');
    click(second,'添加分组变量');pick(second,'分组来源','assign.flag');save();
    assert(config('merge').groups.map(group=>group.name).join(',')==='notes,flag','Named groups did not save');
    await stage('aggregate');
    $('desktop-workflow-save').click();
    await wait(()=>$('desktop-workflow-message').textContent.includes('已保存可运行版本'),'Flow did not save as runnable');
    click(await wait(directory,'Saved workflow missing'),'打开画布');
    await wait(()=>card('extract')?.offsetWidth,'Saved canvas missing');
    for(const [id,evidence] of [['extract','提取记录'],['assign','false'],['merge','各组命中来源']]){
      select(id);$('desktop-node-test').click();
      const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug did not open for '+id);
      set(debug.elements.request,JSON.stringify({message:'单节点调试',parameters:{files:[doc.id]}}));debug.requestSubmit();
      await wait(()=>runtime().textContent.includes(evidence) && runtime().textContent.includes('SUCCESS'),'Debug did not complete for '+id);
      if(id==='extract')await stage('debug');
      document.querySelector('[data-workflow-surface=edit]').click();
    }
    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog missing');
    const files=run.elements.files;
    const option=await wait(()=>[...files.options].find(option=>option.value===doc.id && !option.disabled),'Parsed file not available');
    option.selected=true;run.requestSubmit();
    await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run did not open');
    card('extract').click();
    await wait(()=>runtime().textContent.includes('提取记录') && runtime().textContent.includes('Synthetic parsed file.'),'Extraction evidence missing');
    await stage('runtime');
    card('out').click();
    await wait(()=>runtime().textContent.includes('Synthetic parsed file.') && runtime().textContent.includes('false'),'Expected output not produced');
    sessionStorage.setItem(marker,'1');window.workflowDataNodesQA={stage:'reload'};
  })().catch(error=>{window.workflowDataNodesQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,config:panel()?.innerText.slice(0,1300),runtime:runtime()?.innerText.slice(0,900)};});
})();
