/* Check prediction settings from the current catalog in a disposable gstack console. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable workflow fixture');
  const wait=async (check,message)=>{
    for(let i=0;i<180;i++){
      const value=check();if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(message);
  };
  window.predictionPanelsQA={stage:'starting'};
  (async()=>{
    await wait(()=>window.WorkflowChat && memoryKey,'Console not ready');
    const model=await api('models','POST',{name:'预测面板 Mock',provider:'mock'});
    const settings=await api('settings');
    await api('settings','PUT',{...settings,default_model_id:model.id});
    DesktopWorkbench.setMode('focus');
    const c=await api('workflows/catalog');
    $('workflow-canvas-nav').click();
    const systemCard=await wait(()=>[...document.querySelectorAll('.wfcat-card')]
      .find(card=>!card.closest('.workflow-catalog').hidden && card.querySelector('h3')?.textContent==='系统分析流程'),
      'System workflow card missing');
    systemCard.click();
    const graph=structuredClone(c.system);
    const original=DesktopWorkbench.canvasSnapshot().graph;
    const selectors={retrieval:'[name=binding]',merge:'[name=model]',chart:'[name=renderer]',report:'[name=renderer]',
      database:'[name=source]',tool:'[name=tool]'};
    const titles={input:'本轮资料',validation:'校验范围',forecast:'归档条件',knowledge:'检索条件',delivery:'发送条件'};
    async function checkPanel(node){
      const card=await wait(()=>document.querySelector(`[data-workflow-node="${node.id}"]`),'Missing card '+node.id);
      card.click();$('workflow-node-config-tab').click();
      const config=$('desktop-node-config'), kind=node.data.type;
      const inspector=$('desktop-workflow-inspector');
      await wait(()=>inspector.dataset.node===node.id && config.textContent.trim(),'Missing panel '+node.id);
      const variant=kind==='analysis'?'agent':'prediction';
      if(card.dataset.variant!==variant || inspector.dataset.variant!==variant || config.querySelector('select[name=type]'))
        throw Error('Legacy prediction editor is still visible for '+node.id);
      const selector=selectors[kind];
      if(selector && !config.querySelector(selector)?.getClientRects().length)throw Error('Missing control '+node.id+': '+selector);
      if(titles[kind] && ![...config.querySelectorAll('h4')].some(heading=>heading.textContent===titles[kind]))
        throw Error('Missing node settings '+node.id);
      window.predictionPanelsQA={stage:node.id};
      await wait(()=>window.predictionPanelsContinue===node.id,'Screenshot timed out '+node.id);
    }
    for(const node of graph.nodes)await checkPanel(node);
    document.querySelector('[data-workflow-node="charts"]').click();
    const form=$('workflow-node-editor'), renderer=form.elements.renderer;
    renderer.value='chart_bar';renderer.dispatchEvent(new Event('input',{bubbles:true}));form.requestSubmit();
    const saved=DesktopWorkbench.canvasSnapshot().graph;
    if(saved.nodes.find(node=>node.id==='charts')?.data.config.renderer!=='chart_bar' ||
        JSON.stringify(saved.edges)!==JSON.stringify(original.edges))
      throw Error('Renderer edit failed or changed the template connections');
    for(const [kind,config] of [['database',{source:'tasks',query:'archived'}],['tool',{tool:'facts_audit'}]]){
      graph.nodes.push({id:kind,position:{x:60,y:750+graph.nodes.length*50},data:{type:kind,label:c.nodes[kind].label,config}});
    }
    DesktopWorkbench.useDefinition({id:'prediction-panels',revision:'fixture',name:'预测设置验收',mode:'custom',graph});
    WorkflowChat.showCanvas();
    for(const node of graph.nodes.slice(-2))await checkPanel(node);
    window.predictionPanelsQA={stage:'passed',panels:graph.nodes.length};
  })().catch(error=>{window.predictionPanelsQA={stage:'failed',error:error.message};});
})();
