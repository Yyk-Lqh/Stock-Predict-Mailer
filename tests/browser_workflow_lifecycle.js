/* gstack acceptance on the disposable workspace seeded with synthetic forecasts. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18794') throw Error('Use the disposable workflow fixture');
  const wait=async (test,message)=>{
    for(let i=0;i<300;i++){
      const value=test();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,90));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const ui=part=>$('workflow-chat-'+part);
  const latest=()=>ui('messages').querySelector('.wfchat-run:last-child');
  const button=(root,label)=>[...root.querySelectorAll('button')].find(item=>item.textContent.trim()===label&&!item.hidden&&!item.disabled);
  const set=(control,value)=>{control.value=value;control.dispatchEvent(new Event('input',{bubbles:true}));};
  const scope=()=>({...AnalysisMode.capture(),mode:'professional',knowledgeScope:'local'});
  const path='workflows/definitions';
  const create=(name,graph,options={})=>api(path,'POST',{name,graph,...options},undefined,scope());
  const waiting=()=>latest()?.querySelector('.workflow-human-action');
  const publishNode=(id,type,config)=>({id,data:{type,label:id,config}});
  const resumeKey='workflow-human-reload';
  const pausedSteps=['start','each','sum','loop','approval'];
  const expectSteps=(expected)=>{
    const actual=[...latest().querySelectorAll('.wfchat-timeline details[data-step]')].map(step=>step.dataset.step);
    assert(actual.join(',')===expected.join(','),'Unexpected chat timeline: '+actual.join(','));
  };
  const launch=async (message,items)=>{
    await wait(()=>!ui('send').disabled,'Chat send did not become available');
    const old=latest()?.dataset.run;
    set(ui('message'),message);set(ui('input-items'),JSON.stringify(items));ui('send').click();
    return wait(()=>latest()?.dataset.run!==old&&latest()?.dataset.run,'New run unavailable');
  };
  async function prediction() {
    const data=sample(), p=data.prediction;
    p.prediction_id='browser-workflow-'+crypto.randomUUID();
    p.horizon={value:24,unit:'hours'};
    const target=new Date(Date.parse(p.generated_at)+86400000).toISOString();
    const evaluation_definition={schema_version:'1',target_at:target,timezone:'Asia/Shanghai',metric:'close_unadjusted',
      unit:'CNY',flat_tolerance:.1,reference:{value:10,observed_at:p.generated_at,available_at:p.generated_at,source:'合成验收资料',synthetic:true}};
    const settings=await api('settings','GET');
    const mail={...settings.mail,transport:'file',recipient_allowlist:['workflow-qa@example.invalid'],allow_synthetic:true};
    const model=await api('models','POST',{name:'预测验收 Mock',provider:'mock'});
    await api('settings','PUT',{...settings,mail,default_model_id:model.id});
    $('workflow-canvas-nav').click();
    const systemAction=await wait(()=>{
      const card=[...document.querySelectorAll('.wfcat-card')].find(item=>
        item.checkVisibility()&&item.querySelector('h3')?.textContent==='系统分析流程');
      return card&&button(card,'在对话中使用');
    },'Built-in system template is not ready');
    systemAction.click();
    await wait(()=>ui('input-prediction')&&!ui('send').disabled,'Built-in system form missing');
    set(ui('message'),'按默认流程检查合成预测');
    for(const key of ['prediction','context','chart_data'])set(ui('input-'+key),JSON.stringify(data[key]));
    ui('form').requestSubmit();
    const builtIn=await wait(()=>latest()?.dataset.run,'Built-in system run missing');
    const builtInTask=await terminal(builtIn);
    assert(builtInTask?.status.state==='completed'&&builtInTask.metadata.workflow.flow?.id==='system',
      'The built-in system template did not complete');
    assert(builtInTask.artifacts[0].parts[0].data.analysis.charts.length===2,'The system report did not consume both charts');
    const {system}=await api('workflows/catalog');
    const flow=await create('预测分析历史验收',system,{
      inputs:{prediction:true,context:false,chart_data:false,evaluation_definition:false,notify:false,recipients:false}
    });
    const run=await api(path+'/'+flow.id+'/runs','POST',{revision:flow.revision,key:crypto.randomUUID(),
      message:'核对合成预测与图表',parameters:{...data,evaluation_definition,notify:true,recipients:['workflow-qa@example.invalid']}},
      undefined,scope());
    async function terminal(id) {
      for(let i=0;i<140;i++){
        const value=await api('tasks/'+id,'GET',undefined,undefined,scope());
        if(['completed','failed','canceled'].includes(value.status.state))return value;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
    }
    const task=await terminal(run.id);
    assert(task?.status.state==='completed',task?.metadata?.error?.message || 'Prediction run unavailable');
    const result=task.artifacts[0].parts[0].data;
    assert(result.analysis.charts.length&&result.analysis.forecast_evidence?.forecast_id,'Chart or forecast archive missing');
    assert(result.mail?.status==='simulated','File delivery receipt missing');
    const updated=structuredClone(flow.graph);
    updated.nodes.find(node=>node.id==='charts').data.label='更新后的图表节点';
    const next=await api(path+'/'+flow.id,'PUT',{name:flow.name,graph:updated,inputs:flow.inputs,base_revision:flow.revision},
      undefined,scope());
    assert(next.revision!==flow.revision,'A new revision was not created');
    await WorkflowChat.openTask(task);
    const report=await wait(()=>latest()&&button(latest(),'打开报告'),'Report action missing in historical record');
    report.click();
    await wait(()=>document.querySelector('iframe.wfchat-report')?.srcdoc.includes('DEMO.SZ'),'Stored report did not open');
    document.querySelector('iframe.wfchat-report').closest('dialog').close();
    const open=await wait(()=>button(latest(),'在画布查看本次运行'),'Historical canvas action missing');
    open.click();
    const charts=await wait(()=>document.querySelector('[data-workflow-node="charts"][data-status="completed"]'),
      'Historical charts not marked complete');
    assert(!charts.textContent.includes('更新后的图表节点'),'History opened the current revision instead of the run snapshot');
    assert(document.querySelector('[data-workflow-node="delivery"][data-status="completed"]'),'Historical delivery status absent');
    const legacy=await api('tasks','POST',{...data,workflow:{mode:'custom',key:crypto.randomUUID(),graph:flow.graph}},undefined,scope());
    const old=await terminal(legacy.id);
    assert(old?.status.state==='completed'&&!old.metadata.workflow.flow,'Run did not exercise the legacy graph match');
    await WorkflowChat.openDefinition(flow.id);
    const row=await wait(()=>ui('history').querySelector(`button[data-run="${legacy.id}"]`),'Legacy run missing from flow history');
    row.click();
    const replay=await wait(()=>latest()?.dataset.run===legacy.id&&button(latest(),'在画布查看本次运行'),'Legacy run has no canvas action');
    replay.click();
    const oldCharts=await wait(()=>document.querySelector('[data-workflow-node="charts"][data-status="completed"]'),
      'Legacy run did not open on the canvas');
    assert(!oldCharts.textContent.includes('更新后的图表节点'),'Legacy run did not restore its original graph');
    return {builtIn,forecast:result.analysis.forecast_evidence.forecast_id,charts:result.analysis.charts.length,mail:result.mail.status,legacy:true};
  }
  async function start() {
    await wait(()=>memoryKey&&window.WorkflowChat,'Console did not initialize');
    if(sessionStorage.getItem(resumeKey)){
      const form=await wait(waiting,'Waiting task did not restore after page reload');
      expectSteps(pausedSteps);
      set(form.querySelector('textarea'),'浏览器复核');form.requestSubmit();
      await wait(()=>latest()?.querySelector('.wfchat-output')?.textContent.includes('浏览器复核'),'Original task did not resume');
      expectSteps([...pausedSteps,'output']);
      sessionStorage.removeItem(resumeKey);
      const results=await prediction();
      window.workflowLifecycleQA={stage:'passed',...results};
      return;
    }
    DesktopWorkbench.setMode('focus');
    const nodes=[
      publishNode('start','input',{fields:[{name:'items',type:'list',required:true,default:[2,3]}]}),
      publishNode('each','iteration',{source:'start.items',expression:'item',limit:4,on_error:'stop'}),
      publishNode('sum','code',{source:'each.value',expression:'value[0] + value[1]',value_type:'number'}),
      publishNode('loop','loop',{source:'sum.value',expression:'state + 1',until:'state >= 8',limit:3}),
      publishNode('approval','human',{prompt:'填写合成数据复核人',wait_seconds:150,fields:[{name:'reviewer',type:'text',required:true}]}),
      publishNode('output','output',{source:'approval.reviewer',format:'text'})
    ];
    const graph=WorkflowNodeUpgrade.graph({version:2,nodes,
      edges:nodes.slice(1).map((node,i)=>({source:nodes[i].id,target:node.id}))});
    const flow=await create('循环与人工介入验收',graph);
    await WorkflowChat.openDefinition(flow.id);
    await launch('上限验收',[0,0]);
    await wait(()=>latest()?.textContent.includes('达到 3 轮上限'),'Loop failure missing from history');
    expectSteps(pausedSteps.slice(0,-1));
    await launch('取消验收',[2,3]);
    await wait(waiting,'Human continuation was not offered');
    button(latest(),'取消运行').click();
    await wait(()=>latest()?.querySelector('.wfchat-run-head strong')?.textContent==='已取消','Cancellation not acknowledged');
    await launch('',[2,3]);
    await wait(waiting,'Second human continuation was not offered');
    expectSteps(pausedSteps);
    sessionStorage.setItem(resumeKey,'1');
    window.workflowLifecycleQA={stage:'reload'};
  }
  window.workflowLifecycleQA={stage:'starting'};
  start().catch(error=>{window.workflowLifecycleQA={stage:'failed',error:error.stack,feedback:ui('feedback')?.textContent};});
  return 'Workflow lifecycle acceptance started';
})()
