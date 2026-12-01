/* gstack acceptance against a disposable browser_console_fixture.py. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (find,message)=>{
    for(let attempt=0;attempt<420;attempt++){
      const value=await find();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const panel=()=>$('desktop-node-config');
  const canvas=()=>$('desktop-focus');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const card=id=>document.querySelector('[data-workflow-node="'+CSS.escape(id)+'"]');
  const field=(key,root=panel())=>root.querySelector('[data-config-key="'+key+'"]');
  const click=(root,label)=>{
    const button=[...root.querySelectorAll('button')].find(item=>!item.disabled && item.textContent.trim()===label);
    assert(button,'Missing action: '+label);button.click();
  };
  const set=(control,value)=>{
    assert(control,'Missing input for '+value);control.value=value;
    assert(control.value===value,'Invalid input value: '+value);
    control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const select=(id)=>{card(id).click();$('workflow-node-config-tab').click();};
  const save=()=>click(panel(),'保存节点');
  const stage=async name=>{
    window.workflowTransformQA={stage:name};
    await wait(()=>window.workflowTransformContinue===name,'Screenshot gate expired: '+name);
  };
  const name='文档与命名模板验收';
  const definition=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(name));
  const marker='workflow-transform-saved';

  async function verify(){
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    applyTheme('light',false);
    DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      click(await wait(definition,'Saved flow did not reload'),'打开画布');
      await wait(()=>card('render') && !canvas().hidden,'Saved graph did not reload');
      select('render');
      assert(graph().nodes.find(item=>item.id==='render').data.config.mode==='jinja2' && field('bindings').value==='excerpt','Named bindings did not reload');
      $('workflow-node-runtime-tab').click();
      await wait(()=>$('desktop-node-runtime').textContent.includes('Reference: Synthetic document text.'),'Template history missing');
      await stage('replay');
      sessionStorage.removeItem(marker);
      window.workflowTransformQA={stage:'completed',checks:['file ownership picker','Jinja mode','named input','document extraction',
        'typed list outlets','named output','saved revision','history replay']};
      return;
    }
    const fresh=await wait(()=>$('wfcat-new')&&!$('wfcat-new').closest('.workflow-catalog').hidden&&$('wfcat-new'),'Directory missing');
    fresh.click();
    await wait(()=>$('desktop-workflow-file'),'Import control missing');
    const node=(id,type,label,x,y,config)=>({id,position:{x,y},data:{type,label,config}});
    const edge=(source,target,output='value',input='value')=>({source,target,output,input});
    const nodes=[
      node('start','input','用户输入',45,130,{fields:[
        {name:'file',label:'参考文件',type:'file',required:true},
        {name:'numbers',label:'值列表',type:'list',required:true,default:[0,2,5]}]}),
      node('document','document','文档提取器',320,65,{source:'start.file'}),
      node('list','list','列表操作',320,275,{source:'start.numbers',operation:'sort'}),
      node('render','template','模板转换',590,65,{template:'{{document.value}}'}),
      node('output','output','输出',860,130,{format:'json',fields:[
        {name:'summary',type:'text',required:true},{name:'maximum',type:'number',required:true}]}),
    ];
    const edges=[edge('start','document'),edge('start','list'),edge('document','render'),
      edge('render','output','value','summary'),edge('list','output','first_record','maximum')];
    const transfer=new DataTransfer(), picker=$('desktop-workflow-file');
    transfer.items.add(new File([JSON.stringify({version:2,mode:'custom',nodes,edges})],'transforms.json',{type:'application/json'}));
    picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>card('render'),'Fixture graph did not import');
    DesktopWorkbench.fitCanvas();
    select('document');await stage('document');
    select('list');
    assert(panel().querySelector('[data-list-order="asc"]').getAttribute('aria-pressed')==='true','Legacy sort order is not ascending');
    panel().querySelector('[data-list-order="desc"]').click();save();
    panel().querySelector('.workflow-node-output-fields summary').click();
    assert(panel().textContent.includes('first_record'),'First item is missing from output variables');
    await stage('list');
    select('render');
    panel().querySelector('[aria-label="添加输入变量"]').click();
    const row=panel().querySelector('.workflow-transform-section .workflow-review-row');
    set(field('bindings',row),'excerpt');
    row.querySelector('[aria-label="选择输入变量来源"]').click();
    document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="document.value"]').click();
    set(field('template'),'{% if excerpt %}Reference: {{ excerpt }}{% endif %}');
    await stage('template-bindings');save();
    await stage('template');
    select('output');await stage('output');
    assert(graph().edges.length===edges.length && await DesktopWorkbench.checkWorkflow(),'Transform graph did not validate');

    const scope={...AnalysisMode.capture(),knowledgeScope:'local',knowledgeLibrary:'default'};
    const file=await api('knowledge/documents','POST',{
      filename:'transform-fixture.txt',data:btoa('Synthetic document text.'),metadata:{}
    },undefined,scope);
    await wait(async()=> (await api('knowledge/documents','GET',undefined,undefined,scope)).items
      .some(item=>item.id===file.id&&item.status==='ready'),'Document was not indexed');
    $('desktop-workflow-save').click();
    const naming=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open] form'),'Save form missing');
    set(naming.elements.name,name);naming.requestSubmit();
    click(await wait(definition,'Saved workflow missing'),'打开画布');
    await wait(()=>card('document') && !canvas().hidden,'Saved canvas missing');
    click(canvas(),'运行流程');
    const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run form missing');
    await wait(()=>[...run.elements.file.options].some(option=>option.value===file.id&&!option.disabled),'Ready file unavailable');
    set(run.elements.file,file.id);run.requestSubmit();
    await wait(()=>$('desktop-node-runtime').textContent.includes('Reference: Synthetic document text.') &&
      $('desktop-node-runtime').textContent.includes('maximum'),'Structured output missing');
    await stage('run');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('workflow-canvas-nav').click();
    sessionStorage.setItem(marker,'1');
    window.workflowTransformQA={stage:'reload'};
  }
  window.workflowTransformQA={stage:'starting'};
  verify().catch(error=>{window.workflowTransformQA={stage:'failed',message:error.message,stack:error.stack};});
})()
