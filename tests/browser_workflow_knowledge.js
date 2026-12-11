/* gstack browser acceptance using the seeded loopback knowledge service. */
(() => {
  if(location.hostname!=='127.0.0.1')throw Error('Use the disposable console fixture');
  const wait=async (read,message)=>{
    for(let i=0;i<420;i++){
      const value=read();
      if(value)return value;
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error(message);
  };
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const config=()=>$('desktop-node-config'), runtime=()=>$('desktop-node-runtime');
  const graph=()=>DesktopWorkbench.canvasSnapshot().graph;
  const node=type=>graph().nodes.find(item=>item.data.type===type);
  const card=item=>document.querySelector('[data-workflow-node="'+item.id+'"]');
  const button=(root,label)=>[...root.querySelectorAll('button')].find(item=>!item.disabled && item.textContent.trim()===label);
  const click=(root,label)=>{const control=button(root,label);assert(control,'Missing action '+label);control.click();};
  const hit=control=>{
    assert(control && !control.disabled,'Control disabled');
    const rect=control.getBoundingClientRect();
    assert(rect.width && control.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)),
      'Control not hittable: '+(control.ariaLabel || control.textContent));
    control.click();
  };
  const set=(input,value)=>{
    assert(input,'Missing input '+value);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const stage=async name=>{
    window.workflowKnowledgeQA={stage:name};
    await wait(()=>window.workflowKnowledgeContinue===name,'Screenshot stage timed out '+name);
  };
  const multi=new URLSearchParams(location.search).get('knowledge')==='multi';
  const kind=multi?'knowledge-retrieval-v2':'knowledge';
  const name=multi?'多库知识检索与模型验收':'知识检索浏览器验收';
  const marker='knowledge-node-saved:'+kind;
  const first='技术知识问答与文档解读', second='研究资料';
  const inDirectory=()=>[...document.querySelectorAll('.wfcat-card')].find(item=>
    !item.closest('.workflow-catalog').hidden && item.textContent.includes(name));
  const select=item=>{card(item).click();$('workflow-node-config-tab').click();};
  const pick=type=>{
    const item=$('workflow-node-library').querySelector('[data-node-type="'+type+'"]');
    assert(item && !item.disabled,'Unavailable node '+type);item.click();return node(type);
  };
  const selectOutput=(ref,name='result')=>{
    const outputPanel=config();
    outputPanel.querySelector('[aria-label="添加输出变量"]').click();
    set(outputPanel.querySelector('[aria-label="输出变量名"]'),name);
    outputPanel.querySelector('[aria-label="选择输出变量来源"]').click();
    const choice=document.querySelector('.workflow-knowledge-popup:popover-open [data-ref="'+ref+'"]');
    assert(choice,'Output variable unavailable '+ref);choice.click();
  };
  const save=()=>click(config(),'保存节点');
  const retrieval=multi?'auto':'lexical';
  const receipt=()=>{
    assert(/"source_version":\s*"[^"]+"/.test(runtime().textContent),'Knowledge receipt lost the source version');
    if(multi)assert(runtime().textContent.includes('未启用语义向量索引'),'Lexical downgrade warning not shown');
  };
  async function openCitation(filename, visit = false) {
    const source=await wait(()=>runtime().querySelector('[aria-label="查看来源定位 '+filename+'"]'),'Citation button unavailable');
    source.click();
    await wait(()=>source.parentElement.textContent.includes('版本 ') &&
      source.parentElement.textContent.includes('Retriever sample market inventory'),'Exact source version did not open');
    if (!visit) return;
    const version=source.parentElement.textContent.match(/版本 ([a-f0-9]{32})/)?.[1];
    assert(version,'Citation version ID missing');
    click(source.parentElement,'查看文档与版本');
    await wait(()=>location.hash.startsWith('#knowledge/document/') && location.hash.endsWith('/'+version) &&
      !$('knowledge-detail').hidden &&
      $('knowledge-detail').textContent.includes(version),'Citation did not open the same document version in the library');
    assert(AnalysisMode.active()==='professional','Opening the knowledge source changed the analysis mode');
    return {hash:location.hash, version};
  }
  window.workflowKnowledgeQA={stage:'starting'};
  (async()=>{
    await wait(()=>memoryKey && window.WorkflowChat && $('workflow-canvas-nav'),'Console did not initialize');
    document.querySelector('.site-rail [data-desktop-mode="focus"]').click();
    await wait(()=>document.querySelector('.site-rail [data-desktop-mode="focus"][aria-pressed="true"]'),'Professional mode did not open');
    if(sessionStorage.getItem(marker)){
      const opened=JSON.parse(sessionStorage.getItem(marker));
      if(opened.hash){
        const details=$('knowledge-detail');
        const matches=()=>location.hash===opened.hash && !details.hidden && details.textContent.includes(opened.version);
        await wait(matches,'Document address did not reopen the same version after reload');
        const wrongScope=opened.hash.replace('/local/','/private/');
        assert(wrongScope!==opened.hash,'Expected a local-only seeded document');
        location.hash=wrongScope;
        await wait(()=>details.hidden && $('notice').textContent.includes('当前身份无法查看此文档'),
          'A document opened from an inaccessible scope');
        assert(AnalysisMode.active()==='professional','Document address changed the analysis mode');
        history.back();
        await wait(matches,'Back did not restore the accessible source');
        await stage('citation-document');
        history.back();
        await wait(()=>location.hash==='#workflow-canvas' && runtime().textContent.includes('research-notes.txt'),
          'Back did not restore the workflow run and source node');
      }
      $('workflow-canvas-nav').click();
      (await wait(inDirectory,'Saved workflow missing')).click();
      const knowledge=await wait(()=>node(kind),'Knowledge node did not reopen');
      select(knowledge);
      await wait(()=>config().textContent.includes(first),'Saved library names did not reload');
      assert(knowledge.data.config.libraries.length===2 && knowledge.data.config.limit===3 &&
        knowledge.data.config.metadata_mode==='automatic','Node controls did not persist');
      $('workflow-node-runtime-tab').click();
      await wait(()=>runtime().textContent.includes('SUCCESS') && runtime().textContent.includes('research-notes.txt'),'Saved run did not replay');
      receipt();
      if(multi)await openCitation('research-notes.txt');
      await stage('replay');
      sessionStorage.removeItem(marker);
      window.workflowKnowledgeQA={stage:'completed',checks:['query picker','library dialog','Top K and threshold',
        'automatic metadata','result port','debug','workflow run','saved revision','history replay','source version',
        ...(multi?['branch bypass and skipped nodes','runtime citation passed to LLM','lexical downgrade warning',
          'workspace and private scope isolation', 'clickable historical citations']:[])]};
      return;
    }
    applyTheme('light',false);
    $('workflow-canvas-nav').click();$('wfcat-new').click();$('workflow-canvas-empty').click();
    await wait(()=>$('workflow-node-library').querySelector('[data-node-type=input]:not(:disabled)'),'Catalog unavailable');
    const start=pick('input');
    card(start).querySelector('.out[data-port=value]').click();
    let branch, bypass;
    if(multi){
      branch=pick('branch');
      click(config(),'＋ 添加条件');
      const rule=config().querySelector('.workflow-branch-condition');
      set(rule.querySelector('[aria-label="条件变量"]'),start.id+'.message');
      set(rule.querySelector('[aria-label="运算符"]'),'contains');
      set(rule.querySelector('[aria-label="比较值"]'),'market');
      save();
      card(branch).querySelector('.out[data-port=default]').click();
      bypass=pick('output');
      selectOutput(start.id+'.message','bypassed');save();
      const match=node('branch').data.config.cases[0].id;
      card(branch).querySelector('.out[data-port="'+match+'"]').click();
    }
    const knowledge=pick(kind);
    assert(card(knowledge).offsetWidth===208 && $('desktop-workflow-inspector').offsetWidth===360,'Reference dimensions changed');
    assert(!card(knowledge).querySelector('.workflow-knowledge-library'),'An unselected library appeared on the card');
    assert(config().querySelector('.workflow-knowledge-output').open===false,'Output list should start collapsed');
    $('desktop-focus').querySelector('[data-viewport-action=fit]').click();
    await stage('initial');
    hit(config().querySelector('.workflow-knowledge-query'));
    const popup=await wait(()=>document.querySelector('.workflow-knowledge-popup:popover-open'),'Variable picker did not open');
    set(popup.querySelector('input'),'unmatched');
    assert(!popup.querySelector('[data-ref]'),'Variable search did not filter');
    set(popup.querySelector('input'),'message');
    await stage('query');
    hit(popup.querySelector('[data-ref="'+start.id+'.message"]'));
    hit(config().querySelector('[aria-label="添加知识库"]'));
    const chooser=await wait(()=>document.querySelector('.workflow-knowledge-dialog[open]'),'Library picker did not open');
    const library=await wait(()=>chooser.querySelector('[aria-label="'+first+'"]'),'Seeded knowledge library missing');
    hit(library);hit(chooser.querySelector('[aria-label="'+second+'"]'));
    await stage('chooser');
    click(chooser,'添加');
    assert(config().textContent.includes(first) && config().textContent.includes(second),'Selected library rows missing');
    if(multi){
      const scope=config().querySelector('select[aria-label="资料范围"]') ||
        [...config().querySelectorAll('label')].find(item=>item.textContent.startsWith('资料范围')).querySelector('select');
      set(scope,'private');scope.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>config().textContent.includes('当前资料范围无法访问已选知识库'),'Local libraries leaked into private scope');
      set(scope,'local');scope.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>config().textContent.includes(first),'Restoring local scope lost the selection');
    }
    hit(button(config(),'☷ 召回设置'));
    const recall=await wait(()=>document.querySelector('.knowledge-recall:popover-open'),'Recall settings did not open');
    set(recall.querySelector('select'),retrieval);
    set(recall.querySelector('[data-config-key=limit]'),'3');
    recall.querySelector('input[type=checkbox]').click();
    set(recall.querySelector('[data-config-key=score_threshold]'),'0');
    await stage('recall');
    click(recall,'完成');
    hit(config().querySelector('[aria-label="元数据过滤"]'));
    await stage('metadata');
    hit([...document.querySelectorAll('.workflow-knowledge-popup:popover-open button')].find(item=>item.firstChild.textContent==='自动'));
    save();
    const chosen=node(kind).data.config;
    assert(chosen.source===start.id+'.message' && chosen.limit===3 && chosen.score_threshold===0 &&
      chosen.metadata_mode==='automatic' && chosen.retrieval===retrieval && chosen.libraries.length===2,'Configured values were not saved');
    let modelNode, resultNode;
    if(multi){
      const model=await api('models','POST',{name:'引用验收 Mock',provider:'mock',model:'mock'});
      await refreshConsole();
      click(config(),'＋ 选择下一个节点');modelNode=pick('llm');
      set(config().querySelector('[data-config-key=model]'),model.id);
      set(config().querySelector('[data-config-key=context]'),knowledge.id+'.result');
      set(config().querySelector('[data-config-key=messages]'),'阅读资料 {{'+start.id+'.message}}');save();
      card(modelNode).querySelector('.out[data-port=value]').click();
      const existing=new Set(graph().nodes.map(item=>item.id));
      pick('output');resultNode=graph().nodes.find(item=>!existing.has(item.id));
      selectOutput(modelNode.id+'.value');save();
    }else{
      click(config(),'＋ 选择下一个节点');pick('output');
      selectOutput(knowledge.id+'.result');save();
    }
    select(knowledge);
    assert(config().querySelector('.workflow-knowledge-next').textContent.includes(multi?'LLM':'输出'),'Downstream connection not shown');
    config().querySelector('.workflow-knowledge-output summary').click();
    await stage('configured');
    $('desktop-node-test').click();
    const debug=await wait(()=>document.querySelector('dialog.workflow-run-dialog[open] form'),'Debug dialog missing');
    set(debug.elements.request,JSON.stringify({message:'market inventory 000001.SZ',parameters:{}}));debug.requestSubmit();
    await wait(()=>runtime().textContent.includes('runtime-guide.txt') && runtime().textContent.includes('SUCCESS'),'Debug did not retrieve the first seeded document');
    assert(!runtime().textContent.includes('research-notes.txt'),'Automatic metadata filter did not limit the result');
    receipt();
    await stage('debug');
    document.querySelector('[data-workflow-surface=edit]').click();
    $('desktop-workflow-save').click();
    const saveDialog=await wait(()=>document.querySelector('dialog.workflow-chat-dialog[open]'),'Workflow save dialog missing');
    set(saveDialog.querySelector('[name=name]'),name);saveDialog.querySelector('form').requestSubmit();
    (await wait(inDirectory,'Saved workflow missing')).click();
    await wait(()=>card(knowledge)?.getBoundingClientRect().width,'Saved canvas missing');
    const launch=async message=>{
      click($('desktop-focus'),'运行流程');
      const run=await wait(()=>document.querySelector('[data-workflow-run-form][open] form'),'Run dialog missing');
      set(run.elements.message,message);run.requestSubmit();
      await wait(()=>document.querySelector('[data-workflow-surface=run][aria-pressed=true]'),'Run view did not open');
    };
    if(multi){
      await launch('无需查询');
      await wait(()=>card(bypass).dataset.status==='completed'&&[knowledge,modelNode,resultNode]
        .every(item=>card(item).dataset.status==='skipped'), 'ELSE did not finish while skipping retrieval and the model');
      card(bypass).click();
      await wait(()=>runtime().textContent.includes('bypassed')&&runtime().textContent.includes('无需查询'),
        'ELSE did not return the named bypass result');
      await stage('bypass');
      document.querySelector('[data-workflow-surface=edit]').click();
    }
    await launch('market inventory 600000.SH');
    card(knowledge).click();
    await wait(()=>runtime().textContent.includes('research-notes.txt') && runtime().textContent.includes('SUCCESS'),
      'Workflow did not retrieve the second seeded document');
    if(multi)await openCitation('research-notes.txt');
    await stage('runtime');
    if(modelNode){
      card(modelNode).click();
      await wait(()=>runtime().textContent.includes('知识上下文') && runtime().textContent.includes('research-notes.txt') &&
        card(modelNode).dataset.status==='completed','LLM did not record the selected knowledge citation');
      await wait(()=>card(resultNode).dataset.status==='completed'&&card(bypass).dataset.status==='skipped',
        'Matched branch did not finish at the model output');
      [...runtime().querySelectorAll('h4')].find(item=>item.textContent==='知识上下文')?.scrollIntoView({block:'start'});
      await stage('model-context');
    }
    let link={};
    if(multi){
      card(knowledge).click();
      link=await openCitation('research-notes.txt',true);
    }else{
      document.querySelector('[data-workflow-surface=edit]').click();
      $('workflow-canvas-nav').click();
    }
    sessionStorage.setItem(marker,JSON.stringify(link));
    window.workflowKnowledgeQA={stage:'reload'};
  })().catch(error=>{window.workflowKnowledgeQA={stage:'failed',message:error.message,stack:error.stack,
    status:$('desktop-workflow-message')?.textContent,inspector:config()?.innerText.slice(0,850),runtime:runtime()?.innerText.slice(0,650)};});
  return 'Knowledge retrieval acceptance started';
})()
