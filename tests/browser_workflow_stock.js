/* Run with --stock-fixture, or use --stock-stream-fixture and visit /?stock-stream#analysis. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable workflow fixture');
  const wait=async (check,message)=>{
    for(let i=0;i<220;i++){
      const value=check();if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,70));
    }
    throw Error(message);
  };
  const stage=async name=>{
    window.stockWorkflowQA={stage:name};
    await wait(()=>window.stockWorkflowContinue===name,'Screenshot gate timed out: '+name);
  };
  const action=(host,name)=>[...host.querySelectorAll('button')].find(button=>button.textContent.trim()===name);
  const assert=(condition,message)=>{if(!condition)throw Error(message);};
  const messages=()=>$('workflow-chat-messages');
  const run=()=>messages().querySelector('.wfchat-run:last-child');
  const answer=()=>run()?.querySelector('.wfchat-output > pre')?.textContent || '';
  const trace=()=>run()?.querySelector('.wfchat-trace');
  const plotted=()=>messages().querySelector('figure img')?.naturalWidth>0;
  const streamed=new URLSearchParams(location.search).has('stock-stream');
  const expected='样例市场截至 2025-11-26，收盘价从 1480.5 升至 1490.0。'+(streamed?'\n仅供演示。':'');
  const completed=()=>plotted() && answer()===expected && !$('workflow-chat-send').disabled;
  async function verifyStreaming() {
    const observed=[];
    const observer=new MutationObserver(()=>{
      const value=answer();
      if(value && observed.at(-1)!==value)observed.push(value);
    });
    observer.observe(messages(),{childList:true,subtree:true,characterData:true});
    try {
      $('workflow-chat-send').click();
      const thinking=await wait(()=>{
        const summary=trace()?.querySelector('summary');
        return !answer() && summary?.textContent.includes('正在思考') && summary;
      },'Thinking indicator did not appear before the answer');
      if(!trace().open)thinking.click();
      assert(trace().open,'Thinking details could not expand');
      trace().querySelector('summary').click();
      await wait(()=>trace() && !trace().open,'Thinking details could not collapse');
      await wait(()=>answer() && answer().length<expected.length,'A partial answer did not appear');
      const task=await api('tasks/'+run().dataset.run,'GET',undefined,undefined,AnalysisMode.capture());
      assert(['submitted','working','running'].includes(task.status.state),'A partial answer only appeared after the task completed');
      await wait(completed,'The completed stock chart or exact answer is missing');
    } finally { observer.disconnect(); }
    assert(observed.some((value,index)=>index>0 && value.length===observed[index-1].length+1 &&
      value.startsWith(observed[index-1])), 'Answer never advanced by a single character');
    assert(observed.every(value=>expected.startsWith(value)), 'Raw tool JSON or reasoning leaked into the visible answer');
    assert(run().querySelectorAll('.wfchat-output > pre').length===1,'The final answer duplicated its live preview');
    assert(trace() && !trace().open,'The progress section reopened after the user collapsed it');
    trace().querySelector('summary').click();
    assert(trace().open && trace().querySelector('details[data-step="agent"]'),'Finished progress could not expand');
  }
  const key='stock-workflow-fixture';
  window.stockWorkflowQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && messages(),'Workflow chat did not initialize');
    if(sessionStorage.getItem(key)){
      await wait(()=>plotted() && answer()===expected,'Reloaded chat did not show the saved chart and exact answer');
      sessionStorage.removeItem(key);
      window.stockWorkflowQA={stage:'passed'};
      return;
    }
    DesktopWorkbench.setMode('focus');$('workflow-canvas-nav').click();
    const card=()=>[...document.querySelectorAll('.wfcat-card')]
      .find(item=>!item.closest('.workflow-catalog').hidden && item.querySelector('h3')?.textContent==='股票问答 Agent');
    const tile=await wait(()=>card()&&action(card(),'在对话中使用')&&card(),'Runnable stock card missing');
    await stage('directory');
    tile.click();
    const agent=await wait(()=>document.querySelector('[data-workflow-node="agent"]'),'Agent card missing');
    agent.click();
    await wait(()=>$('desktop-node-config').textContent.includes('沪深日线'),'Market tool not shown in Agent settings');
    await stage('agent');
    $('workflow-canvas-nav').click();
    const use=await wait(()=>card()&&action(card(),'在对话中使用'),'Stock chat action missing');
    use.click();
    const message=$('workflow-chat-message');
    message.value='600519.SH 下一个交易日怎么看？请画图';message.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>$('workflow-chat-send').disabled===false,'Chat send is unavailable');
    if(streamed) await verifyStreaming();
    else {
      $('workflow-chat-send').click();
      await wait(completed,'Stock chart or answer missing');
    }
    await stage('answer');
    const id=run().dataset.run;
    const history=await wait(()=>[...$('workflow-chat-history').querySelectorAll('button')].find(row=>row.dataset.run===id),
      'Completed stock answer was missing from history');
    history.click();
    await wait(()=>$('workflow-chat-form').hidden && answer()===expected,'History did not show the complete answer');
    sessionStorage.setItem(key,'1');window.stockWorkflowQA={stage:'reload'};
  })().catch(error=>{window.stockWorkflowQA={stage:'failed',error:error.message,stack:error.stack};});
})();
