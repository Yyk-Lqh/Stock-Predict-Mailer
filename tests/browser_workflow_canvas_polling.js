/* gstack with browser_console_fixture.py --port 18802 --workflow-trace-fixtures. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18802') throw Error('Use the disposable workflow trace fixture');
  const wait = async (check, message) => {
    for (let i=0; i<180; i++) {
      const value=check();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const node=(id,type,config)=>({id,data:{type,label:id,config}});
  const approval='polling-approval';
  const definition='workflows/definitions';
  const fetchBefore=window.fetch, cursors=[];
  const graph={version:2,nodes:[node('entry','input',{fields:[]}),node(approval,'human',{
    prompt:'检查长轨迹后继续',wait_seconds:150,fields:[{name:'reviewer',type:'text',required:true}]
  }),node('reply','output',{source:approval+'.reviewer',format:'text'})],
  edges:[{source:'entry',target:approval},{source:approval,target:'reply'}]};
  window.workflowCanvasPollingQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat,'Console did not initialize');
    DesktopWorkbench.setMode('focus');
    const scope=AnalysisMode.capture();
    const flow=await api(definition,'POST',{name:'长轨迹轮询验收',graph},undefined,scope);
    DesktopWorkbench.useDefinition(flow);WorkflowChat.showCanvas();
    window.fetch=(url,options)=>{
      const match=String(url).match(/\/tasks\/([a-z0-9]+)\/events\?after=(\d+)/);
      if(match)cursors.push({id:match[1],after:Number(match[2])});
      return fetchBefore(url,options);
    };
    document.querySelector('.workflow-run-primary').click();
    const form=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Canvas run form did not open');
    form.requestSubmit();
    await wait(()=>card(approval)?.dataset.status==='needs_input','Human step did not pause');
    const id=cursors[0]?.id;
    const requested=()=>cursors.filter(item=>item.id===id).map(item=>item.after);
    await wait(()=>requested().filter(after=>after>310).length>=2,'Two incremental polls were not observed');
    const duringPause=requested();
    const firstIncremental=duringPause.findIndex(after=>after>310);
    assert(duringPause[firstIncremental-1]>=300 && duringPause.slice(firstIncremental).every(after=>after>310),
      'Canvas re-read an earlier events page: '+duringPause.join(','));
    card(approval).click();
    const review=await wait(()=>$('desktop-node-runtime').querySelector('.workflow-human-action'),'Resume form missing');
    review.querySelector('input,textarea').value='完成长轨迹复核';review.requestSubmit();
    await wait(()=>card('reply')?.dataset.status==='completed','The paused run did not complete');
    const beforeIdle=requested().length;
    await new Promise(resolve=>setTimeout(resolve,1800));
    assert(requested().length===beforeIdle,'Terminal archive kept reading events');
    document.querySelector('[data-workflow-surface="edit"]').click();
    card('reply').click();
    document.querySelector('[data-node-view="runtime"]').click();
    await wait(()=>$('desktop-node-runtime').textContent.includes('完成长轨迹复核'),'Terminal node result missing');
    const beforeNodeIdle=requested().length;
    await new Promise(resolve=>setTimeout(resolve,5600));
    assert(requested().length===beforeNodeIdle,'Terminal node inspector kept reading events');
    window.workflowCanvasPollingQA={stage:'passed',duringPause,beforeIdle,beforeNodeIdle};
  })().catch(error=>{window.workflowCanvasPollingQA={stage:'failed',error:error.stack,cursors};})
    .finally(()=>{window.fetch=fetchBefore;});
  return 'Canvas polling checks started';
})()
