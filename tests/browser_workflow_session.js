/* gstack acceptance of session variables in a disposable workflow console. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (check,message)=>{
    for(let attempt=0;attempt<400;attempt++){
      const result=check();if(result)return result;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error(message);
  };
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  const panel=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const field=(key,root=panel())=>root.querySelector('[data-config-key="'+key+'"]');
  const fieldLabel=(label,root=panel())=>[...root.querySelectorAll('label')].find(item=>[...item.childNodes]
    .some(child=>child.nodeType===Node.TEXT_NODE && child.textContent.trim()===label))?.querySelector('input,select');
  const card=id=>document.querySelector('[data-workflow-node="'+CSS.escape(id)+'"]');
  const click=(host,label)=>{
    const button=[...host.querySelectorAll('button')].find(item=>item.textContent.trim()===label && !item.disabled && !item.hidden);
    assert(button,'Missing action: '+label);button.click();
  };
  const set=(control,value)=>{
    assert(control,'Missing control for '+value);control.value=value;
    assert(control.value===value,'Unavailable value: '+value);
    control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const stage=async name=>{
    window.workflowSessionQA={stage:name};
    await wait(()=>window.workflowSessionContinue===name,'Screenshot gate expired: '+name);
  };
  const name='会话变量验收', marker='workflow-session-saved';
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const select=id=>{card(id).click();$('workflow-node-config-tab').click();};
  const save=()=>click(panel(),'保存节点');
  const flow=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(name)&&
    !item.closest('.workflow-catalog').hidden);
  const ui=part=>$('workflow-chat-'+part);
  const latest=()=>ui('messages').querySelector('.wfchat-run:last-child');
  async function openChat(){
    if(ui('choose').textContent===name && !ui('form').closest('.workflow-chat').hidden)return;
    $('workflow-canvas-nav').click();
    click(await wait(flow,'Saved workflow missing'),'在对话中使用');
    await wait(()=>ui('choose').textContent===name && !ui('send').disabled,'Workflow chat did not open');
  }
  async function send(message,value,amount){
    const prior=latest();
    await wait(()=>!ui('send').disabled,'Workflow send button disabled');
    if(amount!==undefined)set(ui('input-amount'),amount);
    set(ui('message'),message);ui('form').requestSubmit();
    await wait(()=>latest() && latest()!==prior && latest().querySelector('.wfchat-output')?.textContent.includes(value),
      'Unexpected output for '+message);
    return latest();
  }

  async function verify(){
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    applyTheme('light',false);
    DesktopWorkbench.setMode('focus');
    if(sessionStorage.getItem(marker)){
      await openChat();
      const prior=await wait(()=>latest()?.querySelector('.wfchat-output')?.textContent.includes('42') && latest(),'Saved write did not reload');
      click(prior,'在画布查看本次运行');
      await wait(()=>card('write')?.dataset.status==='completed','Historical write did not reopen');
      card('write').click();
      await wait(()=>runtime().textContent.includes('已提交') && runtime().textContent.includes('会话版本'),'Commit event missing');
      [...runtime().querySelectorAll('h4')].find(item=>item.textContent==='会话变量')?.scrollIntoView({block:'start'});
      await stage('replay');
      await openChat();
      await send('read','42');await stage('next-turn');
      await send('reset','0');await send('read','0');await stage('reset');
      sessionStorage.removeItem(marker);
      window.workflowSessionQA={stage:'completed',checks:['declared default','typed assignment','saved revision',
        'write in chat','reload','historic commit event','read across turns','reset and read defaults']};
      return;
    }
    $('workflow-canvas-nav').click();
    const fresh=await wait(()=>!$('wfcat-new').closest('.workflow-catalog').hidden&&$('wfcat-new'),'Directory missing');
    fresh.click();
    const node=(id,type,label,x,y,config)=>({id,position:{x,y},data:{type,label,config}});
    const edge=(source,target,output='value')=>({source,target,output});
    const nodes=[
      node('start','input','输入',50,180,{fields:[{name:'amount',label:'数值',type:'number',required:false,default:0}]}),
      node('route','branch','操作',320,180,{source:'start.message',fallback:true,cases:[
        {id:'write',label:'覆盖',operation:'equals',match:'write'},{id:'reset',label:'恢复默认值',operation:'equals',match:'reset'}]}),
      node('write','assign','覆盖变量',580,60,{source:'start.amount',name:'current',value_type:'number'}),
      node('reset','assign','恢复变量',580,380,{source:'start.amount',name:'current',value_type:'number'}),
      node('written','output','写入结果',845,50,{source:'write.current',format:'json'}),
      node('read','output','读取结果',845,210,{source:'start.current',format:'json'}),
      node('reset_value','output','恢复结果',845,390,{source:'reset.current',format:'json'}),
    ];
    const edges=[edge('start','route'),edge('route','write','write'),edge('route','reset','reset'),edge('route','read','default'),
      edge('write','written'),edge('reset','reset_value')];
    const transfer=new DataTransfer(), picker=$('desktop-workflow-file');
    transfer.items.add(new File([JSON.stringify({version:2,nodes,edges})],'session-flow.json',{type:'application/json'}));
    picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>card('route'),'Draft graph did not import');
    DesktopWorkbench.fitCanvas();
    select('start');
    [...panel().querySelectorAll('summary')].find(item=>item.textContent==='会话变量').click();
    const entry=fieldLabel('入口方式');
    set(entry,'schedule');
    assert([...panel().querySelectorAll('button')].find(item=>item.textContent==='添加会话变量').disabled,
      'Scheduled entry can add a conversation variable');
    set(entry,'manual');
    click(panel(),'添加会话变量');
    set(fieldLabel('会话变量名'),'current');
    set(fieldLabel('会话变量类型'),'number');
    set(fieldLabel('会话默认值（JSON）'),'0');
    await stage('declaration');save();
    assert(graph().nodes[0].data.config.session_variables[0].default===0,'Typed default did not save');
    for(const id of ['write','reset']){
      select(id);set(field('scope'),'conversation');set(field('name'),'current');
      if(id==='reset'){
        set(field('operation'),'reset');
        assert(field('source').disabled,'Reset still allowed a source reference');
      }
      save();
    }
    assert(card('reset').textContent.includes('恢复默认值') && !card('reset').textContent.includes('待配置'),
      'The reset card still expects an upstream variable');
    select('write');await stage('assignment');
    assert(await DesktopWorkbench.checkWorkflow(),'Saved assignments did not validate');
    $('desktop-workflow-save').click();
    const naming=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open] form'),'Save form missing');
    set(naming.elements.name,name);naming.requestSubmit();
    await openChat();
    await send('write','42','42');
    await stage('first-turn');
    sessionStorage.setItem(marker,'1');
    window.workflowSessionQA={stage:'reload'};
  }
  window.workflowSessionQA={stage:'starting'};
  verify().catch(error=>{window.workflowSessionQA={stage:'failed',message:error.message,stack:error.stack,feedback:ui('feedback')?.textContent};});
})()
