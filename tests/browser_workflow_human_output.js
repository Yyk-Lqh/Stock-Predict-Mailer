/* Browser acceptance for the human review and named output inspectors. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (read,label)=>{
    for(let i=0;i<420;i++){
      const value=await read();if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error(label);
  };
  const assert=(value,label)=>{if(!value)throw Error(label);};
  const config=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const node=kind=>graph().nodes.find(item=>item.data.type===kind);
  const card=item=>document.querySelector('[data-workflow-node="'+item.id+'"]');
  const click=(host,label)=>{
    const button=[...host.querySelectorAll('button')].find(item=>!item.disabled && item.textContent.trim()===label);
    assert(button,'Action unavailable: '+label);button.click();
  };
  const hit=control=>{
    assert(control && !control.disabled,'Control unavailable');
    const rect=control.getBoundingClientRect();
    assert(rect.width && control.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),
      'Control not hittable: '+(control.ariaLabel || control.textContent));
    control.click();
  };
  const set=(input,value)=>{
    assert(input,'No input for '+value);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const pick=kind=>{
    const item=$('workflow-node-library').querySelector('[data-node-type="'+kind+'"]');
    assert(item && !item.disabled,'Unavailable node '+kind);item.click();return node(kind);
  };
  const save=()=>click(config(),'保存节点');
  const select=item=>{card(item).click();$('workflow-node-config-tab').click();};
  const stage=async name=>{
    window.workflowReviewQA={stage:name};
    await wait(()=>window.workflowReviewContinue===name,'Screenshot timeout '+name);
  };
  const name='人工介入和输出浏览器验收';
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>
    !item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  const choose=(row,ref)=>{
    hit(row.querySelector('[aria-label="选择输出变量来源"]'));
    const popup=document.querySelector('.workflow-knowledge-popup:popover-open');
    assert(popup,'Variable picker did not open');
    set(popup.querySelector('input'),ref.split('.').at(-1));
    hit(popup.querySelector('[data-ref="'+ref+'"]'));
  };
  const scope=()=>({...AnalysisMode.capture(),mode:'professional'});
  const savedID='review-qa-reload';
  window.workflowReviewQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    DesktopWorkbench.setMode('focus');
    if(sessionStorage.getItem(savedID)){
      $('workflow-canvas-nav').click();click(await wait(directory,'Saved workflow missing'),'打开画布');
      const human=await wait(()=>node('human'),'Human node did not reopen'), output=node('output');
      assert(human.data.config.actions.length===2 && output.data.config.fields.map(item=>item.name).join(',')==='message,decision',
        'Saved node configuration did not persist');
      select(output);$('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('合成审核说明') && runtime().textContent.includes('SUCCESS'),'Saved output did not replay');
      await stage('replay');sessionStorage.removeItem(savedID);
      window.workflowReviewQA={stage:'completed',checks:['new review form','action style','routing','named variable picker','ordering',
        'single-node debug','input validation','real resume','skipped branch','saved revision','history after reload']};
      return;
    }
    applyTheme('light',false);
    $('workflow-canvas-nav').click();$('wfcat-new').click();$('workflow-canvas-empty').click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Catalog unavailable');
    const start=pick('input');card(start).querySelector('.out[data-port=value]').click();
    const human=pick('human');
    assert(card(human).offsetWidth===208 && $('desktop-workflow-inspector').offsetWidth===360,'Reference sizes changed');
    assert(card(human).querySelector('[data-case=timeout]'),'New human node missing TIMEOUT');
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('initial');
    hit(config().querySelector('[aria-label="添加提交方式"]'));
    click(document.querySelector('.workflow-knowledge-popup:popover-open'),'Web 应用');
    set(config().querySelector('[data-config-key=prompt]'),'**审核** {{'+start.id+'.message}}');
    click(config(),'◉ 预览');
    assert(document.querySelector('.workflow-knowledge-popup:popover-open strong')?.textContent==='审核','Markdown preview failed');
    click(config(),'◉ 预览');
    hit(config().querySelector('[aria-label="添加用户操作"]'));
    hit(config().querySelector('[aria-label="添加用户操作"]'));
    assert(card(human).querySelector('[data-case=action_2]'),'Added action did not create a card outlet');
    assert(config().querySelectorAll('.workflow-classifier-next .workflow-next-port').length===3,'Next did not reflect all three exits');
    const labels=config().querySelectorAll('[aria-label="按钮文本"]');
    set(labels[0],'批准');set(labels[1],'拒绝');
    hit(config().querySelector('[aria-label="按钮样式"]'));
    const styles=document.querySelector('.workflow-review-styles:popover-open');
    await stage('styles');
    hit(styles.querySelector('[aria-label="主按钮"]'));
    hit(config().querySelector('[aria-label="配置表单字段"]'));
    click(config(),'添加字段');
    set(config().querySelector('.workflow-review-fields [data-config-key=fields]'),'reviewer');
    config().querySelector('.workflow-review-fields summary').click();
    save();
    await stage('human');
    config().querySelector('.workflow-classifier-next').scrollIntoView({block:'end'});
    click(config().querySelector('.workflow-classifier-next .workflow-next-port'),'＋ 选择下一个节点');
    const output=pick('output');
    const add=()=>hit(config().querySelector('[aria-label="添加输出变量"]'));
    const rows=()=>[...config().querySelectorAll('.workflow-review-row')];
    add();set(rows()[0].querySelector('input'),'decision');choose(rows()[0],human.id+'.__action_value');
    add();set(rows()[1].querySelector('input'),'message');choose(rows()[1],start.id+'.message');
    rows()[1].querySelector('.workflow-review-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));
    save();
    assert(node('output').data.config.fields.map(item=>item.name).join(',')==='message,decision','Output reorder was not saved');
    assert(graph().edges.some(edge=>edge.source===human.id && edge.output==='action_1'),'Next created the wrong action link');
    await stage('output');
    select(human);$('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug dialog missing');
    set(debug.elements.request,JSON.stringify({message:'单节点预览',parameters:{}}));debug.requestSubmit();
    const pending=await wait(()=>runtime().querySelector('.workflow-human-action'),'Debug did not pause');
    const reviewer=pending.querySelector('textarea');
    assert(reviewer.required && !reviewer.validity.valid,'The reviewer field did not require a value');
    set(reviewer,'单测复核人');
    hit(pending.querySelector('[data-action=action_2]'));
    await wait(()=>runtime().textContent.includes('action_2') && runtime().textContent.includes('SUCCESS'),'Debug did not resume');
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const saveDialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Workflow save missing');
    set(saveDialog.querySelector('[name=name]'),name);saveDialog.querySelector('form').requestSubmit();
    click(await wait(directory,'Saved workflow missing'),'打开画布');
    await wait(()=>card(human)?.getBoundingClientRect().width,'Saved canvas missing');
    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog missing');
    set(run.elements.message,'合成审核说明');run.requestSubmit();
    await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run did not open');
    card(human).click();
    const form=await wait(()=>runtime().querySelector('.workflow-human-action'),'Canvas did not display request');
    assert(form.querySelector('strong') && form.textContent.includes('合成审核说明'),'Rendered upstream context missing');
    await stage('waiting');
    set(form.querySelector('textarea'),'流程复核人');
    hit(form.querySelector('[data-action=action_1]'));
    await wait(()=>card(human).querySelector('[data-case=action_1].matched'),'Selected action was not highlighted');
    assert(!card(human).querySelector('[data-case=action_2].matched'),'Unselected exit was highlighted');
    card(output).click();
    await wait(()=>runtime().textContent.includes('合成审核说明') && runtime().textContent.includes('批准') &&
      runtime().textContent.includes('SUCCESS'),'Named fields missing after resume');
    await stage('runtime');
    document.querySelector('[data-workflow-surface=edit]').click();$('workflow-canvas-nav').click();
    sessionStorage.setItem(savedID,'1');window.workflowReviewQA={stage:'reload'};
  })().catch(error=>{window.workflowReviewQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,inspector:config()?.innerText.slice(0,1000),runtime:runtime()?.innerText.slice(0,850)};});
  return 'Human review and output browser acceptance started';
})()
