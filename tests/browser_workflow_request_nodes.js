/* Drive extraction and authorized HTTP requests through the professional workbench. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable workflow fixture');
  const wait=async (read,message)=>{
    for(let n=0;n<360;n++){
      const value=read();if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,85));
    }
    throw Error(message);
  };
  const assert=(condition,message)=>{if(!condition)throw Error(message);};
  const panel=()=>$('desktop-node-config'), history=()=>$('desktop-node-runtime');
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const control=(host,label)=>[...host.querySelectorAll('label')].find(item=>[...item.childNodes].some(node=>
    node.nodeType===Node.TEXT_NODE && node.textContent.trim()===label))?.querySelector('input,select,textarea');
  const set=(field,value)=>{
    assert(field,'Missing field '+value);field.value=value;assert(field.value===value,'Cannot set '+value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const click=(host,label)=>{
    const item=[...host.querySelectorAll('button')].find(button=>!button.disabled && button.textContent.trim()===label);
    assert(item,'Missing action '+label);item.click();
  };
  const stage=async stage=>{
    window.workflowRequestQA={stage};
    await wait(()=>window.workflowRequestContinue===stage,'Screenshot gate expired '+stage);
  };
  const name='提取和请求浏览器验收', marker='request-nodes-reload';
  const directory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>!item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  const node=(id,type,label,x,config,y=135)=>({id,position:{x,y},data:{type,label,config}});
  const edge=(source,target,output='value')=>({source,target,output,condition:'always'});
  const config=id=>DesktopWorkbench.canvasSnapshot().graph.nodes.find(item=>item.id===id).data.config;
  async function exportedGraph(){
    const makeUrl=URL.createObjectURL, download=HTMLAnchorElement.prototype.click;
    let file;
    try{
      URL.createObjectURL=blob=>{file=blob;return makeUrl(blob);};
      HTMLAnchorElement.prototype.click=()=>{};
      document.querySelector('[data-workflow-action=export]').click();
    }finally{
      URL.createObjectURL=makeUrl;HTMLAnchorElement.prototype.click=download;
    }
    assert(file,'The workflow did not export a file');
    return JSON.parse(await file.text());
  }
  window.workflowRequestQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat,'Console did not start');
    applyTheme('light',false);DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    if(sessionStorage.getItem(marker)){
      click(await wait(directory,'Saved workflow missing'),'打开画布');
      await wait(()=>card('request'),'Saved graph missing');
      assert(config('extract').fields.length===2 && config('request').retry.count===1,'Saved node settings missing after reload');
      assert(config('request').headers[0].value==='QA','Authorized header did not survive reload');
      select('request');$('workflow-node-runtime-tab').click();
      await wait(()=>history().textContent.includes('异常出口') && history().textContent.includes('WORKFLOW_HTTP_STATUS'),'Error branch history missing after reload');
      await stage('replay');sessionStorage.removeItem(marker);
      window.workflowRequestQA={stage:'completed',checks:['parameter modal','tool schema import','model settings popover','curl import',
        'query interpolation','node debug','successful HTTP','retry and exception outlet','reopened settings and history']};
      return;
    }
    const scope={...AnalysisMode.capture(),mode:'professional'};
    const graph={version:2,nodes:[node('start','input','输入',35,{fields:[{name:'payload',type:'text',required:true,default:'{"symbol":"TEST","notify":false}'}]}),
      node('extract','extract','参数提取器',285,WorkflowNodeUI.defaults('extract')),
      node('request','http','HTTP 请求',550,{target:'demo_QUOTES',timeout:8,on_error:{mode:'branch'}}),
      node('success','output','正常输出',845,{format:'json',fields:[{name:'body',type:'any',required:true,source:'request.body'}]}),
      node('failure','output','异常输出',845,{format:'json',fields:[{name:'failure',type:'object',required:true,source:'request.error'}]},270)],
    edges:[edge('start','extract'),edge('extract','request'),edge('request','success'),edge('request','failure','error')]};
    const draft=await api('workflows/definitions','POST',{name,graph,draft:true},undefined,scope);
    DesktopWorkbench.useDefinition(draft);WorkflowChat.showCanvas();await wait(()=>card('extract'),'Canvas missing');DesktopWorkbench.fitCanvas();
    select('extract');
    panel().querySelector('[data-llm-parameters]').click();
    await wait(()=>document.querySelector('.workflow-llm-parameters:popover-open'),'Model parameter panel did not open');
    await stage('model');
    document.querySelector('.workflow-llm-parameters:popover-open').hidePopover();
    set(control(panel(),'来源文本'),'start.payload');
    click(panel(),'＋ 添加参数');
    const editor=await wait(()=>document.querySelector('.workflow-request-dialog[open]'),'Parameter dialog not opened');
    set(control(editor,'变量名'),'symbol');set(control(editor,'说明'),'证券代码');
    await stage('parameter');click(editor,'确认');
    click(panel(),'从工具定义导入');
    const importer=await wait(()=>document.querySelector('.workflow-request-dialog[open]'),'Tool import dialog not opened');
    set(control(importer,'工具参数 JSON Schema'),'{"type":"object","properties":{"notify":{"type":"boolean"}}}');
    click(importer,'导入');
    await stage('extract');
    set(control(panel(),'提取方式'),'json');
    click(panel(),'保存节点');assert(config('extract').fields.length===2,'Extraction fields not saved');
    select('request');click(panel(),'导入 cURL');
    const curl=await wait(()=>document.querySelector('.workflow-request-dialog[open]'),'cURL dialog not opened');
    set(control(curl,'cURL 命令'),"curl 'https://quotes.fixture.invalid/quote?symbol={{extract.symbol}}' -H 'X-Workflow-Mode: QA' -H 'X-Api-Key: export-fixture-secret'");
    click(curl,'应用到节点');assert(!curl.open,curl.innerText);
    control(panel(),'启用重试').click();set(control(panel(),'重试次数'),'1');set(control(panel(),'间隔（毫秒）'),'0');
    set(control(panel(),'失败行为'),'branch');click(panel(),'保存节点');
    assert(config('request').query[0].value==='{{extract.symbol}}' && config('request').on_error.mode==='branch','HTTP form did not save');
    assert(config('request').headers?.some(row=>row.name==='X-Workflow-Mode' && row.value==='QA'),'Authorized header was dropped from the canvas snapshot');
    const exported=await exportedGraph();
    const exportedHeaders=exported.nodes.find(item=>item.id==='request').data.config.headers;
    assert(exportedHeaders.length===1 && exportedHeaders[0].name==='X-Workflow-Mode' &&
      !JSON.stringify(exported).includes('export-fixture-secret'),'Export should retain the ordinary header and redact the credential');
    panel().scrollTop=0;await stage('http');
    control(panel(),'失败行为').scrollIntoView({block:'center'});await stage('http-options');
    $('desktop-workflow-save').click();
    await wait(()=>$('desktop-workflow-message').textContent.includes('已保存可运行版本'),'Workflow was not runnable');
    click(await wait(directory,'Saved workflow missing'),'打开画布');await wait(()=>card('extract')?.offsetWidth,'Saved canvas missing');
    for(const [id,trace] of [['extract','symbol'],['request','TEST']]){
      select(id);$('desktop-node-test').click();
      const dialog=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug did not open for '+id);
      set(dialog.elements.request,JSON.stringify({message:'',parameters:{payload:'{"symbol":"TEST","notify":false}'}}));dialog.requestSubmit();
      await wait(()=>!dialog.closest('dialog')?.open && history().textContent.includes(trace) && history().textContent.includes('SUCCESS'),'Debug output missing for '+id);
      document.querySelector('[data-workflow-surface=edit]').click();
    }
    async function run(payload,exit){
      click($('desktop-focus'),'运行流程');
      const form=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog not opened');
      set(form.elements.payload,payload);form.requestSubmit();
      await wait(()=>!form.isConnected,'Request submission did not finish');
      await wait(()=>card(exit)?.dataset.status==='completed','Workflow did not reach '+exit);
      card('request').click();
    }
    await run('{"symbol":"TEST","notify":false}','success');
    await wait(()=>history().textContent.includes('SUCCESS') && history().textContent.includes('TEST'),'Successful request trace missing');
    assert(history().textContent.includes('"mode": "QA"'),'Authorized header did not reach the HTTP transport');
    await stage('success');
    document.querySelector('[data-workflow-surface=edit]').click();
    await run('{"symbol":"FAIL","notify":false}','failure');
    await wait(()=>history().textContent.includes('异常出口') && history().textContent.includes('WORKFLOW_HTTP_STATUS'),'Exception branch trace missing');
    assert(history().textContent.includes('"attempt": 2'),'HTTP trace did not show the retry');
    assert(card('success').dataset.status==='skipped','Normal branch ran after HTTP failure');
    await stage('failure');sessionStorage.setItem(marker,'1');window.workflowRequestQA={stage:'reload'};
  })().catch(error=>{window.workflowRequestQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,config:panel()?.innerText.slice(0,1000),runtime:history()?.innerText.slice(0,1000)};});
})();
