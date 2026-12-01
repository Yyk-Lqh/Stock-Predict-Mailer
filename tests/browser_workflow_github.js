/* gstack verification in a disposable console at 127.0.0.1:18810. */
(() => {
  if(location.origin!=='http://127.0.0.1:18810')throw Error('Use the disposable GitHub fixture');
  const isRelease=new URLSearchParams(location.search).get('event')==='release';
  const eventType=isRelease?'release':'push';
  const qa={stage:'starting'};window.workflowGitHubQA=qa;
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
    assert(target,'Missing field');target.value=value;target.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const canvas=()=>$('desktop-focus'), editor=()=>$('desktop-node-config'), library=()=>$('workflow-node-library');
  const dialog=()=>document.querySelector('dialog[data-workflow-integration][open]');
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
  async function post(url,secret,type,event,content){
    const encoder=new TextEncoder(), body=JSON.stringify(content);
    const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const hash=await crypto.subtle.sign('HMAC',key,encoder.encode(body));
    const hex=[...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    return fetch(url,{method:'POST',credentials:'omit',body,headers:{'Content-Type':'application/json',
      'X-GitHub-Event':type,'X-GitHub-Delivery':event,'X-Hub-Signature-256':'sha256='+hex}});
  }
  async function verify(){
    await wait(()=>memoryKey&&$('workflow-canvas-nav'),'Console did not initialize');
    await DesktopWorkbench.setMode('focus');
    $('workflow-canvas-nav').click();
    const fresh=await wait(()=>$('wfcat-new')&&!$('wfcat-new').closest('.workflow-catalog').hidden&&$('wfcat-new'),'Directory unavailable');
    fresh.click();$('workflow-canvas-empty').click();
    await wait(()=>button(library(),'GitHub 集成事件'),'GitHub node unavailable');
    press(library(),'GitHub 集成事件');
    const start=DesktopWorkbench.canvasSnapshot().graph.nodes[0];
    const repo={id:42,full_name:'qa/example'};
    set(field('GitHub 仓库'),repo.full_name);
    if(isRelease) {
      set(field('GitHub 事件'),'release');
      assert(field('分支（可留空）').closest('label').hidden,'Branch selector remained visible for Releases');
      assert(!field('包含预发布').checked,'Prereleases should be opt-in');
    } else set(field('分支（可留空）'),'main');
    press(editor(),'保存节点');
    document.querySelector('[data-workflow-node="'+start.id+'"] .out[data-port=event]').click();
    await wait(()=>library().querySelector('[data-node-type=output]:not([hidden]):not(:disabled)'),'Output unavailable');
    library().querySelector('[data-node-type=output]').click();
    selectOutput(start.id+'.event');press(editor(),'保存节点');
    $('desktop-workflow-save').click();
    const form=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open] form'),'Save action unavailable');
    const name=isRelease?'GitHub Release 验收':'GitHub 推送验收';set(form.elements.name,name);form.requestSubmit();
    const card=await wait(()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(name)),'Saved flow unavailable');
    assert(!button(card,'在对话中使用'),'Integration appeared as a conversation entry');
    press(card,'打开画布');press(canvas(),'运行流程');
    await wait(()=>dialog()&&button(dialog(),'启用当前版本'),'Subscription controls did not open');
    press(dialog(),'启用当前版本');
    const secret=await wait(()=>dialog()?.querySelector('[data-webhook-secret]')?.value,'New credential unavailable');
    const url=dialog().textContent.match(/http:\/\/127\.0\.0\.1:18810\/api\/workflow-integrations\/github\/[a-f0-9]{32}/)?.[0];
    assert(url&&dialog().textContent.includes('等待 GitHub 投递'),'No waiting subscription status');
    const sample=JSON.parse(dialog().querySelector('textarea').value);
    if(isRelease)assert(sample.action==='published'&&sample.release?.tag_name,'Release test sample missing');
    const ping=await post(url,secret,'ping','local-ping',{repository:repo,zen:'fixture handshake',hook:{events:[eventType]}});
    assert((await ping.json()).status==='verified','GitHub ping did not verify the subscription');
    press(dialog(),'刷新订阅状态');await wait(()=>dialog().textContent.includes('已收到'),'Delivery proof unavailable');
    const packet=isRelease?{repository:repo,action:'published',release:{id:7,tag_name:'v2.0.0',name:'验收发布',
      published_at:new Date().toISOString(),draft:false,prerelease:false,body:'Not part of event output'}}:
      {repository:repo,ref:'refs/heads/main',before:'0'.repeat(40),after:'1'.repeat(40),
        created:false,deleted:false,forced:false,commits:[{message:'Not part of event output'}]};
    const filtered=isRelease?{...packet,release:{...packet.release,prerelease:true}}:{...packet,ref:'refs/heads/develop'};
    const ignored=await post(url,secret,eventType,'filtered-delivery',filtered);
    assert((await ignored.json()).status==='ignored','Non-matching delivery was not ignored');
    const delivery='native-'+eventType;
    const accepted=await post(url,secret,eventType,delivery,packet);
    assert(accepted.status===202,'Native delivery failed with HTTP '+accepted.status);
    const task=await accepted.json();
    const replay=await (await post(url,secret,eventType,'replayed-id',packet)).json();
    assert(replay.duplicate&&replay.id===task.id,'Same signed delivery started a second run');
    press(dialog(),'关闭');press(canvas(),'运行记录');
    const record=await wait(()=>[...document.querySelectorAll('dialog[open] .workflow-run-list button')]
      .find(item=>item.textContent.startsWith('GitHub 集成事件')),'Push history unavailable');
    record.click();await wait(()=>$('desktop-node-runtime').textContent.includes(delivery)&&
      $('desktop-node-runtime').textContent.includes('qa/example'),'GitHub event not shown in runtime');
    if(isRelease)assert($('desktop-node-runtime').textContent.includes('v2.0.0'),'Release tag missing from runtime');
    assert(!$('desktop-node-runtime').textContent.includes('Not part of event output'),'Raw commit data was shown');
    qa.stage='timeline';
    await wait(()=>window.workflowGitHubContinue==='timeline','Screenshot gate expired');
    canvas().querySelector('[data-workflow-surface=edit]').click();press(canvas(),'运行流程');
    await wait(()=>dialog()&&button(dialog(),'停用'),'Subscription stop action missing');
    press(dialog(),'停用');await wait(()=>dialog().textContent.includes('已停用'),'Subscription did not stop');
    assert((await post(url,secret,eventType,'disabled-delivery',packet)).status===403,'Stopped subscription accepted a delivery');
    press(dialog(),'关闭');
    qa.stage='passed';qa.run=task.id;
  }
  verify().catch(error=>{qa.stage='failed';qa.error=error.stack;qa.message=$('desktop-workflow-message')?.textContent;});
  return 'GitHub integration verification started';
})()
