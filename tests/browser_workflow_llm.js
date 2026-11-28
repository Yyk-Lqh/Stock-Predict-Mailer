/* Run with gstack browse on a disposable browser_console_fixture.py. */
(() => {
  if (location.hostname!=='127.0.0.1') throw Error('Use the disposable workflow fixture');
  const wait=async (read,message)=>{
    for(let n=0;n<220;n++){
      const value=read();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,65));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const panel=()=>$('desktop-node-config');
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const kind=type=>graph().nodes.find(node=>node.data.type===type);
  const field=key=>panel().querySelector('[data-config-key="'+key+'"]');
  const button=(root,label)=>[...root.querySelectorAll('button')].find(item=>item.textContent.trim()===label&&!item.disabled&&!item.hidden);
  const click=(root,label)=>{
    const item=button(root,label);assert(item,'Missing action '+label);item.click();
  };
  const set=(control,value)=>{
    assert(control,'Missing field for '+value);
    control.value=value;control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const pick=type=>{
    const row=$('workflow-node-library').querySelector('[data-node-type="'+type+'"]');
    assert(!row.disabled&&!row.hidden,'Unavailable node '+type);row.click();return kind(type);
  };
  const add=(source,type,port='value')=>{
    card(source.id).querySelector('.out[data-port="'+port+'"]').click();return pick(type);
  };
  const stage=async name=>{
    window.workflowLlmQA={stage:name};
    await wait(()=>window.workflowLlmContinue===name,'Screenshot gate timed out '+name);
  };
  const flowName='模型与回复验收';
  const flowCard=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(flowName));
  const settingsTab=()=>document.querySelector('[data-node-view="config"]').click();
  const runTab=()=>document.querySelector('[data-node-view="runtime"]').click();
  const save=()=>click(panel(),'保存节点');
  window.workflowLlmQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey&&window.WorkflowChat&&$('workflow-canvas-nav'),'Console did not initialize');
    if(sessionStorage.getItem('workflow-llm-saved')) {
      await wait(()=>flowCard()&&!flowCard().closest('.workflow-catalog').hidden,'Workflow directory did not restore');
      click(flowCard(),'打开画布');
      const llm=await wait(()=>kind('llm'),'LLM was not restored');
      card(llm.id).click();settingsTab();
      assert(field('model').selectedOptions[0].textContent.includes('浏览器模型 B'),'Model binding lost after reload');
      assert(field('parameters.temperature').value==='0','Zero temperature lost after reload');
      runTab();
      await wait(()=>$('desktop-node-runtime').textContent.includes('浏览器模型 B'),'Model history was not restored');
      settingsTab();
      const bound=profiles.find(item=>item.id===field('model').value);
      await api('models/'+bound.id,'PUT',{...bound,enabled:false});await refreshConsole();
      assert(field('model').value===bound.id&&panel().textContent.includes('模型已停用'),'Disabled model binding was lost');
      await api('models/'+bound.id,'PUT',bound);await refreshConsole();
      sessionStorage.removeItem('workflow-llm-saved');
      window.workflowLlmQA={stage:'restored'};return;
    }

    applyTheme('light',false);
    DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    await wait(()=>$('wfcat-new')&&!$('wfcat-new').closest('.workflow-catalog').hidden,'Workflow directory did not open');
    $('wfcat-new').click();$('workflow-canvas-empty').click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Node library unavailable');
    const start=pick('input'), llm=add(start,'llm');
    assert(panel().querySelector('form h4').textContent==='模型','Model section is not at the top');
    assert(panel().textContent.includes('暂无启用的模型'),'Empty workspace did not explain model setup');

    const a=await api('models','POST',{name:'浏览器模型 A',model:'mock-a',provider:'mock',supported_parameters:['max_tokens']});
    const b=await api('models','POST',{name:'浏览器模型 B',model:'mock-b',provider:'mock',
      supported_parameters:['temperature','top_p','max_tokens','response_format']});
    const fetchOriginal=window.fetch;
    window.fetch=(url,...args)=>String(url)==='/api/models'?Promise.reject(Error('模型读取测试')):fetchOriginal(url,...args);
    try {await refreshConsole();} catch (_) { /* Check status and retry below. */ }
    finally {window.fetch=fetchOriginal;}
    assert(panel().textContent.includes('模型配置读取失败'),'Fetch failure did not show status');
    click(panel(),'重新读取模型');
    await wait(()=>[...field('model').options].some(item=>item.value===b.id),'Retry did not populate models');

    set(field('model'),b.id);set(field('parameters.temperature'),'0');set(field('parameters.top_p'),'0.4');
    set(field('parameters.max_tokens'),'64');set(field('template'),'已分析 {{'+start.id+'.message}}');
    set(field('model'),a.id);
    assert(field('parameters.temperature').getAttribute('aria-invalid')==='true'&&field('parameters.temperature').value==='0',
      'Switching models did not retain and identify obsolete overrides');
    set(field('model'),b.id);save();
    const output=add(llm,'output');
    set(field('source'),llm.id+'.value');save();
    const reply=add(llm,'answer');
    set(field('template'),'回复 {{'+llm.id+'.value}}');save();
    card(llm.id).click();
    await stage('model');

    if($('workflow-node-library').hidden)$('workflow-library-toggle').click();
    const search=$('workflow-node-library').querySelector('input');
    set(search,'数据库');
    const db=$('workflow-node-library').querySelector('[data-node-type=database]');
    assert(db.disabled&&db.textContent.includes('已校验的预测与事实'),'No specific database prerequisite');
    await stage('analysis-entry');
    set(search,'');
    click($('workflow-node-library'),'打开预测分析模板');
    await wait(()=>kind('report')&&$('workflow-canvas-contract').textContent==='预测分析流程','Analysis template did not open');
    pick('database');
    assert(Boolean(kind('database')),'Database was not added to prediction canvas');
    pick('chart');
    assert(graph().nodes.filter(node=>node.data.type==='chart').length===2,'Chart was not added to prediction canvas');
    click($('workflow-node-library'),'打开通用变量草稿');
    assert(kind('llm')?.id===llm.id&&kind('output')?.id===output.id&&kind('answer')?.id===reply.id&&graph().edges.length===3,
      'Switching canvases lost the generic draft');
    assert(kind('llm').data.config.parameters.temperature===0,'Switching canvases lost the saved node overrides');

    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Canvas run form missing');
    set(run.elements.message,'画布校验');run.requestSubmit();
    await wait(()=>$('desktop-node-runtime').textContent.includes('已分析 画布校验'),'Canvas run did not return the model output');
    card(llm.id).click();
    await wait(()=>$('desktop-node-runtime').textContent.includes('浏览器模型 B')&&$('desktop-node-runtime').textContent.includes('64'),
      'Canvas timeline did not show the actual model and parameters');
    await stage('model-timeline');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const dialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Save dialog missing');
    set(dialog.querySelector('[name=name]'),flowName);dialog.querySelector('form').requestSubmit();
    const saved=await wait(()=>flowCard()&&button(flowCard(),'在对话中使用')&&flowCard(),'Saved flow unavailable in chat');
    click(saved,'在对话中使用');
    await wait(()=>$('workflow-chat-title').textContent===flowName&&!$('workflow-chat-send').disabled,'Workflow chat unavailable');
    set($('workflow-chat-message'),'对话校验');$('workflow-chat-send').click();
    await wait(()=>$('workflow-chat-messages').textContent.includes('回复 已分析 对话校验'),'Chat reply missing');
    await wait(()=>!$('workflow-chat-send').disabled,'Chat run did not settle');
    $('workflow-canvas-nav').click();
    sessionStorage.setItem('workflow-llm-saved','1');
    window.workflowLlmQA={stage:'reload'};
  })().catch(error=>{window.workflowLlmQA={stage:'failed',message:error.message,stack:error.stack,inspector:panel()?.innerText.slice(0,600)};});
  return 'Workflow LLM acceptance started';
})()
