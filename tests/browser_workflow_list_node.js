/* Exercise the list operator through the real professional workflow canvas. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable workflow fixture');
  const wait=async (read,message)=>{
    for(let n=0;n<360;n++){
      const value=read();if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,85));
    }
    throw Error(message);
  };
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const panel=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const control=(host,label)=>[...host.querySelectorAll('label')].find(item=>[...item.childNodes].some(node=>
    node.nodeType===Node.TEXT_NODE && node.textContent.trim()===label))?.querySelector('input,select,textarea');
  const input=(field,value)=>{
    assert(field,'Missing field '+value);field.value=value;assert(field.value===value,'Cannot set '+value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const click=(host,label)=>{
    const button=[...host.querySelectorAll('button')].find(item=>!item.disabled && item.textContent.trim()===label);
    assert(button,'Missing action '+label);button.click();
  };
  const named=label=>panel().querySelector('[aria-label="'+label+'"]');
  const stage=async stage=>{
    window.workflowListQA={stage};
    await wait(()=>window.workflowListContinue===stage,'Screenshot gate expired '+stage);
  };
  const name='列表操作浏览器验收', marker='list-node-reload';
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>!item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  const node=(id,type,label,x,config,y=133)=>({id,position:{x,y},data:{type,label,config}});
  const edge=(source,target)=>({source,target,condition:'always'});
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const config=()=>graph().nodes.find(item=>item.id==='list').data.config;
  window.workflowListQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat,'Console did not start');
    applyTheme('light',false);DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      (await wait(directory,'Saved workflow missing')).click();await wait(()=>card('list'),'Saved list missing');
      assert(config().pipeline.selection.count===2 && config().pipeline.filter.ref==='start.threshold','Settings missing after refresh');
      select('list');$('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('列表处理') && runtime().textContent.includes('SUCCESS'),'History missing after refresh');
      await stage('replay');sessionStorage.removeItem(marker);
      window.workflowListQA={stage:'completed',checks:['filtered array picker','typed comparison variable','Nth and Top exclusive',
        'Top range sync','sort toggle and direction','typed ports','legacy scalar index','saved workflow','debug','full run','reopened settings and history']};
      return;
    }
    const scope={...AnalysisMode.capture(),mode:'professional'};
    const draft=await api('workflows/definitions','POST',{name,draft:true,graph:{version:2,nodes:[
      node('start','input','输入',35,{fields:[
        {name:'values',type:'list',required:true,default:[5,1,8,0,5]},
        {name:'threshold',type:'number',required:true,default:3}]}),
      node('list','list','列表操作',340,WorkflowNodeUI.defaults('list')),
      node('legacy','list','原有索引节点',340,{source:'start.values',operation:'item',start:-1},325),
      node('out','output','输出',680,{format:'json',fields:[{name:'selected',type:'list',required:true,source:'list.result'},
        {name:'legacy_value',type:'any',required:true,source:'legacy.value'}]}),
    ],edges:[edge('start','list'),edge('list','out'),edge('start','legacy'),edge('legacy','out')]}},undefined,scope);
    DesktopWorkbench.useDefinition(draft);WorkflowChat.showCanvas();await wait(()=>card('list'),'Canvas missing');DesktopWorkbench.fitCanvas();
    select('legacy');
    const oldIndex=control(panel(),'索引（从 0 开始）'), oldMode=control(panel(),'沿用原索引及单值输出');
    assert(oldIndex.value==='-1' && oldMode.checked && control(panel(),'元素类型').disabled,'Legacy index was changed on open');
    input(oldIndex,'-2');input(oldIndex,'-1');click(panel(),'保存节点');
    const original=graph().nodes.find(item=>item.id==='legacy').data.config;
    assert(original.operation==='item' && original.start===-1 && !original.pipeline,'Legacy single-value contract changed on save');
    select('list');
    assert(![...named('上游列表').options].some(option=>option.value==='start.threshold'),'Array picker includes a scalar');
    input(named('上游列表'),'start.values');input(control(panel(),'元素类型'),'number');
    named('过滤条件').click();input(control(panel(),'比较条件'),'gt');
    named('插入比较变量').click();
    const pop=await wait(()=>document.querySelector('.workflow-knowledge-popup:popover-open'),'Comparison picker did not open');
    assert(!pop.querySelector('[data-ref="start.values"]'),'Numeric comparison picker includes a list');
    pop.querySelector('[data-ref="start.threshold"]').click();
    assert(control(panel(),'比较值').value==='{{start.threshold}}','Comparison reference did not populate');
    named('取第 N 项').click();input(control(panel(),'项的位置'),'2');
    await stage('nth');
    named('取前 N 项').click();
    assert(!named('取第 N 项').checked,'Nth selection was not turned off');
    input(named('取前 N 项滑块'),'2');
    assert(control(panel(),'项数').value==='2','Range did not update numeric field');
    input(control(panel(),'项数'),'3');assert(named('取前 N 项滑块').value==='3','Numeric field did not update range');
    input(control(panel(),'项数'),'2');
    named('排序').click();panel().querySelector('[data-list-order="desc"]').click();
    click(panel(),'保存节点');
    assert(config().pipeline.selection.mode==='top' && config().pipeline.sort.order==='desc','List stages did not save');
    assert(panel().querySelector('[data-list-order="desc"]').getAttribute('aria-pressed')==='true','Saved sort direction was not selected');
    panel().querySelector('.workflow-list-outputs summary').click();
    assert(panel().querySelector('.workflow-list-outputs').textContent.includes('Array[Number]'),'Array output type is missing');
    await stage('settings');
    (await wait(()=>$('desktop-workflow-save')?.checkVisibility()&&!$('desktop-workflow-save').disabled&&$('desktop-workflow-save'),
      'Workflow save action did not become available')).click();
    await wait(()=>$('desktop-workflow-message').textContent.includes('已保存可运行版本'),'List graph was not runnable');
    (await wait(directory,'Saved workflow missing')).click();await wait(()=>card('list')?.offsetWidth,'Saved canvas missing');
    select('list');$('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug did not open');
    input(debug.elements.request,JSON.stringify({message:'',parameters:{values:[5,1,8,0,5],threshold:3}}));debug.requestSubmit();
    await wait(()=>!debug.closest('dialog')?.open && runtime().textContent.includes('列表处理') &&
      runtime().textContent.includes('"filtered_count": 3') && runtime().textContent.includes('SUCCESS'),'Missing list debug result');
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    click($('desktop-focus'),'运行流程');
    const form=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog not opened');
    form.requestSubmit();
    await wait(()=>card('out')?.dataset.status==='completed','Full workflow did not complete');
    card('list').click();
    await wait(()=>runtime().textContent.includes('"first_record": 8') && runtime().textContent.includes('"last_record": 5'),'Wrong list outputs');
    await stage('result');sessionStorage.setItem(marker,'1');window.workflowListQA={stage:'reload'};
  })().catch(error=>{window.workflowListQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,settings:panel()?.innerText.slice(0,1000),runtime:runtime()?.innerText.slice(0,1000)};});
})();
