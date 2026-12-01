/* Run through gstack browse in a disposable console at 127.0.0.1:18808. */
(() => {
  if(location.origin!=='http://127.0.0.1:18808')throw Error('Use the disposable workflow fixture');
  const qa={stage:'starting'};window.workflowScheduleQA=qa;
  const wait=async (predicate,message,attempts=240)=>{
    for(let at=0;at<attempts;at++){
      const value=await predicate();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const button=(host,label)=>[...host.querySelectorAll('button')].find(el=>el.textContent.trim()===label&&!el.hidden&&!el.disabled);
  const press=(host,label)=>{const action=button(host,label);assert(action,'Missing action: '+label);action.click();};
  const set=(control,value)=>{
    assert(control,'Missing input');control.value=value;
    control.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const selectOutput=ref=>{
    const outputPanel=editor();
    outputPanel.querySelector('[aria-label="添加输出变量"]').click();
    set(outputPanel.querySelector('[aria-label="输出变量名"]'),'result');
    outputPanel.querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const editor=()=>$('desktop-node-config');
  const field=(label,host=editor())=>[...host.querySelectorAll('label')]
    .find(el=>[...el.childNodes].some(child=>child.nodeType===Node.TEXT_NODE&&child.textContent.trim()===label))?.querySelector('input,select,textarea');
  const canvas=()=>$('desktop-focus');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const library=()=>$('workflow-node-library');
  const schedule=()=>document.querySelector('dialog[data-workflow-schedule][open]');
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const runOutput=()=>$('desktop-node-runtime').textContent;
  const context=()=>({...AnalysisMode.capture(),mode:'professional'});
  const name='每日定时验收';
  async function verify(){
    await wait(()=>memoryKey&&$('workflow-canvas-nav'),'Console did not initialize');
    await DesktopWorkbench.setMode('focus');
    $('workflow-canvas-nav').click();
    const fresh=await wait(()=>$('wfcat-new')&&!$('wfcat-new').closest('.workflow-catalog').hidden&&$('wfcat-new'),'Directory not available');
    fresh.click();$('workflow-canvas-empty').click();
    await wait(()=>button(library(),'定时触发'),'Schedule option unavailable in the library');
    press(library(),'定时触发');
    const start=graph().nodes[0];
    assert(start.data.config.schedule.timezone==='Asia/Shanghai','Unexpected default timezone');
    const target=new Date(Math.ceil((Date.now()+25_000)/60_000)*60_000);
    const time=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Shanghai'}).format(target);
    set(field('每日时刻'),time);set(field('触发消息'),'定时验收结果');press(editor(),'保存节点');
    card(start.id).querySelector('.out[data-port="value"]').click();
    await wait(()=>library().querySelector('[data-node-type=output]:not(:disabled):not([hidden])'),'Output option unavailable');
    library().querySelector('[data-node-type=output]').click();
    selectOutput(start.id+'.message');press(editor(),'保存节点');
    $('desktop-workflow-save').click();
    const form=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open] form'),'Save form unavailable');
    set(form.elements.name,name);form.requestSubmit();
    const saved=await wait(()=>[...document.querySelectorAll('.wfcat-card')].find(item=>item.textContent.includes(name)),
      'Saved card unavailable');
    assert(!button(saved,'在对话中使用'),'Schedule was exposed as a conversation entry');
    press(saved,'打开画布');
    await wait(()=>graph().nodes[0]?.data.config.schedule?.time===time,'Saved schedule did not reopen');
    press(canvas(),'运行流程');
    const controls=await wait(()=>schedule()&&button(schedule(),'启用当前版本')&&schedule(),'Schedule controls not available');
    press(controls,'启用当前版本');
    await wait(()=>controls.textContent.includes('已启用')&&controls.textContent.includes('下一次执行'),'Schedule did not enable');
    const {definition}=DesktopWorkbench.canvasSnapshot();
    const path='workflows/definitions/'+definition.id;
    qa.stage='enabled';qa.target=target.toISOString();
    press(controls,'测试触发');
    await wait(()=>runOutput().includes('定时测试')&&runOutput().includes('定时验收结果'),'Test run output unavailable');
    qa.stage='test-passed';
    let automatic;
    await wait(async()=>{
      const data=await api(path+'/runs','GET',undefined,undefined,context());
      automatic=data.items.find(item=>item.trigger?.kind==='schedule'&&item.status.state==='completed');
      return automatic;
    },'Timer did not complete a run',1000);
    assert(automatic.version===definition.revision,'Timer selected a different revision');
    assert(automatic.trigger.scheduled_at===target.toISOString().replace('.000Z','+00:00'),'Timer record did not preserve the planned instant');
    $('desktop-focus').querySelector('[data-workflow-surface=edit]').click();
    press(canvas(),'运行流程');
    await wait(()=>schedule()&&button(schedule(),'查看最近运行'),'Most recent scheduled run not linked');
    press(schedule(),'查看最近运行');
    await wait(()=>runOutput().includes('计划时刻')&&runOutput().includes('定时验收结果'),'Actual scheduled run did not open');
    qa.stage='timeline';
    await wait(()=>window.workflowScheduleContinue==='timeline','Screenshot gate expired');
    $('desktop-focus').querySelector('[data-workflow-surface=edit]').click();
    press(canvas(),'运行流程');
    await wait(()=>schedule()&&button(schedule(),'停用'),'Stop action unavailable');
    press(schedule(),'停用');
    await wait(()=>schedule().textContent.includes('已停用')&&!schedule().textContent.includes('下一次执行'),'Schedule did not stop');
    press(schedule(),'关闭');
    qa.stage='passed';qa.automatic=automatic.id;
  }
  verify().catch(error=>{
    qa.stage='failed';qa.error=error.stack;qa.message=$('desktop-workflow-message')?.textContent;
  });
  return 'Scheduled workflow browser verification started';
})()
