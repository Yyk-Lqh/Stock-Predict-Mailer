/* Verify retired authoring modes and upgrade a saved revision in a disposable console. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (read,label)=>{
    for(let i=0;i<400;i++){const value=read();if(value)return value;await new Promise(resolve=>setTimeout(resolve,80));}
    throw Error(label);
  };
  const assert=(value,label)=>{if(!value)throw Error(label);};
  const node=(id,type,config)=>({id,position:{x:60,y:80},data:{type,label:id,config}});
  const edge=(source,target)=>({source,target,condition:'always'});
  const config=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const item=key=>graph().nodes.find(node=>node.id===key).data.config;
  const name='新版节点迁移验收';
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>
    !item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  const button=(root,label)=>[...root.querySelectorAll('button')].find(button=>!button.disabled&&button.textContent.trim()===label);
  const click=(root,label)=>{const control=button(root,label);assert(control,'Missing control '+label);control.click();};
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const stage=async stage=>{
    window.workflowUpgradeQA={stage};
    await wait(()=>window.workflowUpgradeContinue===stage,'Screenshot gate expired '+stage);
  };
  const scope=()=>({...AnalysisMode.capture(),mode:'professional'});
  const marker='workflow-upgrade-completed';
  window.workflowUpgradeQA={stage:'starting'};

  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console unavailable');
    applyTheme('light',false);DesktopWorkbench.setMode('focus');
    if(sessionStorage.getItem(marker)){
      $('workflow-canvas-nav').click();
      const flow=await wait(directory,'Workflow missing after refresh');
      assert(button(flow,'在对话中使用'),'Upgraded revision cannot be used in chat');
      click(flow,'打开画布');
      await wait(()=>card('render'),'Upgraded graph missing');
      select('render');assert(item('render').mode==='jinja2','Upgraded configuration did not persist');
      $('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('标记 true') && runtime().textContent.includes('SUCCESS'),'Upgraded run history missing');
      await stage('replay');
      sessionStorage.removeItem(marker);window.workflowUpgradeQA={stage:'completed',
        checks:['nine node configuration upgrades','idempotent migration','published revision gate','named code output','Jinja JSON formatting',
          'scalar loop state','modern human action','named result','saved revision','history replay']};
      return;
    }
    const preview={nodes:[node('start','input',{fields:[]}),
      node('llm','llm',{system:'规则',assistant:'例子',template:'用户 {{start.message}}',format:'text'}),
      node('agent','analysis',{template:'{{start.message}}',format:'text',tools:[]}),
      node('classify','classifier',{source:'start.message',cases:[{id:'blue',label:'蓝色',match:'蓝'}],fallback:false}),
      node('branch','branch',{source:'start.message',cases:[{id:'case1',label:'CASE 1',operation:'contains',match:'甲'}],fallback:true}),
      node('knowledge','knowledge',{limit:4,library:'default',source:'start.message'})],edges:[]};
    const updated=WorkflowNodeUpgrade.graph(preview), values=Object.fromEntries(updated.nodes.map(node=>[node.id,node.data.config]));
    assert(values.llm.messages.map(item=>item.role).join(',')==='system,assistant,user' && !Object.hasOwn(values.llm,'template'),'LLM messages were not upgraded in order');
    assert(values.agent.strategy==='fixed','The Agent was not configured with the current strategy');
    assert(values.classify.strategy==='model' && values.classify.cases[0].id==='blue' && values.classify.cases[0].description.includes('参考关键词'),
      'Classifier output or keywords were lost while switching to the model');
    assert(values.branch.cases[0].conditions[0].operation==='contains'&&values.branch.cases[0].id==='case1','Legacy branch did not retain its choice');
    assert(values.knowledge.libraries[0]==='default'&&!Object.hasOwn(values.knowledge,'library'),'Knowledge used the single-library settings');
    assert(!WorkflowNodeUpgrade.needsUpgrade(updated),'Upgrader is not idempotent');
    assert(Object.hasOwn(preview.nodes[1].data.config,'template'),'Saved graph was mutated in place');

    const body={version:2,nodes:[node('local','input',{fields:[{name:'state',type:'boolean',required:true},{name:'round',type:'number',required:true}]}),
      node('invert','code',{source:'local.state',expression:'not value',value_type:'boolean'}),
      node('state','output',{source:'invert.value',format:'json'})],edges:[edge('local','invert'),{...edge('invert','state'),input:'source'}]};
    const raw={version:2,nodes:[
      node('start','input',{fields:[{name:'flag',type:'boolean',required:true,default:true}]}),
      node('cycle','loop',{source:'start.flag',body,limit:2,until:'round >= 1'}),
      node('calc','code',{source:'start.flag',expression:'value',value_type:'boolean'}),
      node('render','template',{template:'标记 {{calc.value}} / {{cycle.value}}'}),
      node('verify','human',{prompt:'请确认',fields:[],wait_seconds:60}),
      node('out','output',{template:'最终 {{render.value}}',format:'text'})
    ],edges:[edge('start','cycle'),edge('cycle','calc'),edge('calc','render'),edge('render','verify'),edge('verify','out')]};
    await api('workflows/definitions','POST',{name,graph:raw},undefined,scope());
    $('workflow-canvas-nav').click();
    const flow=await wait(directory,'Old revision failed to load');
    assert(flow.textContent.includes('待保存新版') && !button(flow,'在对话中使用'),'Old published version still offered a new chat run');
    await stage('directory');
    click(flow,'打开画布');
    await wait(()=>card('calc'),'Converted canvas missing');
    assert(item('calc').program.includes('def main(value)') && item('calc').bindings[0].source==='start.flag','Old code was not converted');
    assert(item('cycle').result_field==='result' && item('cycle').body.nodes[2].data.config.fields[0].source==='invert.result',
      'The child output lost its scalar result or reference');
    assert(item('render').template.includes('calc.result') && item('render').template.includes('workflow_json'),'Template did not update the scalar reference');
    assert(item('verify').channel==='webapp' && item('verify').actions.length===1,'Old confirmation did not become an action');
    assert(item('out').fields[0].template.includes('render.value') && !Object.hasOwn(item('out'),'template'),'Old text output still has a separate output mode');
    select('calc');
    assert(config().querySelector('[data-config-key=program]') && !config().querySelector('[data-config-key=language]'),'Legacy code selector remains');
    await stage('editor');
    $('desktop-workflow-save').click();
    await wait(()=>!$('desktop-workflow-save').textContent.includes('*') && $('desktop-workflow-message').textContent.includes('已保存可运行版本'),'Upgraded revision did not save');
    click(await wait(directory,'Saved workflow missing'),'打开画布');
    await wait(()=>card('calc')?.offsetWidth,'Saved canvas missing');
    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run form missing');
    run.elements.message.value='验收';run.requestSubmit();
    await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run view unavailable');
    card('verify').click();
    const response=await wait(()=>{
      const failed=['cycle','calc','render'].find(id=>card(id)?.dataset.status==='failed');
      if(failed){card(failed).click();throw Error('Upgraded '+failed+' failed\n'+runtime().innerText.slice(0,1200));}
      return runtime().querySelector('[data-action=confirm]');
    },'Current human action missing');
    response.click();
    await wait(()=>card('out').dataset.status==='completed','Converted workflow did not complete');
    card('out').click();
    await wait(()=>runtime().textContent.includes('最终 标记 true / false'),'Named computed output or scalar loop state missing');
    await stage('runtime');
    sessionStorage.setItem(marker,'1');window.workflowUpgradeQA={stage:'reload'};
  })().catch(error=>{window.workflowUpgradeQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,config:config()?.innerText.slice(0,900)};});
  return 'Workflow node upgrade acceptance started';
})()
