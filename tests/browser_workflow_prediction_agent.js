/* gstack forecast Agent acceptance against browser_console_fixture.py --agent-prediction. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (read,message)=>{
    for(let count=0;count<400;count++){
      const value=await read();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const config=()=>$('desktop-node-config');
  const runtime=()=>$('desktop-node-runtime');
  const card=()=>document.querySelector('[data-workflow-node=agent]');
  const field=key=>config().querySelector('[data-config-key="'+key+'"]');
  const click=(root,title)=>{
    const button=[...root.querySelectorAll('button')].find(item=>item.textContent.trim()===title && !item.disabled);
    assert(button,'Missing action '+title);
    button.click();
  };
  const set=(input,value)=>{
    assert(input,'Expected field for '+value);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const stage=async name=>{
    window.workflowAgentQA={stage:name};
    await wait(()=>window.workflowAgentContinue===name,'Screenshot gate timed out '+name);
  };
  const flowName='预测分析 Agent 验收';
  const flowCard=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(flowName));
  const select=()=>{card().click();$('workflow-node-config-tab').click();};
  window.workflowAgentQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    DesktopWorkbench.setMode('focus');
    if(sessionStorage.getItem('forecast-agent-saved')) {
      $('workflow-canvas-nav').click();
      await wait(()=>flowCard()&&!flowCard().closest('.workflow-catalog').hidden,'Saved forecast flow not in directory');
      flowCard().click();
      await wait(card,'Forecast Agent not restored');
      select();
      assert(field('strategy').value==='function_calling' && field('max_iterations').value==='3','Forecast strategy was not saved');
      assert(field('parameters.temperature').value==='0' && field('template').value.includes('request.subject'),'Forecast Agent parameters lost');
      $('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('16 Tokens'),'Latest forecast Agent run not replayed');
      await stage('replay');
      sessionStorage.removeItem('forecast-agent-saved');
      window.workflowAgentQA={stage:'completed'};
      return;
    }
    applyTheme('dark',false);
    const nodes=['input','validation','analysis','report'].map((type,index)=>({
      id:['start','check','agent','report'][index],position:{x:40+248*index,y:180},
      data:{type,label:type==='analysis'?'Agent 2':WorkflowNodeUI.label(type),
        config:type==='analysis'?{instruction:'复核本轮预测与证据'}:{}}
    }));
    const edges=nodes.slice(1).map((node,index)=>({source:nodes[index].id,target:node.id,condition:'always'}));
    const flow=await api('workflows/definitions','POST',{name:flowName,graph:{version:2,nodes,edges}});
    DesktopWorkbench.useDefinition(flow);WorkflowChat.showCanvas();
    await wait(card,'Forecast Agent not on canvas');
    select();
    assert(!WorkflowNodeUI.isVariable(DesktopWorkbench.canvasSnapshot().graph),'Test did not open the forecast flow');
    assert(card().dataset.variant==='agent' && card().offsetWidth===208 && card().offsetHeight===160,'Forecast card still uses old layout');
    assert($('desktop-workflow-inspector').offsetWidth===360 && !config().querySelector('[name=agent_tools]'),'Forecast inspector still uses old panel');
    assert(field('instruction').value==='复核本轮预测与证据','Existing forecast instruction changed');
    assert(field('strategy').value==='fixed','Old forecast flow did not default to its existing strategy');
    assert(config().textContent.includes('预测分析结果') && config().querySelector('[aria-label="当前轮文件"]').disabled,
      'Forecast output or attachment contract was misrepresented');
    assert($('desktop-node-llm-actions').querySelector('a').pathname.endsWith('/agent'),'Agent documentation link missing');
    if(!$('workflow-node-library').hidden)$('workflow-library-toggle').click();
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('dark');
    applyTheme('light',false);
    config().querySelector('.workflow-agent-strategy-button').click();
    const menu=config().querySelector('.workflow-agent-strategy-picker');
    await stage('strategy');
    click(menu,'ReAct');
    assert(field('strategy').value==='react','Forecast ReAct unavailable');
    config().querySelector('.workflow-agent-strategy-button').click();
    click(menu,'FunctionCalling');
    const model=profiles.find(item=>item.model==='deepseek-v4-flash');
    assert(model,'Fixture model not loaded');
    set(field('model'),model.id);
    config().querySelector('[aria-label="添加工具"]').click();
    const option=await wait(()=>config().querySelector('.workflow-agent-tool-choices button'),'Forecast tool not in picker');
    option.click();
    const toggle=field('tools').querySelector('input');toggle.click();assert(!toggle.checked,'Tool disable failed');toggle.click();
    set(field('template'),'复核 {{request.subject}} 的预测方向');
    set(field('parameters.temperature'),'0');
    click(config(),'保存节点');
    assert(field('strategy').value==='function_calling' && field('template').value.includes('request.subject') &&
      field('parameters.temperature').value==='0','Canvas normalization discarded the saved Agent settings');
    await stage('settings');
    config().querySelector('[data-llm-parameters]').click();
    assert(config().querySelector('.workflow-llm-parameters').matches(':popover-open'),'Forecast model parameter panel did not open');
    await stage('model');
    config().querySelector('[data-llm-parameters]').click();
    $('desktop-workflow-save').click();
    await wait(()=>flowCard() && !flowCard().closest('.workflow-catalog').hidden &&
      DesktopWorkbench.canvasSnapshot().definition?.revision!==flow.revision,'Forecast revision was not saved');
    flowCard().click();
    await wait(()=>card()?.getBoundingClientRect().width,'Saved forecast canvas was not reopened');
    select();
    $('desktop-node-test').click();
    const dialog=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Forecast debug dialog missing');
    const request=sample();request.prediction.prediction_id='browser-agent-prediction';
    set(dialog.elements.request,JSON.stringify(request));dialog.requestSubmit();
    await wait(()=>runtime().textContent.includes('16 Tokens') && runtime().textContent.includes('原生工具调用'),'Forecast native debug did not complete');
    card().click();
    await wait(()=>$('desktop-workflow-inspector').getBoundingClientRect().width,'Forecast debug panel was hidden');
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    document.querySelector('[data-workflow-node=start]').click();
    $('workflow-node-config-tab').click();
    click($('desktop-workflow-inspector'),'编辑流程输入');
    const form=()=>document.querySelector('[data-workflow-prediction-input][open] form');
    await wait(form,'Forecast input editor did not open from the prediction node');
    click(form(),'载入合成示例');
    const context=JSON.parse(form().elements.request.value);
    context.prediction.prediction_id='browser-agent-prediction';
    context.message='复核预测结果';
    set(form().elements.request,JSON.stringify(context));
    form().requestSubmit();
    await wait(()=>!form(),'Saving forecast input did not close the editor');
    click($('desktop-focus'),'运行流程');
    const run=await wait(form,'Forecast run did not open its own input dialog');
    assert(JSON.parse(run.elements.request.value).prediction.prediction_id===context.prediction.prediction_id,
      'Forecast input did not restore for the run');
    assert($('analysis-pane-input').hidden && !$('desktop-focus-data'),'Ordinary materials leaked into forecast editor');
    await stage('prediction-input');
    let id;
    const fetchOriginal=window.fetch;
    window.fetch=async (url,options)=>{
      const response=await fetchOriginal(url,options);
      if (url==='/api/tasks' && options?.method==='POST' && response.ok) id=(await response.clone().json()).id;
      return response;
    };
    let whole;
    try {
      run.requestSubmit();
      whole=await wait(async()=>{
        if (!id) return null;
        const task=await api('tasks/'+encodeURIComponent(id));
        if(task.status.state==='failed')throw Error(task.metadata?.error?.message || 'Forecast run failed');
        return task.status.state==='completed' && task.artifacts[0]?.parts[0]?.data?.analysis && task;
      },'Forecast report was not generated from the canvas');
    } finally { window.fetch=fetchOriginal; }
    card().click();
    await wait(()=>runtime().textContent.includes('16 Tokens'),'Forecast full-run usage missing');
    assert(whole.artifacts[0].parts[0].data.analysis.prediction.prediction_id==='browser-agent-prediction','Forecast report lost input identity');
    await stage('runtime');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('workflow-canvas-nav').click();
    sessionStorage.setItem('forecast-agent-saved','1');
    window.workflowAgentQA={stage:'reload'};
  })().catch(error=>{window.workflowAgentQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,inspector:config()?.innerText.slice(0,800),runtime:runtime()?.innerText.slice(0,800)};});
  return 'Prediction Agent browser acceptance started';
})()
