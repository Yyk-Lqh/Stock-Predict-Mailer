/* gstack browser acceptance against the disposable console fixture. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (test,message)=>{
    for(let attempt=0;attempt<400;attempt++){
      const result=test();if(result)return result;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error(message);
  };
  const assert=(condition,message)=>{if(!condition)throw Error(message);};
  const panel=()=>$('desktop-node-config'), history=()=>$('desktop-node-runtime');
  const canvas=()=>$('desktop-focus'), graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const field=key=>panel().querySelector('[data-config-key="'+key+'"]');
  const card=id=>document.querySelector('[data-workflow-node="'+CSS.escape(id)+'"]');
  const set=(control,value)=>{
    assert(control,'Missing control for '+value);control.value=value;
    assert(control.value===value,'Missing option: '+value);
    control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const action=(host,label)=>{
    const button=[...host.querySelectorAll('button')].find(item=>item.textContent.trim()===label&&!item.disabled);
    assert(button,'Missing action: '+label);button.click();
  };
  const stage=async name=>{
    window.workflowSubgraphQA={stage:name};
    await wait(()=>window.workflowSubgraphContinue===name,'Screenshot gate expired: '+name);
  };
  const defaults=new URLSearchParams(location.search).has('child-default');
  const name=defaults?'子流程代码重试验收':'逐项与循环子流程验收', marker='workflow-subgraph-saved:'+name;
  const saved=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(name)&&
    !item.closest('.workflow-catalog').hidden);
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const file=(control,data)=>{
    const transfer=new DataTransfer();
    transfer.items.add(new File([JSON.stringify(data)],'workbench-export.json',{type:'application/json'}));
    control.files=transfer.files;control.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const node=(id,type,label,x,y,config)=>({id,position:{x,y},data:{type,label,config}});
  const edge=(source,target)=>({source,target,output:'value'});
  const spec=(name,type)=>({name,type,required:true});
  const body=(value,type,count,expression)=>({version:2,nodes:[
    node('start','input','子流程输入',20,80,{fields:[spec(value,type),spec(count,'number')]}),
    node('compute','code','子流程计算',300,80,{source:'start.'+value,expression,value_type:type}),
    node('output','output','子流程输出',580,80,{source:'compute.value',format:'json'}),
  ],edges:[edge('start','compute'),edge('compute','output')]});
  const chooseBody=async (id,graph)=>{
    select(id);
    const mode=[...panel().querySelectorAll('select')].find(item=>Array.from(item.options).some(option=>option.value==='body'));
    set(mode,'body');
    action(panel(),'保存节点');
    assert(panel().querySelector('.workflow-node-feedback').textContent.includes('请选择子流程文件'),'Missing file was accepted');
    file(field('body'),graph);
    await wait(()=>panel().textContent.includes('3 个节点 · 2 条连线'),'Child workflow did not import');
  };
  const showTrace=label=>{
    const round=[...history().querySelectorAll('details')].find(item=>item.firstElementChild.textContent.startsWith(label));
    assert(round,'Missing child trace: '+label);
    round.open=true;round.parentElement.scrollIntoView({block:'start'});
  };

  async function verify(){
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    applyTheme('light',false);
    DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      (await wait(saved,'Saved workflow did not reload')).click();
      await wait(()=>card('loop'),'Loop card did not reload');
      select('loop');
      assert(graph().nodes.find(item=>item.id==='loop').data.config.body.nodes.length===3,'Child graph missing from saved revision');
      $('workflow-node-runtime-tab').click();
      await wait(()=>history().textContent.includes('已满足停止条件'),'Saved loop history missing');
      assert(history().textContent.includes('子流程计算'),'Child trace missing on reload');
      assert($('desktop-node-state').textContent==='已完成','History badge disagrees with the saved node result');
      showTrace('第 1 轮');
      await stage('replay');
      if(defaults){
        select('each');$('workflow-node-runtime-tab').click();
        await wait(()=>history().textContent.includes('使用默认值'),'Default exit did not replay');
        showTrace('第 2 项');
        assert(history().textContent.includes('第 2 次')&&history().textContent.includes('WORKFLOW_EXPRESSION'),
          'Child code attempts did not replay');
        await stage('child-default');
      }
      sessionStorage.removeItem(marker);
      window.workflowSubgraphQA={stage:'completed',checks:['file import','per-item policy','debug','saved child revision',
        'full run','loop termination','child events','reload and replay']};
      return;
    }
    const fresh=await wait(()=>$('wfcat-new')&&!$('wfcat-new').closest('.workflow-catalog').hidden&&$('wfcat-new'),'Directory missing');
    fresh.click();
    const nodes=[
      node('start','input','输入',55,150,{fields:[{...spec('items','list'),default:[2,0]}]}),
      node('each','iteration','逐项运行',305,150,{source:'start.items',expression:'item',limit:4,on_error:'stop'}),
      node('loop','loop','循环运行',555,150,{source:'each.value',expression:'state',until:'state[0] <= 5',limit:3}),
      node('output','output','结果',805,150,{source:'loop.value',format:'json'}),
    ];
    file($('desktop-workflow-file'),{version:2,nodes,edges:[edge('start','each'),edge('each','loop'),edge('loop','output')]});
    await wait(()=>card('loop'),'Parent graph did not import');
    DesktopWorkbench.fitCanvas();
    const children=body('item','number','index','12 / value');
    if(defaults){
      children.nodes[1].data.config={bindings:[{name:'item',source:'start.item'}],fields:[spec('result','number')],
        program:"def main(item):\n    return {'result': 12 / item}",retry:{count:1,delay_ms:0},
        on_error:{mode:'default',output:{result:0}}};
      children.nodes[2].data.config.source='compute.result';
    }
    await chooseBody('each',children);
    set(field('on_error'),'null');
    action(panel(),'保存节点');
    assert(graph().nodes.find(item=>item.id==='each').data.config.on_error==='null','Failure policy did not save');
    await stage('iteration-settings');
    await chooseBody('loop',body('state','list','round','[value[0] - 1, value[1]]'));
    action(panel(),'保存节点');
    await stage('loop-settings');
    assert(await DesktopWorkbench.checkWorkflow(),'Configured parent did not validate');
    select('each');$('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug form missing');
    set(debug.elements.request,JSON.stringify({message:'',parameters:{items:[2,0]}}));debug.requestSubmit();
    await wait(()=>history().textContent.includes('第 2 项')&&history().textContent.includes(defaults?'使用默认值':'除数不能为零'),
      'Debug child history missing');
    showTrace('第 2 项');
    await stage('debug');

    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const naming=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open] form'),'Save form missing');
    set(naming.elements.name,name);naming.requestSubmit();
    (await wait(saved,'Saved version did not appear')).click();
    await wait(()=>card('loop'),'Saved canvas missing');
    action(canvas(),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run form missing');
    run.requestSubmit();
    await wait(()=>card('output')?.dataset.status==='completed','Final output node did not complete');
    card('loop').click();
    await wait(()=>history().textContent.includes('已满足停止条件')&&history().textContent.includes('第 1 轮'),'Loop termination missing');
    showTrace('第 1 轮');
    assert(history().textContent.replace(/\s+/g,'').includes(defaults?'[5,0]':'[5,null]'),'Unexpected loop state');
    await stage('run');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('workflow-canvas-nav').click();
    sessionStorage.setItem(marker,'1');
    window.workflowSubgraphQA={stage:'reload'};
  }
  window.workflowSubgraphQA={stage:'starting'};
  verify().catch(error=>{window.workflowSubgraphQA={stage:'failed',message:error.message,stack:error.stack,
    feedback:$('desktop-workflow-message')?.textContent};});
})()
