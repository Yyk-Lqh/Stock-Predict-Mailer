/* gstack verification in a disposable console at 127.0.0.1:18809. */
(() => {
  if(location.origin!=='http://127.0.0.1:18809')throw Error('Use the disposable webhook fixture');
  const qa={stage:'starting'};window.workflowWebhookQA=qa;
  const wait=async (get,message)=>{
    for(let i=0;i<330;i++){
      const value=await get();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const button=(root,label)=>[...root.querySelectorAll('button')].find(el=>el.textContent.trim()===label&&!el.disabled&&!el.hidden);
  const press=(root,label)=>{const target=button(root,label);assert(target,'Missing action: '+label);target.click();};
  const set=(target,value)=>{
    assert(target,'Missing input');
    target.value=value;target.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const canvas=()=>$('desktop-focus'), editor=()=>$('desktop-node-config');
  const library=()=>$('workflow-node-library'), dialog=()=>document.querySelector('dialog[data-workflow-webhook][open]');
  const output=()=>$('desktop-node-runtime').textContent;
  const selectOutput=ref=>{
    const outputPanel=editor();
    outputPanel.querySelector('[aria-label="添加输出变量"]').click();
    set(outputPanel.querySelector('[aria-label="输出变量名"]'),'result');
    outputPanel.querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const field=label=>[...editor().querySelectorAll('label')].find(item=>[...item.childNodes]
    .some(child=>child.nodeType===Node.TEXT_NODE&&child.textContent.trim()===label))?.querySelector('input,select,textarea');
  const signAndPost=async (url,secret,event,body)=>{
    const timestamp=String(Math.floor(Date.now()/1000)), endpoint=new URL(url).pathname.split('/').at(-1);
    const encoder=new TextEncoder();
    const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const signature=await crypto.subtle.sign('HMAC',key,encoder.encode([endpoint,timestamp,event,body].join('\n')));
    const hex=[...new Uint8Array(signature)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    return fetch(url,{method:'POST',credentials:'omit',body,headers:{'Content-Type':'application/json',
      'X-Workflow-Timestamp':timestamp,'X-Workflow-Event-Id':event,'X-Workflow-Signature':'sha256='+hex}});
  };
  async function verify(){
    await wait(()=>memoryKey&&$('workflow-canvas-nav'),'Console did not initialize');
    await DesktopWorkbench.setMode('focus');
    $('workflow-canvas-nav').click();
    const fresh=await wait(()=>$('wfcat-new')&&!$('wfcat-new').closest('.workflow-catalog').hidden&&$('wfcat-new'),'Directory unavailable');
    fresh.click();$('workflow-canvas-empty').click();
    await wait(()=>button(library(),'Webhook 触发'),'Webhook option unavailable');
    press(library(),'Webhook 触发');
    const start=DesktopWorkbench.canvasSnapshot().graph.nodes[0];
    assert(start.data.config.webhook.knowledge_scope==='private','New endpoint did not default to private scope');
    document.querySelector('[data-workflow-node="'+start.id+'"] .out[data-port=value]').click();
    await wait(()=>library().querySelector('[data-node-type=output]:not([hidden]):not(:disabled)'),'Output unavailable');
    library().querySelector('[data-node-type=output]').click();
    selectOutput(start.id+'.message');press(editor(),'保存节点');
    $('desktop-workflow-save').click();
    const form=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open] form'),'Save form unavailable');
    const name='Webhook 签名验收';set(form.elements.name,name);form.requestSubmit();
    const card=await wait(()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(name)),'Saved flow missing');
    assert(!button(card,'在对话中使用'),'Webhook flow appeared as a conversation entry');
    card.click();press(canvas(),'运行流程');
    await wait(()=>dialog()&&button(dialog(),'启用当前版本'),'Webhook settings did not open');
    press(dialog(),'启用当前版本');
    const secret=await wait(()=>dialog()?.querySelector('[data-webhook-secret]')?.value,'New credential missing');
    const url=dialog().textContent.match(/http:\/\/127\.0\.0\.1:18809\/api\/workflow-hooks\/[a-f0-9]{32}/)?.[0];
    assert(url,'Endpoint URL missing');
    const originalFetch=window.fetch, attempts=[];
    window.fetch=async (path, options)=>{
      const response=await originalFetch(path,options);
      if(options?.method==='POST'&&String(path).endsWith('/webhook/test')){
        attempts.push({key:JSON.parse(options.body).key, response:await response.clone().json()});
        if(attempts.length<3)throw Error('测试响应断开');
      }
      return response;
    };
    try {
      set(dialog().querySelector('textarea'),'{"message":"手动测试","parameters":{}}');press(dialog(),'测试触发');
      await wait(()=>dialog()?.textContent.includes('测试响应断开')&&button(dialog(),'测试触发'),'First disconnected test did not recover');
      set(dialog().querySelector('textarea'),'{ "message": "手动测试", "parameters": {} }');press(dialog(),'测试触发');
      await wait(()=>attempts.length===2&&button(dialog(),'测试触发'),'Identical test retry did not recover');
      assert(attempts[0].key===attempts[1].key&&attempts[0].response.id===attempts[1].response.id,
        'Retry after losing a response duplicated a test run');
      set(dialog().querySelector('textarea'),'{"message":"修改后再测","parameters":{}}');press(dialog(),'测试触发');
      await wait(()=>output().includes('Webhook 测试')&&output().includes('修改后再测'),'Changed test payload did not execute');
      assert(attempts[2].key!==attempts[0].key&&attempts[2].response.id!==attempts[0].response.id,
        'Changed test payload reused a previously accepted test run');
    } finally { window.fetch=originalFetch; }
    const body='{"message":"签名事件","parameters":{}}', event='browser-event';
    const accepted=await signAndPost(url,secret,event,body);
    assert(accepted.status===202,'Signed request returned '+accepted.status);
    const info=await accepted.json();
    const replay=await (await signAndPost(url,secret,event,body)).json();
    assert(replay.duplicate&&replay.id===info.id,'Duplicate request started another task');
    assert((await signAndPost(url,secret,event,'{"message":"另一个请求"}')).status===409,'Different content did not conflict');
    canvas().querySelector('[data-workflow-surface=edit]').click();press(canvas(),'运行记录');
    const record=await wait(()=>[...document.querySelectorAll('dialog[open] .workflow-run-list button')]
      .find(item=>item.textContent.startsWith('Webhook 触发')),'Signed event was not added to history');
    record.click();await wait(()=>output().includes(event)&&output().includes('签名事件'),'Signed event output missing');
    qa.stage='timeline';
    await wait(()=>window.workflowWebhookContinue==='timeline','Screenshot gate expired');
    canvas().querySelector('[data-workflow-surface=edit]').click();press(canvas(),'运行流程');
    await wait(()=>dialog()&&button(dialog(),'轮换密钥'),'Rotation action missing');
    press(dialog(),'轮换密钥');
    const rotated=await wait(()=>dialog()?.querySelector('[data-webhook-secret]')?.value,'Rotated credential missing');
    assert(rotated!==secret,'Credential did not change');
    assert((await signAndPost(url,secret,event,body)).status===403,'Old credential was accepted after rotation');
    assert((await (await signAndPost(url,rotated,event,body)).json()).id===info.id,'Rotation cleared event deduplication');
    press(dialog(),'停用');
    await wait(()=>dialog().textContent.includes('已停用'),'Stop action did not update status');
    assert((await signAndPost(url,rotated,'disabled-event',body)).status===403,'Disabled endpoint accepted an event');
    press(dialog(),'关闭');
    qa.stage='passed';qa.run=info.id;
  }
  verify().catch(error=>{qa.stage='failed';qa.error=error.stack;qa.message=$('desktop-workflow-message')?.textContent;});
  return 'Webhook browser verification started';
})()
