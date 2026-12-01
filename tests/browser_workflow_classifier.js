/* gstack browser acceptance against browser_console_fixture.py --classifier-provider-port. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (read,message)=>{
    for(let i=0;i<420;i++){
      const value=read();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const config=()=>$('desktop-node-config');
  const runtime=()=>$('desktop-node-runtime');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const node=type=>graph().nodes.find(item=>item.data.type===type);
  const card=item=>document.querySelector('[data-workflow-node="'+item.id+'"]');
  const field=key=>config().querySelector('[data-config-key="'+key+'"]');
  const rows=()=>[...config().querySelectorAll('.workflow-classifier-case')];
  const click=(root,label)=>{
    const el=[...root.querySelectorAll('button')].find(button=>button.textContent.trim()===label && !button.disabled);
    assert(el,'Missing action '+label);el.click();
  };
  const set=(element,value)=>{
    assert(element,'Missing field for '+value);
    element.value=value;element.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const stage=async name=>{
    window.workflowClassifierQA={stage:name};
    await wait(()=>window.workflowClassifierContinue===name,'Screenshot stage timed out '+name);
  };
  const flowName='问题分类器浏览器验收';
  const inDirectory=()=>[...document.querySelectorAll('.wfcat-card')].find(el=>
    !el.closest('.workflow-catalog').hidden && el.textContent.includes(flowName));
  const pick=type=>{
    const el=$('workflow-node-library').querySelector('[data-node-type="'+type+'"]');
    assert(el&&!el.disabled,'Unavailable node '+type);
    el.click();
    return node(type);
  };
  const add=(source,type,port='value')=>{card(source).querySelector('.out[data-port="'+port+'"]').click();return pick(type);};
  const select=classifier=>{card(classifier).click();$('workflow-node-config-tab').click();};
  const selectOutput=ref=>{
    const outputPanel=config();
    outputPanel.querySelector('[aria-label="添加输出变量"]').click();
    set(outputPanel.querySelector('[aria-label="输出变量名"]'),'result');
    outputPanel.querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const save=()=>click(config(),'保存节点');
  async function checkLegacyControls(){
    const legacy={version:2,nodes:[
      {id:'start',position:{x:100,y:80},data:{type:'input',label:'用户输入',config:{fields:[
        {name:'topic',type:'text',required:true},{name:'photo',type:'file',required:false}]}}},
      {id:'route',position:{x:350,y:80},data:{type:'classifier',label:'问题分类器',config:{fallback:false,source:'start.topic',
        cases:[{id:'match_case',label:'行情',description:'有关行情和股票价格',match:'行情'}]}}},
      {id:'out',position:{x:600,y:80},data:{type:'output',label:'输出',config:{source:'route.label',format:'text'}}}
    ],edges:[{source:'start',target:'route',output:'message',input:'source'},
      {source:'route',target:'out',output:'match_case'}]};
    const definition=await api('workflows/definitions','POST',{name:'旧版分类器控件回归',graph:legacy});
    DesktopWorkbench.useDefinition(definition);WorkflowChat.showCanvas();
    const classifier=await wait(()=>node('classifier')?.id==='route' && node('classifier'),'Legacy classifier did not open');
    select(classifier);
    assert(classifier.data.config.strategy==='model' && classifier.data.config.cases[0].id==='match_case',
      'Old classifier was not upgraded with its original outlet');
    const operable=element=>{
      const rect=element.getBoundingClientRect();
      return !element.disabled && rect.width && element.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
    };
    for(const key of ['model','source','vision'])assert(operable(field(key)),'Legacy '+key+' could not be operated');
    const modelOptions=config().querySelector('[data-llm-parameters]');
    modelOptions.click();
    const popover=config().querySelector('.workflow-llm-parameters');
    assert(popover.matches(':popover-open'),'Legacy model settings did not open');
    popover.hidePopover();
    assert(field('source').value==='','Old classifier did not keep wired input as its default');
    set(field('source'),'start.topic');save();
    assert(node('classifier').data.config.source_mode==='variable' && graph().edges[0].input==='source',
      'Changing input lost the existing dependency edge');
    assert(node('classifier').data.config.strategy==='model','Changing the source lost the model strategy');
    const textModel=await api('models','POST',{provider:'mock',model:'mock',name:'文本分类模型'});
    await refreshConsole();
    set(field('model'),textModel.id);
    assert(field('model').value===textModel.id,'The selected classifier model was not applied');
    field('vision').click();
    assert(config().textContent.includes('请选择支持图像或 PDF 的模型'),'Vision eligibility hint missing');
    save();
    assert(config().querySelector('.workflow-node-feedback').textContent.includes('支持图像或 PDF'),
      'Unsupported visual configuration was accepted');
    const visual=profiles.find(model=>model.workflow_capabilities?.includes('image_url'));
    set(field('model'),visual.id);
    const file=config().querySelector('[data-reference] option[value="start.photo"]').parentElement;
    set(file,'start.photo');save();
    assert(node('classifier').data.config.vision?.source==='start.photo','Supported visual input was not saved');
    assert(node('classifier').data.config.source==='start.topic','Model and visual edits lost the selected text source');
    await stage('controls');
  }
  window.workflowClassifierQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    DesktopWorkbench.setMode('focus');
    if(sessionStorage.getItem('classifier-saved')){
      $('workflow-canvas-nav').click();
      click(await wait(inDirectory,'Saved flow missing from directory'),'打开画布');
      const classifier=await wait(()=>node('classifier'),'Classifier did not reopen');
      select(classifier);
      assert(rows().length===2 && field('parameters.temperature').value==='0','Saved class cards or model parameters were lost');
      assert(classifier.data.config.cases[1].label==='财报解读','Saved classification label was lost');
      $('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('财报解读') && runtime().textContent.includes('8 Tokens'),'Latest classifier run did not replay');
      await stage('replay');
      await checkLegacyControls();
      window.workflowClassifierQA={stage:'completed',checks:['new node','class card editing','reordering','branch wiring',
        'model parameters','vision toggle','debug','full pipeline','reload','history','legacy controls']};
      sessionStorage.removeItem('classifier-saved');
      return;
    }
    applyTheme('light',false);
    $('workflow-canvas-nav').click();$('wfcat-new').click();$('workflow-canvas-empty').click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Catalog missing');
    const start=pick('input'), classifier=add(start,'classifier');
    assert(card(classifier).dataset.variant==='classifier','Old classifier card is still rendered');
    const {offsetWidth:cardWidth,offsetHeight:cardHeight}=card(classifier), panelWidth=$('desktop-workflow-inspector').offsetWidth;
    assert(cardWidth===208 && Math.abs(cardHeight-125)<=2 && panelWidth===360,
      `Classifier reference dimensions differ: card ${cardWidth} × ${cardHeight}, panel ${panelWidth}`);
    assert(rows().map(row=>row.querySelector('input').value).join(',')==='CLASS 1,CLASS 2','New classifier defaults did not match the recording');
    const model=await wait(()=>profiles.find(item=>item.model==='deepseek-v4-flash'),'Model fixture missing');
    if(!$('workflow-node-library').hidden)$('workflow-library-toggle').click();
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('initial');
    set(field('model'),model.id);
    if(!field('source').disabled)set(field('source'),start.id+'.message');
    const vision=field('vision');
    assert(!vision.disabled,'Vision option did not reflect declared model capability');
    vision.click();
    assert(config().querySelector('select[aria-label="视觉"]')===null && config().textContent.includes('上游文件'),'Vision controls missing');
    vision.click();
    const original=classifier.data.config.cases.map(item=>item.id);
    click(config(),'＋ 添加分类');
    const added=rows()[2], addedName=added.querySelector('input');
    addedName.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true,cancelable:true}));
    assert(rows()[1]===added,'Class card could not move');
    added.querySelector('[aria-label^="删除分类"]').click();
    assert(rows().length===2,'Class card could not be removed');
    set(rows()[0].querySelector('textarea'),'关于行情、价格和走势。');
    set(rows()[1].querySelector('textarea'),'关于财报、利润和营收。');
    rows()[0].querySelector('[aria-label="展开编辑"]').click();
    const expanded=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open]'),'Class editor did not expand');
    assert(expanded.querySelector('textarea').value.includes('价格'),'Expanded editor lost the class description');
    click(expanded,'关闭');
    set(rows()[1].querySelector('input'),'财报解读');
    set(field('parameters.temperature'),'0');
    save();
    const saved=node('classifier');
    assert(saved.data.config.cases.map(item=>item.id).join(',')===original.join(','),'Class outlet identity changed');
    add(classifier,'output',original[0]);
    selectOutput(classifier.id+'.class_label');save();
    add(classifier,'output',original[1]);
    selectOutput(classifier.id+'.class_name');save();
    select(classifier);
    assert(card(classifier).querySelectorAll('.workflow-card-outlet').length===2 &&
      config().querySelectorAll('.workflow-classifier-next .workflow-next-port').length===2,'Class outlets were not displayed independently');
    if(!$('workflow-node-library').hidden)$('workflow-library-toggle').click();
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('settings');
    config().querySelector('[data-llm-parameters]').click();
    assert(config().querySelector('.workflow-llm-parameters').matches(':popover-open'),'Model options did not open');
    await stage('model');
    config().querySelector('[data-llm-parameters]').click();
    config().querySelector('.workflow-classifier-details').open=true;
    config().scrollTop=config().scrollHeight;
    await stage('branches');
    config().scrollTop=0;
    $('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug dialog missing');
    set(debug.elements.request,JSON.stringify({message:'股价查询',parameters:{}}));debug.requestSubmit();
    await wait(()=>runtime().textContent.includes(original[0]) && runtime().textContent.includes('8 Tokens'),'Classifier debug did not select first class');
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const dialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Workflow save dialog missing');
    set(dialog.querySelector('[name=name]'),flowName);dialog.querySelector('form').requestSubmit();
    click(await wait(inDirectory,'Saved classifier missing'),'打开画布');
    await wait(()=>card(classifier)?.getBoundingClientRect().width,'Saved classifier canvas missing');
    click($('desktop-focus'),'运行流程');
    const form=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog missing');
    set(form.elements.message,'帮我了解财报');form.requestSubmit();
    await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run did not open');
    card(classifier).click();
    await wait(()=>runtime().textContent.includes('财报解读') && runtime().textContent.includes('8 Tokens'),'Classifier did not route to the second class');
    assert(card(classifier).querySelector('[data-case="'+original[1]+'"]').classList.contains('matched'),'Canvas did not mark the selected class');
    assert(runtime().querySelector('.workflow-classifier-json .json-key'),'Runtime did not render the formatted classifier result');
    await stage('runtime');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('workflow-canvas-nav').click();
    sessionStorage.setItem('classifier-saved','1');
    window.workflowClassifierQA={stage:'reload'};
  })().catch(error=>{window.workflowClassifierQA={stage:'failed',message:error.message,stack:error.stack,
    inspector:config()?.innerText.slice(0,1000),runtime:runtime()?.innerText.slice(0,800),status:$('desktop-workflow-message')?.textContent};});
  return 'Question classifier acceptance started';
})()
