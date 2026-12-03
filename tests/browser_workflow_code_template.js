/* gstack acceptance against a disposable console. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (read,label)=>{
    for(let i=0;i<430;i++){const value=read();if(value)return value;await new Promise(resolve=>setTimeout(resolve,75));}
    throw Error(label);
  };
  const assert=(value,label)=>{if(!value)throw Error(label);};
  const config=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const node=type=>graph().nodes.find(item=>item.data.type===type);
  const card=item=>document.querySelector('[data-workflow-node="'+item.id+'"]');
  const field=key=>config().querySelector('[data-config-key="'+key+'"]');
  const button=(host,label)=>[...host.querySelectorAll('button')].find(item=>!item.disabled && item.textContent.trim()===label);
  const click=(host,label)=>{const action=button(host,label);assert(action,'Missing action '+label);action.click();};
  const hit=control=>{
    assert(control && !control.disabled,'Disabled control');
    control.scrollIntoView({block:'nearest'});
    const rect=control.getBoundingClientRect();
    assert(rect.width && control.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),
      'Control not hittable: '+(control.ariaLabel || control.textContent));
    control.click();
  };
  const set=(input,value)=>{assert(input,'Missing input '+value);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));};
  const stage=async stage=>{
    window.workflowCodeTemplateQA={stage};
    await wait(()=>window.workflowCodeTemplateContinue===stage,'Screenshot stage timed out '+stage);
  };
  const pick=kind=>{
    const entry=$('workflow-node-library').querySelector('[data-node-type="'+kind+'"]:not(:disabled)');
    assert(entry,'Node unavailable '+kind);entry.click();return node(kind);
  };
  const select=item=>{card(item).click();$('workflow-node-config-tab').click();};
  const save=()=>click(config(),'保存节点');
  const choose=(button,ref)=>{
    hit(button);
    const popup=document.querySelector('.workflow-knowledge-popup:popover-open');
    set(popup.querySelector('input'),ref.split('.').at(-1));
    hit(popup.querySelector('[data-ref="'+ref+'"]'));
  };
  const name='代码执行与模板转换浏览器验收', marker='workflow-code-template-saved';
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>
    !item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  window.workflowCodeTemplateQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    applyTheme('light',false);
    DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      (await wait(directory,'Saved workflow missing')).click();
      const template=await wait(()=>node('template'),'Template not restored');
      select(template);
      assert(node('code').data.config.fields[0].name==='result' && template.data.config.bindings[0].name==='arg1','Saved inputs or outputs lost');
      $('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('预览：样本样本') && runtime().textContent.includes('SUCCESS'),'Run replay missing');
      await stage('replay');sessionStorage.removeItem(marker);
      window.workflowCodeTemplateQA={stage:'completed',checks:['Python editor','bound inputs','declared output','failure options',
        'Jinja2 editor','debug on a saved node','real workflow','named output','history after reload']};
      return;
    }
    (await wait(()=>$('wfcat-new')?.checkVisibility()&&$('wfcat-new'),'Workflow directory missing')).click();
    (await wait(()=>$('workflow-canvas-empty')?.checkVisibility()&&$('workflow-canvas-empty'),'Empty canvas missing')).click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Catalog missing');
    const input=pick('input');card(input).querySelector('.out[data-port=value]').click();
    const code=pick('code');
    assert(card(code).offsetWidth===208 && $('desktop-workflow-inspector').offsetWidth===360,'Recording dimensions changed');
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('code-empty');
    const pins=[...config().querySelectorAll('button[aria-label="选择输入变量来源"]')];
    assert(pins.length===2,'Python starter did not expose its two input variables');
    for(const pin of pins)choose(pin,input.id+'.message');
    const retry=config().querySelector('.workflow-transform-form input[type=checkbox]');
    hit(retry);
    const delays=[...config().querySelectorAll('input[data-config-key=retry]')];
    set(delays[0],'2');set(delays[1],'0');
    const handling=config().querySelector('select[data-config-key=on_error]');
    set(handling,'default');
    set(config().querySelector('input[data-config-key=on_error]'),'备用输出');
    await stage('code-options');
    save();
    assert(node('code').data.config.on_error.output.result==='备用输出' && node('code').data.config.retry.count===2,'Retry/fallback not saved');
    config().scrollTop=0;await stage('code');
    $('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug dialog missing');
    set(debug.elements.request,JSON.stringify({message:'沙箱',parameters:{}}));debug.requestSubmit();
    await wait(()=>runtime().textContent.includes('沙箱沙箱') && runtime().textContent.includes('SUCCESS'),'Code debug failed');
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    select(code);card(code).querySelector('.out[data-port=value]').click();
    const template=pick('template');
    assert(node('template').data.config.mode==='jinja2' && field('template').value==='{{ arg1 }}','New template did not use the Jinja starter');
    choose(config().querySelector('[aria-label="选择输入变量来源"]'),code.id+'.result');
    hit(config().querySelector('[aria-label="展开编辑代码"]'));
    const editor=document.querySelector('dialog.workflow-transform-dialog[open]');
    set(editor.querySelector('textarea'),'预览：{{ arg1 }}');click(editor,'完成');save();
    config().scrollTop=0;await stage('template');
    card(template).querySelector('.out[data-port=value]').click();pick('output');
    hit(config().querySelector('[aria-label="添加输出变量"]'));
    set(config().querySelector('[aria-label="输出变量名"]'),'summary');
    choose(config().querySelector('[aria-label="选择输出变量来源"]'),template.id+'.output');save();
    $('desktop-workflow-save').click();
    const dialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Save dialog missing');
    set(dialog.querySelector('[name=name]'),name);dialog.querySelector('form').requestSubmit();
    (await wait(directory,'Workflow not saved')).click();
    await wait(()=>card(template)?.offsetWidth,'Saved canvas missing');
    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog missing');
    set(run.elements.message,'样本');run.requestSubmit();
    await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run view missing');
    card(template).click();
    await wait(()=>runtime().textContent.includes('预览：样本样本') && runtime().textContent.includes('SUCCESS'),'Template did not return code output');
    await stage('runtime');
    document.querySelector('[data-workflow-surface=edit]').click();$('workflow-canvas-nav').click();
    sessionStorage.setItem(marker,'1');window.workflowCodeTemplateQA={stage:'reload'};
  })().catch(error=>{window.workflowCodeTemplateQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,inspector:config()?.innerText.slice(0,1100),runtime:runtime()?.innerText.slice(0,750)};});
  return 'Code and template browser acceptance started';
})()
