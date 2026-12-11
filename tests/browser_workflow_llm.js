/* Run with gstack browse on a disposable browser_console_fixture.py. */
(() => {
  if (location.hostname!=='127.0.0.1') throw Error('Use the disposable workflow fixture');
  const wait=async (read,message)=>{
    for(let n=0;n<620;n++){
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
  const selectOutput=ref=>{
    const outputPanel=panel();
    outputPanel.querySelector('[aria-label="添加输出变量"]').click();
    set(outputPanel.querySelector('[aria-label="输出变量名"]'),'result');
    outputPanel.querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const save=()=>click(panel(),'保存节点');
  window.workflowLlmQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey&&window.WorkflowChat&&$('workflow-canvas-nav'),'Console did not initialize');
    if(sessionStorage.getItem('workflow-llm-saved')) {
      await wait(()=>flowCard()&&!flowCard().closest('.workflow-catalog').hidden,'Workflow directory did not restore');
      flowCard().click();
      const llm=await wait(()=>kind('llm'),'LLM was not restored');
      card(llm.id).click();settingsTab();
      assert(field('model').selectedOptions[0].textContent.includes('浏览器模型 B'),'Model binding lost after reload');
      assert(field('parameters.temperature').value==='0','Zero temperature lost after reload');
      assert(field('parameters.max_tokens').value==='64','Token limit lost after reload');
      runTab();
      await wait(()=>$('desktop-node-runtime').textContent.includes('浏览器模型 B'),'Model history was not restored');
      settingsTab();
      const bound=profiles.find(item=>item.id===field('model').value);
      await api('models/'+bound.id,'PUT',{...bound,enabled:false});await refreshConsole();
      assert(field('model').value===bound.id&&panel().textContent.includes('模型已停用'),'Disabled model binding was lost');
      await api('models/'+bound.id,'PUT',bound);await refreshConsole();
      const schemaPort=Number(sessionStorage.getItem('workflow-llm-schema-port'));
      if(schemaPort) {
        const model=await api('models','POST',{name:'浏览器 Schema 供应商',model:'fixture-schema',provider:'openai_compatible',
          api_key:'fixture-only',base_url:'http://127.0.0.1:'+schemaPort+'/v1',input_usd_per_million:0,output_usd_per_million:0,
          supported_parameters:['temperature','top_p','max_tokens','response_format']});
        await refreshConsole();
        set(field('model'),model.id);set(field('format'),'json');
        const schemaEditor=field('schema').closest('details');
        assert(!schemaEditor.hidden&&!schemaEditor.open,'Schema editor should start collapsed');
        schemaEditor.querySelector('summary').click();
        assert(field('schema').getClientRects().length,'Structured output editor did not open');
        set(panel().querySelector('[data-schema-prompt]'),'定义 open 或 closed 的市场状态。');
        click(panel(),'由模型生成草稿');
        await wait(()=>field('schema').value.includes('market_state'),'Provider schema draft was not returned to the editor');
        assert(JSON.parse(field('schema').value).properties.market_state.enum.join(',')==='open,closed','Schema draft was incomplete');
        field('messages').closest('.workflow-llm-message-field').querySelector('[aria-label="优化提示词"]').click();
        const prompt=await wait(()=>document.querySelector('.workflow-llm-prompt-preview[open]'),'Prompt preview did not open');
        click(prompt,'生成');
        await wait(()=>[...prompt.querySelectorAll('textarea')].at(-1).value.includes('可验证的步骤'),'Prompt draft was not returned to the editor');
        click(prompt,'取消');
        set(field('model'),bound.id);
      }
      assert(field('messages').value.includes('已分析'),'Saved USER message was lost');
      assert(panel().querySelector('[data-config-key=messages]').closest('details').open,'Ordered message is not ready to edit');
      set([...panel().querySelectorAll('[data-config-key=messages]')].at(-1),'继续测试失败分支');
      set(field('format'),'json');
      set(field('schema'),JSON.stringify({type:'object',required:['required_fixture_key']}));
      set(field('on_error'),'branch');
      save();
      const next=add(llm,'output','error');
      assert(next&&graph().nodes.filter(node=>node.data.type==='output').length===2,'Exception outlet did not open compatible nodes');
      const exceptional=graph().edges.find(edge=>edge.source===llm.id&&edge.output==='error').target;
      const normal=graph().nodes.find(item=>item.data.type==='output'&&item.id!==exceptional).id;
      const refs=id=>WorkflowNodeUI.upstream(graph(),id).map(item=>item.ref);
      assert(refs(exceptional).includes(llm.id+'.error')&&!refs(exceptional).includes(llm.id+'.text'),'Failure picker exposed normal outputs');
      assert(refs(normal).includes(llm.id+'.text')&&!refs(normal).includes(llm.id+'.error'),'Success picker exposed failure output');
      selectOutput(llm.id+'.error');save();
      click($('desktop-focus'),'运行流程');
      const form=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Failure run form was missing');
      set(form.elements.message,'失败分支验证');form.requestSubmit();
      await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Failure run did not open timeline');
      card(llm.id).click();
      await wait(()=>$('desktop-node-runtime').textContent.includes('WORKFLOW_MODEL_SCHEMA') &&
        $('desktop-node-runtime').textContent.includes('实际出口'),'Failure branch evidence missing');
      [...$('desktop-node-runtime').querySelectorAll('h4')].find(item=>item.textContent==='模型调用记录')
        ?.scrollIntoView({block:'start'});
      await stage('failure-branch');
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

    set(field('messages'),'模型配置往返草稿');
    click(panel(),'管理模型');
    await wait(()=>location.hash==='#settings/models' && $('models').checkVisibility(),'Model shortcut did not open a shareable section');
    $('settings-nav').querySelector('[data-panel=roles]').click();
    assert(location.hash==='#settings/roles' && $('role-settings').checkVisibility(),'Role settings did not get a stable address');
    history.back();
    await wait(()=>location.hash==='#settings/models' && $('models').checkVisibility(),'Back did not restore model services');
    history.back();
    await wait(()=>location.hash==='#workflow-canvas' && field('messages')?.value==='模型配置往返草稿',
      'Returning from settings lost the node draft');
    assert(AnalysisMode.active()==='professional','Managing the workflow model changed the analysis mode');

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
    set(field('parameters.max_tokens'),'64');set(field('messages'),'已分析 {{'+start.id+'.message}}');
    set(field('model'),a.id);
    assert(field('parameters.temperature').getAttribute('aria-invalid')==='true'&&field('parameters.temperature').value==='0',
      'Switching models did not retain and identify obsolete overrides');
    set(field('model'),b.id);save();
    const output=add(llm,'output');
    selectOutput(llm.id+'.text');save();
    const reply=add(llm,'answer');
    set(field('template'),'回复 {{'+llm.id+'.value}}');save();
    card(llm.id).click();
    const modelRow=card(llm.id).querySelector('.workflow-llm-card-model');
    assert(modelRow?.textContent.includes('浏览器模型 B')&&modelRow.textContent.includes('CHAT'),'Compact card did not identify the model');
    assert(card(llm.id).offsetWidth===240&&card(llm.id).offsetHeight===86,'Card dimensions differ from the reference');
    if(innerWidth>=1200)assert($('desktop-workflow-inspector').offsetWidth===360,'Inspector width differs from the reference');
    assert(!card(llm.id).querySelector('.workflow-card-summary')&&card(llm.id).querySelector('.out[data-port=usage]'),
      'Compact card hid its typed ports or still showed verbose summaries');
    if(!$('workflow-node-library').hidden)$('workflow-library-toggle').click();
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('settings');
    panel().querySelector('[data-llm-parameters]').click();
    assert(panel().querySelector('.workflow-llm-parameters').matches(':popover-open'),'Model parameter shortcut did not expand');
    if(innerWidth>=1200)assert(panel().querySelector('.workflow-llm-parameters').offsetWidth===348,'Model popover width differs from the reference');
    assert(getComputedStyle(field('model')).color==='rgba(0, 0, 0, 0)','Native model text overlaps the model chip');
    await stage('model');
    panel().querySelector('[data-llm-parameters]').click();
    const debug=$('desktop-node-test');
    assert(debug&&!debug.hidden,'Single-node debug button was missing');
    debug.click();
    const debugForm=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Node debug dialog was missing');
    set(debugForm.elements.request,JSON.stringify({message:'单节点校验',parameters:{}}));
    debugForm.requestSubmit();
    await wait(()=>$('desktop-node-runtime').textContent.includes('已分析 单节点校验'),
      'Single-node debug did not complete');
    document.querySelector('[data-workflow-surface=edit]').click();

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
    assert(kind('llm').data.config.parameters.temperature===0 && kind('llm').data.config.parameters.max_tokens===64,
      'Switching canvases lost the saved node overrides');

    assert(!$('desktop-focus-data') && $('analysis-tab-input').hidden && $('analysis-pane-input').hidden,
      'Typed workflow exposed the ordinary materials entry');
    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Canvas run form missing');
    assert(!document.querySelector('[data-workflow-prediction-input][open]'),'Typed flow received a prediction dialog');
    await stage('canvas-input');
    set(run.elements.message,'画布校验');run.requestSubmit();
    await wait(()=>$('desktop-node-runtime').textContent.includes('已分析 画布校验'),'Canvas run did not return the model output');
    card(llm.id).click();
    await wait(()=>$('desktop-node-runtime').textContent.includes('浏览器模型 B') &&
      /"max_tokens":\s*64\b/.test($('desktop-node-runtime').textContent),
      'Canvas timeline did not show the actual model and parameters');
    await stage('model-timeline');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const dialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Save dialog missing');
    set(dialog.querySelector('[name=name]'),flowName);dialog.querySelector('form').requestSubmit();
    const saved=await wait(()=>flowCard()&&button(flowCard(),'在对话中使用')&&flowCard(),'Saved flow unavailable in chat');
    click(saved,'在对话中使用');
    await wait(()=>$('workflow-chat-choose').textContent===flowName&&!$('workflow-chat-send').disabled,'Workflow chat unavailable');
    set($('workflow-chat-message'),'对话校验');$('workflow-chat-send').click();
    await wait(()=>$('workflow-chat-messages').textContent.includes('回复 已分析 对话校验'),'Chat reply missing');
    await wait(()=>!$('workflow-chat-send').disabled,'Chat run did not settle');
    $('workflow-canvas-nav').click();
    sessionStorage.setItem('workflow-llm-saved','1');
    window.workflowLlmQA={stage:'reload'};
  })().catch(error=>{window.workflowLlmQA={stage:'failed',message:error.message,stack:error.stack,inspector:panel()?.innerText.slice(0,600)};});
  return 'Workflow LLM acceptance started';
})()
