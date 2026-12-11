/* gstack /browse against the disposable model-service HTTP fixture. */
(() => {
  if (location.origin !== 'http://127.0.0.1:19871') throw Error('Use the disposable model directory fixture');
  const checks = [];
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  async function wait(read, message) {
    for (let i = 0; i < 145; i++) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 90));
    }
    throw Error(message);
  }
  function set(id, value) {
    const field = $(id);
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles:true}));
    field.dispatchEvent(new Event('change', {bubbles:true}));
  }
  const button = (root, label) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === label);
  const card = id => [...$('model-list').children].find(node => node.dataset.modelId === id);
  const model = name => profiles.find(item => item.name === name);
  const stage = async name => {
    window.modelServicesQA = {stage:name};
    await wait(() => window.modelServicesContinue === name,'Screenshot acknowledgement ' + name);
  };
  async function testConnection(profile) {
    button(card(profile.id), '测试连接').click();
    await wait(() => ModelDirectory.entry(profile.id)?.test?.status === 'ok', 'Test did not pass for ' + profile.name);
  }
  async function selectModel(profile) {
    ComposerControls.openModels();
    const popup = $('analysis-composer');
    const search = popup.querySelector('[aria-label="搜索分析模型"]');
    search.value = profile.name;
    search.dispatchEvent(new Event('input', {bubbles:true}));
    const option = await wait(() => button(popup,profile.name), 'Model option missing');
    assert(!option.disabled, 'Expected selectable model ' + profile.name);
    option.click();
    assert(AnalysisMode.model() === profile.id, 'Model selection did not reach the active draft');
  }
  async function completed(tid, scope) {
    return wait(async () => {
      const task = await api('tasks/' + tid,'GET',undefined,undefined,scope);
      if (task.status.state === 'failed') throw Error(JSON.stringify(task.metadata.error));
      return task.status.state === 'completed' && task;
    }, 'Task did not complete');
  }

  (async () => {
    await wait(() => window.ModelDirectory && memoryKey && document.body.dataset.view === 'settings','Settings did not initialize');
    $('model-new').click();
    set('model-provider','ollama');
    set('model-url','http://127.0.0.1:19872');
    const discovery = $('model-form').querySelector('.model-discover');
    discovery.open = true;
    button(discovery,'检测服务并发现模型').click();
    const discovered = await wait(() => discovery.querySelectorAll('input[type=checkbox]').length === 2 &&
      discovery.querySelectorAll('input[type=checkbox]'), 'Ollama discovery did not list both actual tags');
    for (const item of discovered) item.click();
    button(discovery,'添加选中模型').click();
    const local = await wait(() => model('fixture-ollama:latest'),'Discovered Ollama model was not saved');
    assert(model('fixture-ollama-alt:latest'),'Multiple import did not preserve the second model');
    await testConnection(local);

    $('model-new').click();
    set('model-name','外部分析 API');
    set('model-provider','openai_compatible');
    set('model-url','http://127.0.0.1:19872/v1');
    set('model-model','fixture-api');
    set('model-key','synthetic-fixture-api-key');
    set('model-price-in','0');
    set('model-price-out','0');
    $('model-form').requestSubmit();
    const external = await wait(() => model('外部分析 API'),'External API profile was not saved');
    await testConnection(external);

    set('model-source','trained');
    const trainedCard = await wait(() => document.querySelector('.model-trained-list .model-card'),'Published Ridge model missing from directory');
    button(trainedCard,'启用预测').click();
    await wait(() => document.querySelector('.model-trained-list [data-enabled="true"]'),'Prediction version was not enabled');
    $('model-filter-clear').click();
    await stage('model-services-desktop');
    await stage('model-services-mobile');
    checks.push('Ollama discovery and multi-import, external save and credential test, Ridge enablement');

    ConsoleNavigation.navigate('analysis');
    document.querySelector('#rail-modes [data-desktop-mode="hall"]').click();
    await wait(() => document.body.dataset.view === 'analysis' && AnalysisMode.active() === 'standard','Ordinary analysis view did not open');
    AnalysisInput.open('input');
    $('prediction-import').closest('details').open = true;
    $('trained-prediction-source').open = true;
    const version = await wait(() => [...$('trained-model-version').options].find(option => option.value && !option.disabled)?.value,'No enabled prediction version');
    const snapshot = await wait(() => [...$('trained-snapshot').options].find(option => option.value)?.value,'No owned snapshot');
    set('trained-model-version',version);
    set('trained-snapshot',snapshot);
    set('trained-subject','SYN001');
    button($('trained-prediction-source'),'生成并填入预测').click();
    const prediction = await wait(() => {
      const value = JSON.parse($('task-data').value || '{}').prediction;
      const state = $('trained-prediction-source').querySelector('[role="status"]').textContent;
      if (/^[A-Z_]+ ·/.test(state)) throw Error(state);
      return value?.model_version === version && value;
    },'Actual Ridge inference did not populate the analysis form');
    const runStandard = async (profile, message) => {
      await selectModel(profile);
      $('conversation-message').value = message;
      $('conversation-message').dispatchEvent(new Event('input',{bubbles:true}));
      const before = currentTask;
      await wait(() => !$('analysis-send').disabled,'Analysis did not enable submit');
      $('analysis-send').click();
      const tid = await wait(() => currentTask && currentTask !== before && currentTask,'Ordinary task was not accepted');
      const task = await completed(tid);
      const analysis = task.artifacts[0].parts[0].data.analysis;
      assert(analysis.analysis_model.id === profile.id && analysis.prediction_run.model_version === version,'Ordinary report lost model provenance');
      return {tid, analysis};
    };
    const first = await runStandard(external, '请解读这次合成排序评分。');
    const tid = first.tid;
    await api('memory/experts/earnings','PUT');
    await ExpertSettings.refresh();
    await wait(() => !$('task-form').inert && ComposerControls.selectExpert('earnings'),
      'Installed expert could not be selected after the previous task');
    const second = await runStandard(local, '请从财报质量视角解读这次排序评分。');
    assert(second.analysis.expert.id === 'earnings' && second.analysis.expert_review,
      'Expert did not consume the trained prediction: ' + JSON.stringify({expert:second.analysis.expert,limits:second.analysis.limitations}));
    await wait(() => Workbench.result()?.id === second.tid && document.querySelector('.model-report-sources') && !String($('report').textContent).includes('尚未生成'), 'Report view did not update');
    AnalysisInput.open('report');
    await stage('model-services-analysis');
    checks.push('Both selected analysis providers consumed the Ridge score, including a model-backed expert report');

    const scope = {...AnalysisMode.capture(),mode:'professional'};
    const node = (id,type,config,x) => ({id,position:{x,y:180},data:{type,label:id,enabled:true,failurePolicy:'stop',config}});
    const graph = {version:2,nodes:[
      node('entry','input',{fields:[]},30),
      node('registry','trained_prediction',{version,snapshot,subject:'SYN001',cutoff:$('trained-cutoff').value,horizon:prediction.horizon.value},320),
      node('llm','llm',{model:local.id,template:'Read this synthetic input {{registry.prediction}}',format:'text'},610),
      node('result','output',{source:'llm.value',format:'text'},900)
    ],edges:[{source:'entry',target:'registry'},{source:'registry',target:'llm'},{source:'llm',target:'result'}]};
    const workflow = {mode:'custom',graph,key:'unified-model-directory'};
    const preflight = await api('workflows/validate','POST',{workflow},undefined,scope);
    assert(preflight.runnable, JSON.stringify(preflight));
    const run = await api('tasks','POST',{message:'Synthetic model workflow',parameters:{},workflow},undefined,scope);
    const professional = await completed(run.id,scope);
    const events = (await api('tasks/' + run.id + '/events?after=0','GET',undefined,undefined,scope)).events;
    assert(events.some(item => item.kind === 'trained_prediction' && item.model_version === version),'Workflow missed native inference event');
    assert(events.some(item => item.kind === 'model' && item.model_id === local.id),'Workflow missed Ollama execution event');
    const debug = await api('tasks','POST',{message:'Debug model',parameters:{},workflow:{...workflow,key:'debug-model-directory',debug:'llm'}},undefined,scope);
    await completed(debug.id,scope);
    const saved = await api('workflows/definitions','POST',{name:'统一模型来源验收',graph},undefined,scope);
    assert(!saved.draft,'Runnable model workflow saved as draft');
    DesktopWorkbench.setMode('focus');DesktopWorkbench.useDefinition(saved);WorkflowChat.showCanvas();
    const trainedNode = await wait(() => document.querySelector('[data-workflow-node="registry"]'),'Saved trained node not visible');
    trainedNode.click();
    document.querySelector('[data-node-view="config"]')?.click();
    assert($('desktop-node-config').querySelector('[data-config-key="version"]')?.value === version,'Node editor lost version binding');
    await stage('model-services-professional');
    checks.push('Professional model and trained nodes passed preflight, full run, single-node debug and saved version');
    window.modelServicesQA = {stage:'passed',checks,tasks:[tid,second.tid,professional.id,debug.id]};
  })().catch(error => { window.modelServicesQA = {stage:'failed',checks,error:error.stack}; });
})();
