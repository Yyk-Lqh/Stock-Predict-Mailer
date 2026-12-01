/* gstack browser acceptance against the disposable console fixture. */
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
  const config=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const node=type=>graph().nodes.find(item=>item.data.type===type);
  const card=item=>document.querySelector('[data-workflow-node="'+item.id+'"]');
  const groups=()=>[...config().querySelectorAll('.workflow-branch-group')];
  const click=(root,label)=>{
    const button=[...root.querySelectorAll('button')].find(item=>item.textContent.trim()===label && !item.disabled);
    assert(button,'Missing action '+label);button.click();
  };
  const set=(input,value)=>{
    assert(input,'Missing input '+value);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const stage=async name=>{
    window.workflowBranchQA={stage:name};
    await wait(()=>window.workflowBranchContinue===name,'Screenshot stage timed out '+name);
  };
  const name='条件分支浏览器验收';
  const inDirectory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>
    !item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  const select=branch=>{card(branch).click();$('workflow-node-config-tab').click();};
  const pick=type=>{
    const item=$('workflow-node-library').querySelector('[data-node-type="'+type+'"]');
    assert(item && !item.disabled,'Unavailable node '+type);item.click();return node(type);
  };
  const selectOutput=ref=>{
    const outputPanel=config();
    outputPanel.querySelector('[aria-label="添加输出变量"]').click();
    set(outputPanel.querySelector('[aria-label="输出变量名"]'),'result');
    outputPanel.querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const save=()=>click(config(),'保存节点');
  window.workflowBranchQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    DesktopWorkbench.setMode('focus');
    if(sessionStorage.getItem('branch-saved')){
      $('workflow-canvas-nav').click();
      click(await wait(inDirectory,'Saved workflow missing'),'打开画布');
      const branch=await wait(()=>node('branch'),'Branch did not reopen');
      select(branch);
      const cases=branch.data.config.cases;
      assert(cases.length===2 && cases[0].conditions.length===2 && cases[1].logic==='or','Grouped conditions did not persist');
      $('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('branch') || runtime().querySelector('.workflow-branch-run-banner'),'Run did not replay');
      assert(runtime().textContent.includes('CASE 2') && runtime().textContent.includes(cases[1].id),'Replayed run lost the actual ELIF outcome');
      await stage('replay');
      sessionStorage.removeItem('branch-saved');
      window.workflowBranchQA={stage:'completed',checks:['IF/ELIF/ELSE','condition inputs','AND/OR','linked removal confirmation',
        'undo','node debug','full workflow','saved revision','history replay']};
      return;
    }
    applyTheme('light',false);
    $('workflow-canvas-nav').click();$('wfcat-new').click();$('workflow-canvas-empty').click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Catalog unavailable');
    const start=pick('input');
    card(start).querySelector('.out[data-port=value]').click();
    const branch=pick('branch');
    assert(card(branch).offsetWidth===208 && $('desktop-workflow-inspector').offsetWidth===360,'Branch reference dimensions differ');
    assert(groups().length===1 && config().querySelector('.workflow-branch-else'),'Default IF and ELSE not visible');
    assert(!config().querySelector('.workflow-branch-condition'),'New IF displayed an unsolicited empty rule');
    if(!$('workflow-node-library').hidden)$('workflow-library-toggle').click();
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('initial');
    click(config(),'＋ ELIF');
    const [ifCase,elif]=node('branch').data.config.cases.map(item=>item.id);
    assert(groups().length===2 && card(branch).querySelector('.out[data-port="'+elif+'"]'),'Adding ELIF did not add a canvas outlet immediately');
    assert(config().querySelectorAll('.workflow-branch-next .workflow-next-port').length===3,'Adding ELIF did not update Next');
    await stage('elif');
    const addRule=(groupIndex,operation,expected)=>{
      const group=groups()[groupIndex];click(group,'＋ 添加条件');
      const row=[...group.querySelectorAll('.workflow-branch-condition')].at(-1);
      const source=row.querySelector('[aria-label="条件变量"]');
      const rect=source.getBoundingClientRect();
      assert(!source.disabled && rect.width && source.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),
        'Condition variable picker is not operable');
      set(source,start.id+'.message');
      set(row.querySelector('[aria-label="运算符"]'),operation);
      set(row.querySelector('[aria-label="比较值"]'),expected);
    };
    addRule(0,'contains','行情');addRule(0,'ends_with','走势');
    addRule(1,'starts_with','财报');addRule(1,'equals','其他财务');
    const combiner=groups()[1].querySelector('.workflow-branch-conditions > label > select');
    set(combiner,'or');save();
    assert(node('branch').data.config.cases[1].logic==='or','OR selection was not saved');
    click(config(),'＋ ELIF');assert(groups().length===3,'Third branch was not added');
    $('desktop-workflow-undo').click();
    select(branch);
    assert(groups().length===2,'Undo did not restore the original rules and exits');
    for(const [index,port] of [ifCase,elif,'default'].entries()){
      select(branch);
      const link=config().querySelectorAll('.workflow-branch-next .workflow-next-port')[index];
      click(link,'＋ 选择下一个节点');pick('output');
      selectOutput(branch.id+'.label');save();
      assert(graph().edges.some(edge=>edge.source===branch.id && edge.output===port),'Next created a connection on the wrong exit');
    }
    select(branch);
    const originalConfirm=window.confirm;
    let asked=false;
    window.confirm=()=>{asked=true;return false;};
    try{groups()[1].querySelector('.workflow-branch-remove-group').click();}
    finally{window.confirm=originalConfirm;}
    assert(asked && graph().edges.some(edge=>edge.source===branch.id && edge.output===elif),'Connected ELIF was removed without confirmation');
    assert($('desktop-node-llm-actions').querySelector('a').pathname.endsWith('/ifelse'),'Condition documentation link is wrong');
    await stage('configured');
    $('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug dialog missing');
    set(debug.elements.request,JSON.stringify({message:'股市行情走势',parameters:{}}));debug.requestSubmit();
    await wait(()=>runtime().textContent.includes(ifCase) && runtime().textContent.includes('SUCCESS'),'IF was not selected in debug');
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const saveDialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Workflow save dialog missing');
    set(saveDialog.querySelector('[name=name]'),name);saveDialog.querySelector('form').requestSubmit();
    click(await wait(inDirectory,'Saved workflow missing'),'打开画布');
    await wait(()=>card(branch)?.getBoundingClientRect().width,'Saved canvas missing');
    click($('desktop-focus'),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog missing');
    set(run.elements.message,'财报详细内容');run.requestSubmit();
    await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run view did not open');
    card(branch).click();
    await wait(()=>card(branch).querySelector('[data-case="'+elif+'"].matched') && runtime().textContent.includes('SUCCESS'),
      'ELIF output was not used');
    assert(!card(branch).querySelector('[data-case="'+ifCase+'"].matched'),'Both IF and ELIF were marked active');
    await stage('runtime');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('workflow-canvas-nav').click();
    sessionStorage.setItem('branch-saved','1');
    window.workflowBranchQA={stage:'reload'};
  })().catch(error=>{window.workflowBranchQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,inspector:config()?.innerText.slice(0,850),runtime:runtime()?.innerText.slice(0,650)};});
  return 'Condition branch acceptance started';
})()
