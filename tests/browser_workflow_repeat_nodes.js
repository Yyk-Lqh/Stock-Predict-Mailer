/* Exercise the inline subflow entry and new repeat settings on a disposable console. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable workflow fixture');
  const wait=async (read,message)=>{
    for(let index=0;index<400;index++){
      const value=read();if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  const assert=(condition,message)=>{if(!condition)throw Error(message);};
  const panel=()=>$('desktop-node-config'), history=()=>$('desktop-node-runtime');
  const control=(host,text)=>[...host.querySelectorAll('label')].find(label=>[...label.childNodes].some(node=>
    node.nodeType===Node.TEXT_NODE && node.textContent.trim()===text))?.querySelector('input,select,textarea');
  const set=(field,value,event='input')=>{
    assert(field,'Missing control for '+value);field.value=value;assert(field.value===value,'Cannot set '+value);
    field.dispatchEvent(new Event(event,{bubbles:true}));
  };
  const click=(host,label)=>{
    const button=[...host.querySelectorAll('button')].find(button=>!button.disabled&&button.textContent.trim()===label);
    assert(button,'Missing action '+label);button.click();
  };
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const stage=async stage=>{
    window.workflowRepeatQA={stage};
    await wait(()=>window.workflowRepeatContinue===stage,'Screenshot gate expired '+stage);
  };
  const pick=(host,label,ref)=>{
    host.querySelector('[aria-label="'+label+'"]').click();
    const popup=document.querySelector('.workflow-knowledge-popup:popover-open');
    assert(popup,'Variable picker did not open');
    set(popup.querySelector('input'),ref.split('.').at(-1));
    const button=popup.querySelector('[data-ref="'+ref+'"]');assert(button,'Missing '+ref);button.click();
  };
  const name='循环与迭代浏览器验收', marker='repeat-nodes-reload';
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>!item.closest('.workflow-catalog').hidden&&item.textContent.includes(name));
  const node=(id,type,label,x,config)=>({id,position:{x,y:135},data:{type,label,config}});
  const edge=(source,target)=>({source,target,condition:'always'});
  const show=()=>click($('desktop-focus'),'运行流程');
  const config=id=>DesktopWorkbench.canvasSnapshot().graph.nodes.find(item=>item.id===id).data.config;
  window.workflowRepeatQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat,'Console did not start');
    applyTheme('light',false);DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      click(await wait(directory,'Saved workflow missing'),'打开画布');
      await wait(()=>card('repeat'),'Saved graph missing');
      assert(config('each').parallel===2 && config('repeat').variables[0].value===0,'Settings did not survive refresh');
      select('repeat');$('workflow-node-runtime-tab').click();
      await wait(()=>history().textContent.includes('已满足停止条件') && history().textContent.includes('第 2 轮'),'Loop history missing after refresh');
      await stage('replay');sessionStorage.removeItem(marker);
      window.workflowRepeatQA={stage:'completed',checks:['child editor from canvas','added and connected template','named child result','parallel mode',
        'loop variable and rule','range synchronizes','debug for both nodes','saved workflow','actual rounds and refresh replay']};return;
    }
    const scope={...AnalysisMode.capture(),mode:'professional'};
    const graph={version:2,nodes:[node('start','input','测试输入',25,{fields:[{name:'items',type:'list',required:true,default:[2,3]}]}),
      node('each','iteration','迭代',280,WorkflowNodeUI.defaults('iteration')),
      node('repeat','loop','循环',535,WorkflowNodeUI.defaults('loop')),
      node('out','output','输出',790,{format:'json',fields:[{name:'items',type:'list',required:true,source:'each.value'},
        {name:'value',type:'number',required:true,source:'repeat.count'}]})],edges:[edge('start','each'),edge('each','repeat'),edge('repeat','out')]};
    const draft=await api('workflows/definitions','POST',{name,graph,draft:true},undefined,scope);
    DesktopWorkbench.useDefinition(draft);WorkflowChat.showCanvas();
    await wait(()=>card('each'),'Canvas missing');DesktopWorkbench.fitCanvas();
    select('each');set(control(panel(),'上游变量'),'start.items');
    card('each').querySelector('.workflow-repeat-region button').click();
    const editor=await wait(()=>document.querySelector('.workflow-repeat-dialog[open]'),'Child editor did not open');
    set(control(editor,'局部输入类型'),'number');set(control(editor,'添加子节点'),'template','change');
    const binding=editor.querySelector('[aria-label="选择输入变量来源"]');assert(binding,'Template child was not shown');
    pick(editor,'选择输入变量来源','entry.item');
    click(editor,'子流程输出');pick(editor,'选择输出变量来源',editor.querySelector('[data-child^="child-"]').dataset.child+'.output');
    await stage('child');click(editor,'应用子流程');
    control(panel(),'并行模式').click();set(control(panel(),'并发项数'),'2');click(panel(),'保存节点');
    assert(config('each').body.nodes.length===3 && config('each').result_field==='result','Edited child and output were not saved');
    await stage('iteration');
    select('repeat');click(panel(),'添加循环变量');
    set(control(panel(),'变量名'),'count');set(control(panel(),'类型'),'number');set(control(panel(),'初始值（JSON）'),'0');
    click(panel(),'添加条件');set(control(panel(),'条件变量'),'local.round');set(control(panel(),'比较值（JSON）'),'2');
    set(panel().querySelector('input[type=range]'),'4');
    assert(control(panel(),'最大循环次数').value==='4','Range did not update iteration limit');
    click(panel(),'保存节点');panel().scrollTop=0;await stage('loop');
    $('desktop-workflow-save').click();
    await wait(()=>$('desktop-workflow-message').textContent.includes('已保存可运行版本'),'Repeat graph was not runnable');
    click(await wait(directory,'Saved workflow missing'),'打开画布');await wait(()=>card('each')?.offsetWidth,'Saved canvas missing');
    for(const [id,trace] of [['each','第 2 项'],['repeat','已满足停止条件']]){
      select(id);$('desktop-node-test').click();
      const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug did not open for '+id);
      set(debug.elements.request,JSON.stringify({message:'',parameters:{items:[2,3]}}));debug.requestSubmit();
      await wait(()=>history().textContent.includes(trace)&&history().textContent.includes('SUCCESS'),'Debug trace missing for '+id);
      if(id==='each')await stage('debug');
      document.querySelector('[data-workflow-surface=edit]').click();
    }
    show();const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run did not open');run.requestSubmit();
    await wait(()=>card('out')?.dataset.status==='completed','Workflow did not complete');
    card('repeat').click();await wait(()=>history().textContent.includes('已满足停止条件') && history().textContent.includes('第 2 轮'),'Loop conditions did not stop the flow');
    await stage('runtime');sessionStorage.setItem(marker,'1');window.workflowRepeatQA={stage:'reload'};
  })().catch(error=>{window.workflowRepeatQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,config:panel()?.innerText.slice(0,1400),runtime:history()?.innerText.slice(0,950)};});
})();
