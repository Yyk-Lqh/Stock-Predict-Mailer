/* Import, save and replace old cards in a disposable gstack console. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable workflow fixture');
  const assert=(valid,message)=>{if(!valid)throw Error(message);};
  const wait=async (test,message)=>{
    for(let i=0;i<200;i++){const found=await test();if(found)return found;await new Promise(resolve=>setTimeout(resolve,80));}
    throw Error(message);
  };
  const card=id=>document.querySelector('[data-workflow-node="'+id+'"]');
  const state=()=>DesktopWorkbench.canvasSnapshot();
  const path='workflows/definitions';
  const marker='legacy-professional-qa';
  window.legacyNodesQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey&&window.WorkflowChat&&$('workflow-canvas-nav'),'控制台加载超时');
    const scope={...AnalysisMode.capture(),mode:'professional',knowledgeScope:'local'};
    const prior=sessionStorage.getItem(marker);
    if(prior){
      const saved=(await api(path,'GET',undefined,undefined,scope)).items.find(flow=>flow.id===prior);
      assert(saved.draft,'兼容流程应为草稿');
      const unknown=saved.graph.nodes.find(node=>node.id==='unknown-old');
      const trained=saved.graph.nodes.find(node=>node.id==='trained-old');
      assert(unknown.position.x===310 && unknown.data.legacy.config.lookback===30 && trained.data.modelVersion==='trained-fixture','旧配置或位置未保留');
      assert(saved.graph.edges.some(edge=>edge.source==='entry' && edge.target==='unknown-old'),'旧连线未保留');
      DesktopWorkbench.useDefinition(saved);WorkflowChat.showCanvas();
      await wait(()=>card('unknown-old'),'刷新后缺少旧节点');
      card('unknown-old').click();
      const cfg=$('desktop-node-config');
      assert(cfg.textContent.includes('旧条件')&&!cfg.textContent.includes('credential-fixture'),'旧条件或脱敏不正确');
      assert($('desktop-node-test').hidden,'缺执行器的卡片出现调试按钮');
      const form=$('workflow-node-editor');
      form.elements.type.value='validation';form.elements.type.dispatchEvent(new Event('input',{bubbles:true}));form.requestSubmit();
      const replaced=state().graph.nodes.find(node=>node.id==='unknown-old');
      assert(replaced.data.type==='validation'&&replaced.position.x===310,'替换未保留 ID 与位置');
      sessionStorage.removeItem(marker);
      window.legacyNodesQA={stage:'restored',types:saved.graph.nodes.map(node=>node.data.type)};
      return;
    }
    DesktopWorkbench.setMode('focus');DesktopWorkbench.useDefinition(null,{empty:true});WorkflowChat.showCanvas();
    const original=(id,type,index)=>({id,position:{x:30+index*280,y:190},data:{type,label:id,
      ...(type==='trained'?{modelVersion:'trained-fixture'}:type==='unknown_step'?{condition:'旧条件',config:{api_key:'credential-fixture',lookback:30}}:{})}});
    const migrated={version:1,nodes:[original('entry','input',0),original('unknown-old','unknown_step',1),
      original('old-model','model',2),original('trained-old','trained',3),original('risk-old','review',4),
      original('custom-old','custom',5)],edges:[{source:'entry',target:'unknown-old'}]};
    const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(migrated)],'legacy.json',{type:'application/json'}));
    const file=$('desktop-workflow-file');file.files=transfer.files;file.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>card('unknown-old')?.hasAttribute('data-draft'),'版本 1 导入未保留未知节点');
    $('desktop-workflow-save').click();
    const form=await wait(()=>document.querySelector('dialog[open] form:has([name=name])'),'草稿保存表单未打开');
    form.elements.name.value='旧版节点兼容验收';form.requestSubmit();
    const saved=await wait(()=>state().definition?.id,'草稿保存未完成');
    sessionStorage.setItem(marker,saved);
    window.legacyNodesQA={stage:'reload'};
  })().catch(error=>{window.legacyNodesQA={stage:'failed',message:error.message,stack:error.stack};});
})()
