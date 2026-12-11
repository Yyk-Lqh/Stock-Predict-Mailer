/* The node library, port labels and variable-node configuration. */
window.WorkflowNodeUI = (() => {
  const multiKnowledge = 'knowledge-retrieval-v2';
  const knowledgeKinds = ['knowledge',multiKnowledge];
  const groups = [
    ['基础节点', '#446bc3', [['input','用户输入','↳'], ['llm','LLM','✦'], ['trained_prediction','训练模型预测','◷'], ['knowledge','知识检索','▤'],
      [multiKnowledge,'多库知识检索','▦'], ['analysis','Agent','◎'],
      ['answer','直接回复','↩'], ['output','输出','→'], ['validation','资料校验','✓'], ['merge','结果汇总','⋈'], ['forecast','预测归档','◷'],
      ['chart','图表','▥'], ['report','报告','▧'], ['delivery','邮件交付','✉']]],
    ['问题理解', '#21bf67', [['classifier','问题分类器','⋮']]],
    ['逻辑节点', '#327e92', [['branch','条件分支','⤴'], ['human','人工介入','◇'], ['iteration','迭代','↻'], ['loop','循环','∞']]],
    ['转换节点', '#7262ba', [['code','代码执行','⌘'], ['template','模板转换','¶'], ['aggregate','变量聚合器','⋈'],
      ['document','文档提取器','▤'], ['assign','变量赋值','='], ['extract','参数提取器','⊞']]],
    ['工具节点', '#966738', [['http','HTTP 请求','↗'], ['list','列表操作','≡'], ['retrieval','MCP 上下文','⌁'],
      ['database','数据库','▦'], ['tool','内置工具','⚙']]],
  ];
  const appearance = new Map(groups.flatMap(([,color,items]) => items.map(([kind,label,glyph]) => [kind,{color,label,glyph}])));
  for(const kind of knowledgeKinds)appearance.get(kind).color='#16bd68';
  appearance.get('human').color='#12b7c7';
  appearance.get('output').color='#ed9007';
  for(const kind of ['template','code'])appearance.get(kind).color='#318de9';
  appearance.get('document').color='#13866f';
  appearance.get('list').color='#137f8c';
  for(const kind of ['aggregate','assign'])appearance.get(kind).color='#386fb0';
  const variableEditors=['document','aggregate','assign'];
  const repeatKinds=['iteration','loop'];
  const requestKinds=['extract','http'];
  for(const kind of repeatKinds)appearance.get(kind).color='#147c97';
  const codeExample='def main(arg1: str, arg2: str) -> dict:\n    return {\n        "result": arg1 + arg2,\n    }';
  for (const [kind,label,glyph] of [['model','模型','◎'],['trained','模型版本','◷'],['review','风险复核','✓'],['custom','自定义','◇']]) {
    appearance.set(kind,{color:'#687990',label,glyph});
  }
  const variableTypes = ['classifier','branch','template','aggregate','assign','extract','document','list','llm','answer','output',
    'human','iteration','loop','code','http','trained_prediction',multiKnowledge];
  const sourceTypes = {classifier:'text',branch:'any',assign:'any',extract:'text',knowledge:'text',[multiKnowledge]:'text',document:'text',list:'list',
    output:'any',iteration:'list',loop:'any',code:'any',http:'object',tool:'object',analysis:'object'};
  const types = {text:'文本', number:'数值', boolean:'布尔', object:'对象', list:'列表', file:'单文件', file_list:'文件列表', any:'任意 JSON'};
  const typeMatches = (actual,expected,kind) => Boolean(actual) &&
    (!expected || actual==='any' || expected==='any' || actual===expected || kind==='document' && actual==='text' && expected==='file' ||
      kind==='list' && actual==='list' && expected==='file_list');
  const valueTypes = Object.fromEntries(Object.entries(types).slice(0,5));
  const files = type => type==='file' || type==='file_list';
  const isVariable = graph => graph.nodes.some(node => node.data.type === 'input' && Object.hasOwn(node.data.config || {},'fields'));
  const startConfig = graph => graph?.nodes?.find(node=>node.data.type==='input')?.data.config;
  const flowName = variables => variables?'通用变量流程':'预测分析流程';
  const entryKind = config => ['schedule','webhook','integration'].find(key=>config?.[key]) || 'manual';
  const entryNames = {manual:'用户输入',schedule:'定时触发',webhook:'Webhook 触发',integration:'GitHub 集成事件'};
  const githubEvents = {push:'分支推送',release:'Release 发布'};
  const scheduleDefaults = () => ({time:'09:00',timezone:'Asia/Shanghai',message:'',knowledge_scope:'local'});
  const triggerLabel = trigger => ({...entryNames,schedule_test:'定时测试',webhook_test:'Webhook 测试',integration_test:'GitHub 集成测试'}[trigger?.kind] || '');
  const branched = kind => kind === 'classifier' || kind === 'branch';
  const branchNoValue=['exists','not_exists','empty','not_empty'];
  const presenceBranch = node => node.data.type==='branch' && configRows(node.data.config?.cases)
    .flatMap(item=>item.conditions || [item]).filter(item=>!item.source).every(item=>branchNoValue.includes(item.operation));
  function edgeField(node, edge) {
    const port=edge.output || 'value';
    if(node.data.type==='human' && Array.isArray(node.data.config?.actions) && (port==='timeout' || node.data.config.actions.some(item=>item.id===port)))
      return edge.field || '__action_value';
    return edge.field || (branched(node.data.type)?'label':node.data.type==='input' && port==='value'?'message':port);
  }
  const needsLibrary = graph => graph.nodes.some(node => [...knowledgeKinds,'document'].includes(node.data.type) || node.data.config?.vision ||
    (node.data.type==='input' && configRows(node.data.config?.fields).some(field=>files(field.type))));
  const element = (tag, name) => Object.assign(document.createElement(tag), {className:name || ''});
  function icon(kind, agent=false) {
    const node=element('span','workflow-node-glyph'), style=appearance.get(kind);
    if(kind==='llm')node.classList.add('workflow-llm-glyph');
    else if(kind==='classifier')node.classList.add('workflow-classifier-glyph');
    else if(kind==='branch')node.classList.add('workflow-branch-glyph');
    else if(kind==='list')node.classList.add('workflow-list-glyph');
    else if(['human','output','template','code'].includes(kind))node.classList.add('workflow-'+kind+'-glyph');
    else if(knowledgeKinds.includes(kind))node.classList.add('workflow-knowledge-glyph');
    else if(agent)node.classList.add('workflow-agent-glyph');
    else node.textContent=style?.glyph || '◇';
    node.style.setProperty('--node-accent',style?.color || '#687990');
    node.setAttribute('aria-hidden','true');
    return node;
  }
  const agentStrategies={function_calling:'FunctionCalling',react:'ReAct',fixed:'顺序调用'}, agentToolNames=new Map();
  function agentPorts(cfg) {
    if(!['strategy','instruction','instruction_mode','max_iterations','allowed_tools','disabled_tools','context','vision',
      'parameters','shared_model','on_error'].some(key=>Object.hasOwn(cfg,key)))return {};
    const occupied=new Set(configRows(cfg.fields).map(field=>field.name));
    return Object.fromEntries(Object.entries({text:'text',usage:'object',json:'list',
      ...(cfg.on_error?.mode==='branch'?{error:'object'}:{})}).map(([name,type])=>{
      let id=occupied.has(name)?'_agent_'+name:name;
      while(occupied.has(id))id='_'+id;
      return [name,{id,type}];
    }));
  }
  function modelChip(host,name,model,mode='CHAT') {
    const key=String(model || name);
    const logo=text(host,'span',/deepseek/i.test(key)?'':key.slice(0,1).toUpperCase(),'workflow-llm-provider');
    logo.classList.toggle('deepseek',/deepseek/i.test(key));
    logo.setAttribute('aria-hidden','true');
    text(host,'span',name,'workflow-llm-model-name');
    text(host,'span',mode,'workflow-llm-card-mode');
    const capability=text(host,'span','','workflow-llm-model-capability');
    capability.title=mode==='CHAT'?'聊天模型':'A2A Agent 服务';capability.setAttribute('aria-hidden','true');
  }
  const label = kind => appearance.get(kind)?.label;
  function ports(node, variables) {
    const kind=node.data.type, cfg=node.data.config || {};
    if (variables && kind === 'output' && !cfg.continue_flow || kind === 'delivery') return [];
    if (variables && kind==='human' && Array.isArray(cfg.actions)) {
      return [...cfg.actions.map(item=>({id:item.id,label:item.id.toUpperCase(),route:true})),
        {id:'timeout',label:'TIMEOUT',route:true},{id:'value',label:'输出',type:'object'},
        ...Object.entries(outputs(node,true)).filter(([id])=>id!=='value').map(([id,type])=>({id,label:id,type}))];
    }
    if (branched(kind)) return [...configRows(cfg.cases).map(item => ({id:item.id,label:item.label || '未命名出口'})),
      ...(cfg.fallback ? [{id:'default',label:'默认出口'}] : [])];
    return [{id:'value',label:'输出',type:variables?outputs(node,true).value || 'any':null},
      ...(variables?Object.entries(outputs(node,true)).filter(([id])=>id!=='value')
        .map(([id,type])=>({id,label:id,type})):[])];
  }
  function inputPorts(node,variables) {
    if(node.data.type==='input')return [];
    const kind=node.data.type, cfg=node.data.config || {};
    if(variables && kind==='output' && Array.isArray(cfg.fields))return [{id:'value',label:'依赖',type:'any'},...cfg.fields.filter(field=>field?.name && !field.source && field.template===undefined)
      .map(field=>({id:field.name,label:field.label || field.name,type:field.type,required:field.required}))];
    if(variables && kind==='output' && Object.hasOwn(cfg,'template'))return [{id:'value',label:'依赖',type:'any'}];
    if(variables && kind==='assign' && cfg.operation==='reset')return [{id:'value',label:'依赖',type:'any'}];
    const first=cfg.assignments?.[0];
    const type=kind==='loop' && Array.isArray(cfg.variables)?null:kind==='assign' ? first?.source || first && first.operation!=='overwrite'?'any':first?.value_type || cfg.value_type || 'any' :
      kind==='document' ? cfg.source_mode==='variable'?'any':cfg.mode==='list'?'file_list':'file' :
      kind==='list' && cfg.pipeline?.item_type==='file' ? 'file_list' :
      kind==='branch' && configRows(cfg.cases).some(item=>item.operation==='contains') ? 'text' :
      kind==='code' && Object.hasOwn(cfg,'program') ? null : sourceTypes[kind];
    return [{id:'value',label:variables?'依赖':'输入',type:'any'},
      ...(variables && type?[{id:'source',label:['http','tool','analysis'].includes(kind)?'参数对象':'数据输入',
        type,required:!['http','tool','analysis'].includes(kind) && !presenceBranch(node)}]:[]),
      ...(variables && kind==='aggregate' && cfg.mode!=='object'?[{id:'sources',label:'聚合输入',type:'list',itemType:cfg.value_type,required:true}]:[])];
  }
  const configRows = value => Array.isArray(value) ? value.filter(item=>item!=null) : [];
  function llmPorts(cfg) {
    const old=new Set(configRows(cfg.fields).map(field=>field.name));
    const types={text:'text',reasoning_content:'text',usage:'object',
      ...(cfg.schema || cfg.schemaRaw?{structured:'object'}:{}),
      ...(cfg.on_error?.mode==='branch'?{error:'object'}:{})};
    return Object.fromEntries(Object.entries(types).map(([name,type])=>{
      let id=name;
      while(old.has(id))id=id===name?'_llm_'+id:'_'+id;
      return [name,{id,type}];
    }));
  }
  function outputs(node, variables) {
    const kind=node.data.type, cfg=node.data.config || {};
    if (!variables) return {};
    if (kind === 'input' || kind === 'extract') return {...(kind==='input'?{message:'text'}:{}),
      ...(kind==='input'&&cfg.integration?{event:'object'}:{}),
      ...(kind==='extract'&&cfg.diagnostics?{__is_success:'number',__reason:'text',__usage:'object'}:{}),
      ...Object.fromEntries([...configRows(cfg.fields),...configRows(cfg.session_variables)]
        .filter(field=>field.name).map(field=>[field.name,field.type]))};
    if (branched(kind)) return {selected:'text',label:'text',
      ...(kind==='classifier'?{class_name:'text',class_label:'text',class_id:'text',usage:'object'}:{})};
    if (kind === 'assign') return Object.fromEntries(configRows(cfg.assignments || [cfg]).filter(row=>row.name).map(row=>[row.name,row.value_type]));
    if (knowledgeKinds.includes(kind)) return {result:'list',hits:'list'};
    if (kind === 'document') return cfg.mode==='list'?{value:'list',text:'list',source:'list',files:'file_list'}:{value:'text',text:'text',source:'object',file:'file'};
    if (kind === 'aggregate') {
      if(cfg.mode==='groups')return {...Object.fromEntries(configRows(cfg.groups).filter(group=>group.name).map(group=>[group.name,group.type])),value:'object'};
      const result=cfg.mode==='exclusive'?cfg.value_type || 'any':cfg.mode==='object'?'object':'list';
      return {value:result,output:result};
    }
    if (kind === 'list') {
      if(cfg.operation==='item')return {value:'any'};
      const item=cfg.pipeline?.item_type || 'any', collection=item==='file'?'file_list':'list';
      return {value:collection,result:collection,first_record:item,last_record:item};
    }
    if (kind === 'llm' || kind === 'analysis') return {value:cfg.format==='json'?'object':'text',
      ...Object.fromEntries(Object.values(kind==='llm'?llmPorts(cfg):agentPorts(cfg)).map(({id,type})=>[id,type])),
      ...Object.fromEntries(configRows(cfg.fields).filter(field=>field.name && field.name!=='value').map(field=>[field.name,field.type]))};
    if (kind === 'trained_prediction') return {value:'object',prediction:'object',source:'object',score:'number'};
    if (kind === 'tool') return {value:'object'};
    if (kind === 'human') return {value:'object',...(cfg.actions?{__action_id:'text',__action_value:'text',__rendered_content:'text'}:{}),...Object.fromEntries(configRows(cfg.fields)
      .filter(field=>field.name && field.name!=='value').map(field=>[field.name,field.type]))};
    if (kind === 'iteration') return {value:'list',processed:'number',skipped:'number'};
    if (kind === 'loop') return {value:Array.isArray(cfg.variables)?'object':'any',rounds:'number',
      ...Object.fromEntries(configRows(cfg.variables).filter(row=>row.name).map(row=>[row.name,row.type]))};
    if (kind === 'template') return {value:'text',output:'text'};
    if (kind === 'code') return Object.hasOwn(cfg,'program')?
      {value:'object',...Object.fromEntries(configRows(cfg.fields).map(field=>[field.name,field.type])),
        ...(cfg.on_error?.mode==='branch'?{error:'object'}:{})}:{value:cfg.value_type || 'any'};
    if (kind === 'http') return {value:'any',body:'any',status_code:'number',headers:'object',status:'number',
      ...(cfg.on_error?.mode==='branch'?{error:'object'}:{})};
    if (kind === 'output' && cfg.fields) return {value:'object'};
    return {value:kind==='output'?(Array.isArray(cfg.fields)?'object':cfg.format==='json'?'any':'text'):'text'};
  }
  function upstream(graph, id) {
    const seen=new Set([id]), queue=[id];
    const routes=new Map();
    while(queue.length) {
      const target=queue.pop();
      for(const edge of graph.edges.filter(edge=>edge.target===target)) {
        if(!routes.has(edge.source))routes.set(edge.source,new Set());
        routes.get(edge.source).add(edge.output || 'value');
        if(!seen.has(edge.source)){seen.add(edge.source);queue.push(edge.source);}
      }
    }
    const result=[];
    for (const node of graph.nodes.filter(node=>node.id!==id&&seen.has(node.id))) {
      const cfg=node.data.config || {}, kind=node.data.type;
      const error=['code','http'].includes(kind) && cfg.on_error?.mode==='branch'?'error':
        (kind==='llm'?llmPorts(cfg):kind==='analysis'?agentPorts(cfg):{}).error?.id;
      for (const [field,type] of Object.entries(outputs(node,true))) {
        if(error && ![...routes.get(node.id)].some(port=>(port===error)===(field===error)))continue;
        result.push({ref:node.id+'.'+field,type,kind:node.data.type,label:node.data.label+' · '+field+' · '+(types[type] || type)});
      }
    }
    return result;
  }
  function defaults(kind) {
    if (kind==='input') return {fields:[]};
    if (kind==='extract') return {fields:[],strategy:'model',inference:'prompt',diagnostics:true};
    if (kind==='classifier') return {source:'',strategy:'model',prompt_variables:true,cases:[newClass(1),newClass(2)],fallback:false};
    if (kind==='branch') return {source:'',cases:[branchCase(1)],fallback:true};
    if (repeatKinds.includes(kind))return {...repeatStarter(kind),...(kind==='iteration'?{source:'',limit:20,on_error:'stop',flatten:true,parallel:1}:
      {limit:10,variables:[],conditions:[],logic:'and'})};
    return {template:{template:'{{ arg1 }}',mode:'jinja2',bindings:[{name:'arg1',source:''}]},answer:{template:''},
      llm:{messages:[{role:'user',mode:'plain',content:''}],format:'text'},analysis:{template:'',format:'text',tools:[],source:'',strategy:'fixed'},
      tool:{binding:'',source:''},aggregate:{mode:'exclusive',value_type:'text',sources:[],empty:'omit'},
      assign:{assignments:[]},knowledge:{source:'',limit:4,libraries:[]},
      [multiKnowledge]:{source:'',limit:4,libraries:[]},
      list:{source:'',pipeline:{item_type:'any'}},output:{format:'json',fields:[]},
      human:{prompt:'',fields:[],wait_seconds:259200,channel:'',actions:[]}, code:{program:codeExample,
        bindings:[{name:'arg1',source:''},{name:'arg2',source:''}],fields:[{name:'result',type:'text',required:true}]},
      http:{source:'',target:'',timeout:10}}[kind] || {};
  }
  function newClass(index) {
    return {id:'case_'+crypto.randomUUID().slice(0,8),label:'CLASS '+index,description:''};
  }
  function branchCase(index) {
    return {id:'case_'+crypto.randomUUID().slice(0,8),label:'CASE '+index,logic:'and',conditions:[]};
  }
  function summary(node, graph, model) {
    const kind=node.data.type, cfg=node.data.config, variables=isVariable(graph);
    if (!variables && !variableTypes.includes(kind)) {
      if(kind==='input') return ['预测数据 · 客观事实'];
      if(kind==='analysis'||kind==='merge') return [model(cfg.model),...(kind==='analysis'?
        [cfg.tools?.length ? '工具 · '+cfg.tools.map(item=>item.split(':').at(-1)).join('、') : '输出分析与依据']:[])];
      if(kind==='knowledge') return ['运行所选资料库'];
      if(kind==='report') return ['输出分析报告'];
      return [];
    }
    if(kind==='input') return [...(cfg.schedule?[`每日 ${cfg.schedule.time} · ${cfg.schedule.timezone}`]:[]),
      ...(cfg.integration?[cfg.integration.repository || '待配置 · 仓库',githubEvents[cfg.integration.event || 'push']] : []),
      'message · 文本',...configRows(cfg.fields).map(field=>field.name+' · '+(types[field.type]||'待配置')).slice(0,3)];
    if(branched(kind)) return [...(kind==='classifier'?[cfg.strategy==='model'?model(cfg.model):'关键词匹配']:[]),
      ...(!cfg.source?['待配置 · 上游变量']:[]),...(!cfg.cases?.length?['待配置 · 添加出口']:[])];
    if(kind==='llm'||kind==='analysis') return [model(cfg.model),
      cfg.template ? (cfg.format==='json'?'输出 JSON 对象':'输出文本') : '待配置 · 提示词'];
    if(kind==='tool') return [cfg.binding || '待配置 · 授权工具'];
    if(kind==='extract') return [cfg.strategy==='model'?model(cfg.model):'JSON 解析',`${cfg.fields?.length || 0} 个输出字段`];
    if(kind==='knowledge') return ['运行所选资料库',cfg.source?'最多 '+cfg.limit+' 段':'待配置 · 查询变量'];
    if(kind===multiKnowledge) return [`${cfg.libraries?.length || 0} 个知识库 · 最多 ${cfg.limit ?? 4} 段`];
    if(kind==='template') return [cfg.template || '待配置 · 模板'];
    if(kind==='answer') return ['向流程对话交付文本',cfg.template || '待配置 · 回复内容'];
    if(kind==='aggregate') return [cfg.mode==='exclusive'?'互斥分支 · '+types[cfg.value_type]:cfg.mode==='object'?'对象聚合':'列表聚合',
      cfg.mode==='object'?`${cfg.entries?.length || 0} 个命名来源`:cfg.sources?.length?cfg.sources.length+' 个配置来源':'通过连线选择来源'];
    if(kind==='assign' && cfg.scope==='conversation')return [cfg.name?`会话变量 · ${cfg.name}`:'待配置 · 会话变量',
      cfg.operation==='reset'?'恢复默认值':cfg.source?.split('.').at(-1) || '待配置 · 上游变量'];
    if(kind==='human') return [cfg.prompt || '待配置 · 处理说明',`${cfg.wait_seconds ?? 300} 秒内确认`];
    if(kind==='iteration'||kind==='loop') return [kind==='iteration'?`最多 ${cfg.limit ?? 20} 项`:`最多 ${cfg.limit ?? 10} 轮`,
      cfg.body?`子流程 · ${cfg.body.nodes?.length || 0} 个节点`:cfg.expression].filter(Boolean);
    if(kind==='code') return [cfg.expression || '待配置 · 表达式',types[cfg.value_type]].filter(Boolean);
    if(kind==='http') return [cfg.target || '待配置 · 授权目标'];
    if(kind==='output') return [Object.hasOwn(cfg,'template')?'文本模板':Array.isArray(cfg.fields)?'返回 '+cfg.fields.length+' 个字段':
      cfg.source ? (cfg.format==='json'?'返回 JSON':'返回文本')+' · '+cfg.source.split('.').at(-1) : '选择返回变量或连接数据输入'];
    if(kind==='trained_prediction') return cfg.version
      ? ['版本 ' + cfg.version.slice(0,12), [cfg.subject, cfg.horizon && cfg.horizon + ' 个交易日'].filter(Boolean).join(' · ')]
      : ['待绑定训练版本和快照'];
    return [cfg.source ? cfg.source.split('.').at(-1) : '待配置 · 上游变量'];
  }
  function control(host, title, tag, value, options) {
    const wrapper=element('label'), field=element(tag);
    if (options) field.append(...Object.entries(options).map(([key,caption])=>new Option(caption,key)));
    if (tag==='textarea') field.rows=3;
    field.value=value ?? '';
    wrapper.append(document.createTextNode(title),field);
    host.append(wrapper);
    return field;
  }
  function markRequired(field) {
    field.required=true;
    const mark=element('span','workflow-required');mark.textContent=' *';mark.setAttribute('aria-hidden','true');
    field.before(mark);
  }
  function refField(host, title, refs, value, expected) {
    const field=control(host,title,'select','');
    field.dataset.reference='';
    const message=text(field.parentElement,'small','','warn');
    const status=()=>{
      const invalid=field.selectedOptions[0]?.dataset.referenceError;
      if(invalid)field.setAttribute('aria-invalid','true');
      else field.removeAttribute('aria-invalid');
      message.hidden=!invalid;
    };
    field.updateReferenceTypes=(kind, current=field.value)=>{
      const placeholder=field.options[0]?.textContent || '选择上游变量';
      field.replaceChildren(new Option(placeholder,''));
      for(const item of refs) {
        if(!kind || [kind].flat().some(expected=>typeMatches(item.type,expected)))field.add(new Option(item.label,item.ref));
      }
      const wrongType=refs.find(item=>item.ref===current);
      if(current && !Array.from(field.options).some(option=>option.value===current)) {
        const invalid=new Option((wrongType?'类型不匹配':'失效引用')+' · '+current,current);
        invalid.dataset.referenceError='invalid';
        field.add(invalid);
        message.textContent=wrongType?`需要${[kind].flat().map(type=>types[type]).join('或')}，当前为${types[wrongType.type]}`:
          '请选择仍然可访问的上游字段。';
      }
      field.value=current || '';
      status();
    };
    field.addEventListener('input',status);
    field.updateReferenceTypes(expected,value || '');
    return field;
  }
  function checkbox(host, title, checked) {
    const wrapper=element('label','desktop-flow-check'), field=element('input');
    field.type='checkbox';field.checked=Boolean(checked);
    wrapper.append(field,document.createTextNode(title));host.append(wrapper);
    return field;
  }
  function jsonField(field) {
    try {return field.value.trim() ? JSON.parse(field.value) : undefined;}
    catch (_) {throw Object.assign(Error('请检查此字段的 JSON 格式。'),{field});}
  }
  function validateValue(spec,value) {
    const kind=spec.type, label=spec.label || spec.name;
    const typeOK={text:()=>typeof value==='string',number:()=>Number.isFinite(value),boolean:()=>typeof value==='boolean',
      object:()=>value!==null && typeof value==='object' && !Array.isArray(value),list:()=>Array.isArray(value)};
    if (typeOK[kind] && !typeOK[kind]()) throw Error(label+'需要'+types[kind]);
    const limit={short:256,select:80,long:4000}[spec.widget];
    if(limit && kind==='text' && [...value].length>limit)throw Error(label+'最多 '+limit+' 字');
    if(spec.widget==='select' && !spec.options?.includes(value))throw Error(label+'需要选择有效选项');
    if(new TextEncoder().encode(JSON.stringify(value)).length>12000)throw Error(label+'超过 12 KB');
  }
  function validateFields(specs, host, kind) {
    const names=new Set([...(kind==='input'?['message']:[]),...(['analysis','llm','human','output'].includes(kind)?['value']:[]),
      '__proto__','constructor','prototype']);
    for(const [index,spec] of specs.entries()) {
      const row=host.querySelectorAll('details.workflow-config-row')[index];
      const fail=(key,message)=>{throw Object.assign(Error(message),{field:row?.querySelector('[data-config-key="'+key+'"]')});};
      if(!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(spec.name) || names.has(spec.name))fail('fields','变量名无效或重复 · '+spec.name);
      names.add(spec.name);
      if(spec.widget==='select' && (!spec.options.length || spec.options.length>20 ||
        new Set(spec.options).size!==spec.options.length || spec.options.some(option=>[...option].length>80))) {
        fail('options','请填写 1 至 20 个不同选项，每项最多 80 字。');
      }
      if(spec.prefill && spec.default===undefined)fail('default','预填字段需要默认值。');
      if(spec.default!==undefined) {
        try {
          if(spec.prefill && spec.required && spec.default==='')throw Error('必填预填字段需要有效的默认值。');
          validateValue(spec,spec.default);
        } catch(error){fail('default',error.message);}
      }
    }
    const defaults=Object.fromEntries(specs.filter(spec=>Object.hasOwn(spec,'default')).map(spec=>[spec.name,spec.default]));
    if(new TextEncoder().encode(JSON.stringify(defaults)).length>12000)throw Error('默认参数合计超过 12 KB。');
  }
  function editableRows(host, title, initial, draw, fresh, max, readConfig, caption, open=false) {
    const group=element('fieldset','workflow-config-rows'), list=element('div'), rows=[];
    const trigger=(caption,action)=>{const button=element('button');button.type='button';button.textContent=caption;button.onclick=action;return button;};
    const add=trigger('添加'+title,()=>{
      const row=append(fresh());row.open=true;
      row.dispatchEvent(new Event('input',{bubbles:true}));row.querySelector('input,select')?.focus();
    });
    text(group,'legend',title);group.append(list,add);host.append(group);
    function append(value) {
      const box=element('details','workflow-config-row'), header=text(box,'summary','');
      box.open=open;
      const body=element('div','workflow-config-row-body'), get=draw(body,value), row={box,get};
      box.append(body);
      const describe=()=>{header.textContent=caption(get(true));};
      describe();body.addEventListener('input',describe);
      const buttons=element('div','actions');
      const move=delta=>{
        const index=rows.indexOf(row), other=rows[index+delta];
        if(!other)return;
        rows.splice(index,1);rows.splice(index+delta,0,row);
        list.replaceChildren(...rows.map(item=>item.box));
        box.dispatchEvent(new Event('input',{bubbles:true}));
      };
      buttons.append(trigger('上移',()=>move(-1)),trigger('下移',()=>move(1)),trigger('删除',()=>{
        rows.splice(rows.indexOf(row),1);box.remove();add.disabled=false;
        list.dispatchEvent(new Event('input',{bubbles:true}));
      }));
      body.append(buttons);rows.push(row);list.append(box);add.disabled=rows.length>=max;
      return box;
    }
    configRows(initial).forEach(append);
    readConfig.push(draft=>rows.map(item=>item.get(draft)));
  }
  function modelSettings(host, parameters, output, cfg, catalog, label='分析模型') {
    const {items, state, inherited, source, manage, retry, externalAgent}=catalog;
    const options={'':externalAgent?'继承主 Agent 服务':'跟随工作区模型'};
    const caption=model=>`${model.name} · ${window.ModelDirectory?.sources[model.provider] || model.provider} / ${model.model}`;
    const modelIssue = model => {
      if (model.directoryReason) return model.directoryReason;
      const caps = model.workflow_capabilities || [];
      if ((cfg.strategy === 'function_calling' || cfg.inference === 'tools') && !caps.includes('tool_calls')) return '模型缺少 tool_calls 能力';
      if (cfg.vision && !caps.some(cap => cap === 'image_url' || cap === 'pdf_file')) return '模型缺少附件处理能力';
      if (cfg.stream && !caps.includes('stream')) return '模型缺少流式输出能力';
      return null;
    };
    for(const model of items.filter(item=>item.enabled && !modelIssue(item)))options[model.id]=parameters?model.name:caption(model);
    const binding=cfg.model || cfg.shared_model;
    const saved=items.find(item=>item.id===binding);
    if(binding && !Object.hasOwn(options,binding)) {
      options[binding]=saved?`${modelIssue(saved) || "已停用"} · ${caption(saved)}`:`已绑定 · ${binding}`;
    }
    const modelRow=parameters?text(host,'div','','workflow-llm-model-choice'):host;
    const select=control(modelRow,parameters?'':label,'select',binding,options);
    select.setAttribute('aria-label',label);
    const previews=[];
    function addPreview(field) {
      field.parentElement.classList.add('workflow-llm-model-select');
      previews.push({field, chip:text(field.parentElement,'span','','workflow-llm-picker-chip')});
    }
    if(parameters)addPreview(select);
    select.dataset.configKey='model';
    select.dataset.modelValidation='';
    const status=text(host,'p','','hint');status.role='status';
    const controls=parameters?text(parameters.parentElement,'div','','workflow-llm-model-actions'):host;
    const shared=parameters?checkbox(controls,'共享模型配置',Boolean(cfg.shared_model)):null;
    const outputMode=output?text(output,'p','','hint'):null;
    const manageButton=text(controls,'button','管理模型');manageButton.type='button';manageButton.onclick=manage;
    const retryButton=text(host,'button','重新读取模型');retryButton.type='button';retryButton.onclick=retry;
    retryButton.hidden=state!=='failed';
    const parameterNames={temperature:'温度',max_tokens:'最大标记',max_completion_tokens:'最大标记',
      top_p:'Top P',
      enable_thinking:'思考模式',reasoning_effort:'思考强度',enable_search:'联网搜索',
      frequency_penalty:'频率惩罚',presence_penalty:'存在惩罚',stop:'停止序列'};
    const fields=parameters?Object.entries(parameterNames).map(([name,label])=>{
      const row=element('div','workflow-llm-param');parameters.append(row);
      const saved=cfg.parameters?.[name];
      const toggle=checkbox(row,label,saved!==undefined);
      toggle.setAttribute('aria-label','覆盖 · '+label);
      const choices=['enable_thinking','enable_search'].includes(name)?{true:'开启（true）',false:'关闭（false）'}:
        name==='reasoning_effort'?Object.fromEntries(['none','minimal','low','medium','high','xhigh','max'].map(v=>[v,v])):null;
      const boolean=name.startsWith('enable_');
      const stop=name==='stop', numeric=!choices && !stop;
      row.classList.toggle('numeric',numeric);row.classList.toggle('multiline',stop);
      const field=control(row,'',choices?'select':stop?'textarea':'input',stop && Array.isArray(saved)?saved.join('\n'):saved,choices);
      field.setAttribute('aria-label',label);
      if(numeric){field.type='number';field.step=name.startsWith('max_')?'1':'any';}
      const pair=boolean?booleanParameter(row,field):null;
      let range;
      if(numeric) {
        range=element('input');range.type='range';range.step=name.startsWith('max_')?'1':'0.01';
        range.setAttribute('aria-label',label+'滑块');row.insertBefore(range,field.parentElement);
        range.oninput=()=>{field.value=range.value;};
      }
      if(stop) {
        field.rows=2;
        text(row,'small','每行一项。按回车添加，清空该行删除。最多 4 项。','hint');
      }
      field.dataset.configKey='parameters.'+name;
      field.dataset.modelValidation='';
      field.addEventListener('input',()=>{if(field.value!=='')toggle.checked=true;});
      toggle.addEventListener('input',()=>{
        if(toggle.checked && !field.value && !stop)field.value=choices?Object.keys(choices)[0]:(field.min || '0');
      });
      return {name,row,toggle,field,numeric,range,stop,pair,note:text(row,'small','','hint')};
    }):[];
    let alternate;
    if(parameters) {
      const disclosure=parameters.parentElement;
      const button=text(modelRow,'button','☷');button.type='button';button.dataset.llmParameters='';
      button.setAttribute('aria-label','模型参数');
      button.setAttribute('aria-expanded','false');
      disclosure.id='llm-parameters-'+crypto.randomUUID();
      button.setAttribute('aria-controls',disclosure.id);
      button.setAttribute('popovertarget',disclosure.id);
      const head=element('header','workflow-llm-parameter-head');
      text(head,'h3','模型设置');
      const close=text(head,'button','×');close.type='button';close.setAttribute('aria-label','关闭模型设置');
      close.onclick=()=>disclosure.hidePopover();
      alternate=control(head,'','select',select.value,options);alternate.setAttribute('aria-label','模型设置中的模型');
      addPreview(alternate);
      alternate.addEventListener('input',event=>{
        event.stopPropagation();select.value=alternate.value;select.dispatchEvent(new Event('input',{bubbles:true}));
      });
      disclosure.prepend(head);
      button.onclick=()=>{
        if(disclosure.matches(':popover-open'))return;
        const panel=host.closest('.desktop-flow-inspector').getBoundingClientRect();
        disclosure.style.left=Math.max(8,Math.min(innerWidth-356,panel.left-53))+'px';
        disclosure.style.top=Math.max(8,panel.top-41)+'px';
      };
      disclosure.ontoggle=()=>button.setAttribute('aria-expanded',String(disclosure.matches(':popover-open')));
      const format=output?.querySelector('[data-config-key=format]');
      for(const [name,kind] of [['回复格式','format'],['读取链接','bool'],['内容安全检查','text'],['生成会话标题','bool']]) {
        const row=element('div','workflow-llm-param');
        const available=kind==='format' && Boolean(format), input=checkbox(row,name,kind==='format' && (!format || format.value==='json'));
        input.disabled=!available;
        if(!available)row.title=kind==='format'?'此节点使用固定 JSON 契约':'当前供应商适配器未声明此能力';
        if(available) {
          const value=control(row,'','select',format.value,{text:'文本',json:'JSON'});
          value.setAttribute('aria-label','回复格式');
          value.addEventListener('input',()=>{format.value=value.value;format.dispatchEvent(new Event('input',{bubbles:true}));});
          input.addEventListener('input',()=>{format.value=input.checked?'json':'text';format.dispatchEvent(new Event('input',{bubbles:true}));});
          format.addEventListener('input',()=>{value.value=format.value;input.checked=format.value==='json';});
        } else {
          const value=control(row,'','select','',{'':kind==='format'?'JSON':'未设置'});value.disabled=true;value.setAttribute('aria-label',name);
          if(kind==='bool')booleanParameter(row,value)(false,'false');
        }
        const anchor=kind==='format'?fields.find(item=>item.name==='enable_search')?.row:fields.find(item=>item.stop)?.row;
        parameters.insertBefore(row,anchor || null);
      }
      parameters.prepend(text(element('div'),'h4','参数'));
    }
    const sync=()=>{
      const service=!select.value && externalAgent;
      const id=select.value || (!service && inherited), profile=items.find(item=>item.id===id);
      const configured=profile && !modelIssue(profile);
      if(alternate)alternate.value=select.value;
      for(const {field,chip} of previews) {
        chip.replaceChildren();
        field.classList.toggle('has-preview',Boolean(profile || service));
        if(service)modelChip(chip,service.name,service.name,'A2A');
        else if(profile)modelChip(chip,profile.name,profile.model);
      }
      select.disabled=state==='loading' && !binding;
      if(shared)shared.disabled=!select.value;
      status.textContent=state==='loading'?'正在读取模型配置…':state==='failed'?'模型配置读取失败，请重试。':
        service?(service.enabled?'继承主 Agent 服务 · '+service.name:'主 Agent 服务不可用，请选择模型。'):
        id && !profile?`模型已删除 · ${id}。请重新选择。`:
        profile && !profile.enabled?`模型已停用 · ${caption(profile)}。请重新选择或在设置中启用。`:
        profile?`${select.value?(shared?.checked?'共享模型配置':'节点指定'):source} · ${caption(profile)}${configured?'':' · '+modelIssue(profile)}`:
        items.some(item=>item.enabled)?'尚未配置继承模型。请选择指定模型或设置工作区默认模型。':'工作区暂无启用的模型。';
      status.toggleAttribute('data-problem',state!=='ready' || (service?!service.enabled:!profile?.enabled || !configured));
      if(state==='ready' && id && (!profile?.enabled || !configured))select.setAttribute('aria-invalid','true');
      else select.removeAttribute('aria-invalid');
      if(outputMode) {
        const usesJson=output.querySelector('[data-config-key="format"]')?.value==='json' || output.querySelector('input[type=checkbox]')?.checked;
        outputMode.hidden=!usesJson || !profile?.enabled;
        outputMode.textContent=profile?.workflow_capabilities?.includes('json_schema') && output.querySelector('[data-config-key=schema]')?.value.trim()?
          '供应商原生 Schema，结果仍在本地校验。':profile?.provider!=='mock' && profile?.supported_parameters?.includes('response_format')?
          '模型原生 JSON 对象，声明字段在本地校验。':'提示词约束 JSON，在本地解析并校验声明字段。';
      }
      for(const {name,row,toggle,field,note,numeric,range,stop,pair} of fields) {
        const supported=profile?.supported_parameters?.includes(name);
        const token=name.startsWith('max_');
        const activeToken=profile?.supported_parameters?.includes('max_completion_tokens') && !profile?.supported_parameters?.includes('max_tokens')?
          'max_completion_tokens':'max_tokens';
        row.hidden=token && name!==activeToken && !toggle.checked && !profile?.parameters?.[name];
        toggle.disabled=!supported && !toggle.checked;
        field.disabled=!toggle.checked;
        if(pair)pair(!field.disabled && supported,field.value || String(profile?.parameters?.[name] ?? false));
        row.title=supported?'':'当前模型不支持此参数';
        if(numeric) {
          field.min=token?1:name==='temperature'?(profile?.temperature_min ?? 0):name.endsWith('_penalty')?-2:0;
          field.max=token?32768:name==='temperature'?(profile?.temperature_max ?? 2):name.endsWith('_penalty')?2:1;
          const inherited=profile?.parameters?.[name] ?? {temperature:0.7,top_p:1,max_tokens:4096,max_completion_tokens:4096}[name];
          range.min=field.min;range.max=field.max;range.disabled=!toggle.checked;
          range.value=field.value || (inherited ?? field.min);
          const span=Number(range.max)-Number(range.min);
          range.style.setProperty('--llm-range',span?`${(Number(range.value)-Number(range.min))/span*100}%`:'0%');
          field.placeholder=String(inherited ?? '');
        }
        const lines=stop?field.value.split('\n').filter(Boolean):null;
        const invalid=toggle.checked && (!supported || !field.value ||
          numeric && (Number(field.value)<Number(field.min) || Number(field.value)>Number(field.max) || token && !Number.isInteger(Number(field.value))) ||
          stop && (!lines.length || lines.length>4 || lines.some(value=>value.length>128)));
        if(invalid)field.setAttribute('aria-invalid','true');
        else field.removeAttribute('aria-invalid');
        note.textContent=toggle.checked && !supported?'所选模型未声明此参数。关闭覆盖或重新选择模型。':
          invalid?(numeric?`允许范围 ${field.min} 至 ${field.max}`:'参数值无效'):'';
      }
    };
    host.closest('form').addEventListener('input',sync);
    sync();
    return {model:()=>shared?.checked?undefined:select.value || undefined, ...(parameters?{
      shared_model:()=>shared.checked?select.value || undefined:undefined, parameters:draft=>{
      const values=Object.fromEntries(fields.filter(({toggle})=>toggle.checked).map(({name,field,numeric,stop})=>{
        if(!draft && field.getAttribute('aria-invalid')==='true')throw Object.assign(Error('请修正模型参数覆盖。'),{field});
        const value=field.value;
        return [name,stop?value.split('\n').filter(Boolean):numeric?(draft?value:Number(value)):
          name.startsWith('enable_')?value==='true':value];
      }));
      return Object.keys(values).length?values:undefined;
    }}:{})};
  }

  function booleanParameter(row,field) {
    field.parentElement.hidden=true;
    const group=text(row,'div','','workflow-llm-boolean');
    const choices=[['true','True'],['false','False']].map(([value,label])=>{
      const button=text(group,'button',label);button.type='button';
      button.onclick=()=>{field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));};
      return [value,button];
    });
    return (enabled,selected)=>choices.forEach(([value,button])=>{
      button.disabled=!enabled;button.setAttribute('aria-pressed',String(value===selected));
    });
  }

  function llmOutputList(output, fields) {
    const list=element('div','workflow-llm-output-list');
    const captions={text:'生成内容',reasoning_content:'推理内容',usage:'模型用量信息',structured:'结构化输出'};
    for(const [name,kind] of fields) {
      if(name==='value')continue;
      const item=element('div');
      text(item,'code',name);text(item,'span',kind==='text'?'string':kind);
      if(captions[name])text(item,'small',captions[name]);
      list.append(item);
    }
    output.firstElementChild.after(list);
  }
  function templateField(host, label, value, refs, required=false, compact=false, draftPrompt, formatRef=ref=>'{{'+ref+'}}') {
    if(compact)host=text(host,'div','','workflow-llm-message-field');
    const toolbar=compact?text(host,'div','','workflow-llm-message-tools'):host;
    if(compact)text(toolbar,'strong',label,'workflow-llm-message-role');
    const count=compact?text(toolbar,'small','','workflow-llm-message-count'):null;
    const template=control(host,compact?'':label,'textarea',value);
    if(compact) {
      template.setAttribute('aria-label',label);
      template.placeholder='在这里写你的提示词，输入变量或选择上游字段…';
      const update=()=>{count.textContent=String(template.value.length);};
      template.addEventListener('input',update);update();
    }
    template.rows=compact?3:required?5:3;template.maxLength=4000;
    if(required)markRequired(template);
    const picker=refField(toolbar,compact?'':'插入上游变量',refs,'');
    if(compact) {
      picker.setAttribute('aria-label','插入上游变量');
      picker.options[0].textContent='{x}';
      const action=(host,name,icon,callback)=>{
        const button=text(host,'button',icon);button.type='button';button.title=name;button.setAttribute('aria-label',name);
        button.onclick=callback;
        return button;
      };
      if(draftPrompt)count.after(action(toolbar,'优化提示词','✦',()=>promptPreview(template,draftPrompt)));
      action(toolbar,'复制内容','▢',()=>navigator.clipboard.writeText(template.value).catch(()=>{template.focus();template.select();}));
      action(toolbar,'展开编辑','⤢',()=>{
        const dialog=element('dialog','plugin-dialog workflow-run-dialog');
        const area=templateField(dialog,label,template.value,refs,required,false,undefined,formatRef);area.rows=15;area.maxLength=template.maxLength;
        const actions=element('div','actions');dialog.append(actions);
        action(actions,'应用','应用',()=>{
          template.value=area.value;template.dispatchEvent(new Event('input',{bubbles:true}));dialog.close();
        });
        action(actions,'关闭','关闭',()=>dialog.close());
        dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
      });
    }
    picker.onchange=()=>{
      if(!picker.value)return;
      template.setRangeText(formatRef(picker.value),template.selectionStart,template.selectionEnd,'end');
      picker.value='';template.focus();template.dispatchEvent(new Event('input',{bubbles:true}));
    };
    return template;
  }
  function promptPreview(template, generate) {
    const dialog=element('dialog','plugin-dialog workflow-llm-prompt-preview');
    text(dialog,'h3','优化提示词');
    const columns=element('div','workflow-llm-prompt-columns');dialog.append(columns);
    const source=control(columns,'当前提示词','textarea',template.value);
    source.maxLength=4000;
    const result=control(columns,'生成预览','textarea','');
    result.maxLength=4000;
    const status=text(dialog,'p','','hint');status.role='status';
    const actions=element('div','actions');dialog.append(actions);
    const cancel=text(actions,'button','取消');cancel.type='button';cancel.onclick=()=>dialog.close();
    const run=text(actions,'button','生成');run.type='button';
    const apply=text(actions,'button','应用');apply.type='button';apply.disabled=true;
    run.onclick=async()=>{
      if(!source.value.trim()){source.focus();return;}
      run.disabled=true;status.textContent='正在生成…';
      try {
        result.value=(await generate(source.value)).slice(0,4000);apply.disabled=false;status.textContent='';
      }catch(error){status.textContent=error.message;}
      finally{run.disabled=false;}
    };
    apply.onclick=()=>{
      template.value=result.value;template.dispatchEvent(new Event('input',{bubbles:true}));dialog.close();
    };
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  }
  function llmMessages(host,cfg,refs,readers,draftPrompt) {
    const ordered=text(host,'div','','workflow-llm-messages'), rows=[];
    editableRows(ordered,'消息',cfg.messages,(row,item)=>{
      const content=templateField(row,'消息内容',item.content,refs,true,true,draftPrompt);
      content.dataset.configKey='messages';
      const toolbar=row.querySelector('.workflow-llm-message-tools');
      const role=control(toolbar,'','select',item.role,{system:'SYSTEM',user:'USER',assistant:'ASSISTANT'});
      role.setAttribute('aria-label','消息角色');
      const mode=checkbox(toolbar,'Jinja2',item.mode==='jinja2');
      toolbar.prepend(role.closest('label'));
      toolbar.querySelector('.workflow-llm-message-role').replaceWith(mode.closest('label'));
      const hint=text(row,'small','使用 vars["节点ID.字段名"] 在条件和循环中访问变量。','hint');
      const update=()=>{hint.hidden=!mode.checked;};
      mode.addEventListener('input',update);update();
      return ()=>({role:role.value,mode:mode.checked?'jinja2':'plain',content:content.value});
    },()=>({role:'user',mode:'plain',content:''}),12,rows,item=>item.role.toUpperCase(),true);
    readers.messages=draft=>rows[0](draft);
  }

  function llmFeatures(sections,cfg,refs,models,readers) {
    const switchRow=(section,label,value)=>{
      const row=element('div','workflow-llm-section-title');
      row.append(section.querySelector('h4'));section.prepend(row);
      const input=checkbox(row,label,value);
      input.setAttribute('aria-label',label || row.querySelector('h4').textContent);
      return input;
    };
    const reasoning=switchRow(sections.reasoning,'',cfg.separate_reasoning);
    reasoning.title='分离 <think> 与声明可展示的推理内容';
    readers.separate_reasoning=()=>reasoning.checked || undefined;
    const stream=checkbox(sections.output,'实时显示流式响应',cfg.stream);
    stream.dataset.configKey='stream';
    readers.stream=()=>stream.checked || undefined;
    const vision=switchRow(sections.vision,'',cfg.vision);
    vision.dataset.configKey='vision';
    const source=refField(sections.vision,'上游文件',refs.filter(item=>files(item.type)),cfg.vision?.source,['file','file_list']);
    const detail=control(sections.vision,'图像细节','select',cfg.vision?.detail || 'auto',{auto:'自动',low:'低',high:'高'});
    const visionHint=text(sections.vision,'small','','hint');
    readers.vision=()=>vision.checked?{source:source.value,detail:detail.value}:undefined;
    const more=element('details','workflow-llm-advanced');
    text(more,'summary','流程对话记忆');
    const memory=control(more,'','select',String(cfg.memory_turns || 0),
      {0:'关闭',1:'1 轮',2:'2 轮',3:'3 轮',4:'4 轮',5:'5 轮'});
    memory.setAttribute('aria-label','流程对话记忆');
    sections.prompt.append(more);
    readers.memory_turns=()=>Number(memory.value)||undefined;
    const form=sections.model.closest('form');
    const model=sections.model.querySelector('[data-config-key=model]');
    const sync=()=>{
      const caps=models.items.find(item=>item.id===(model.value || models.inherited))?.workflow_capabilities || [];
      const visual=caps.some(cap=>['image_url','pdf_file'].includes(cap));
      vision.disabled=!visual && !vision.checked;
      stream.disabled=!caps.includes('stream') && !stream.checked;
      vision.setAttribute('aria-invalid',String(!visual && vision.checked));
      stream.setAttribute('aria-invalid',String(!caps.includes('stream') && stream.checked));
      vision.title=visual?'':'需要模型声明 image_url 或 pdf_file';
      stream.title=stream.disabled?'需要模型声明 stream':'';
      visionHint.hidden=!vision.checked;
      visionHint.textContent=visual?'已授权的 PNG、JPEG、WebP 或 PDF，最多 3 个，合计 1.5 MB。其他文档请连接文档提取器。':vision.title;
      for(const input of [source,detail])input.closest('label').hidden=!vision.checked;
    };
    form.addEventListener('input',sync);sync();

    const output=sections.output;
    const editor=element('details','workflow-llm-advanced'), caption=text(editor,'summary','');
    output.append(editor);
    const schema=control(editor,'JSON Schema','textarea',cfg.schemaRaw ?? (cfg.schema?JSON.stringify(cfg.schema,null,2):''));
    schema.rows=5;schema.dataset.configKey='schema';schema.maxLength=8000;
    readers.schema=draft=>draft || !structured.checked?undefined:jsonField(schema);
    readers.schemaRaw=draft=>draft && structured.checked && schema.value?schema.value:undefined;
    const actions=element('div','actions');editor.append(actions);
    const toSchema=text(actions,'button','从字段生成 Schema');toSchema.type='button';toSchema.onclick=()=>{
      const fields=readers.fields?.(true) || [];
      const types={text:'string',list:'array',object:'object',boolean:'boolean',number:'number'};
      schema.value=JSON.stringify({type:'object',properties:Object.fromEntries(fields.map(field=>[field.name,
        {type:types[field.type],...(field.description?{description:field.description}:{})}])),
      required:fields.filter(field=>field.required).map(field=>field.name)},null,2);
      schema.dispatchEvent(new Event('input',{bubbles:true}));schema.focus();
    };
    const description=control(editor,'描述期望的 JSON 结构','input','');description.maxLength=1000;
    description.dataset.schemaPrompt='';
    const generate=text(actions,'button','由模型生成草稿');generate.type='button';
    const state=text(editor,'small','','hint');state.role='status';
    generate.onclick=async()=>{
      if(!description.value.trim()){description.focus();return;}
      generate.disabled=true;state.textContent='正在运行 Schema 草稿任务…';
      try {
        const result=await models.schemaDraft(model.value,description.value.trim());
        schema.value=JSON.stringify(result,null,2);
        state.textContent='草稿已生成，请核对字段后保存。';
        schema.dispatchEvent(new Event('input',{bubbles:true}));schema.focus();
      } catch(error) {state.textContent=error.message;}
      finally {generate.disabled=false;}
    };
    const format=output.querySelector('[data-config-key=format]');
    const named=output.querySelector('input[type=checkbox]');
    const structured=switchRow(output,'结构化输出',format.value==='json' || named.checked);
    const advanced=element('details','workflow-llm-advanced');
    text(advanced,'summary','更多输出选项');advanced.append(named.closest('label'),stream.closest('label'));output.append(advanced);
    format.closest('label').hidden=true;
    structured.addEventListener('input',()=>{
      format.value=structured.checked?'json':'text';
      if(!structured.checked && named.checked) {
        named.checked=false;named.dispatchEvent(new Event('input',{bubbles:true}));
      }
      format.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const showSchema=()=>{
      const visible=format.value==='json' || named.checked;
      structured.checked=visible;
      editor.hidden=!visible;
      caption.textContent=schema.value?'配置结构化输出':'配置结构化输出 · 尚未配置';
    };
    form.addEventListener('input',showSchema);showSchema();

    const retry=switchRow(sections.retry,'',Boolean(cfg.retry?.count));
    retry.dataset.configKey='retry';
    const rules=element('div');sections.retry.append(rules);
    const numbers=[['count','重试次数',1,1,3],['interval_ms','间隔（毫秒）',200,0,10000],['backoff','退避倍数',2,1,3]]
      .map(([key,label,value,min,max])=>{
        const field=control(rules,label,'input',cfg.retry?.[key]??value);
        field.type='number';field.min=min;field.max=max;field.step=key==='backoff'?'any':'1';return [key,field];
      });
    const retryHint=text(sections.retry,'small','','hint');
    const syncRetry=()=>{
      rules.hidden=!retry.checked;
      retryHint.hidden=!retry.checked;
      retryHint.textContent=retry.checked?'仅重试临时故障，每次使用原运行的费用、请求和时间预算。':
        cfg.retry===undefined?'现有节点沿用模型设置。启用后可单独控制。':'节点重试已关闭。';
    };
    retry.addEventListener('input',()=>{retry.dataset.touched='';syncRetry();});syncRetry();
    readers.retry=()=>retry.checked?Object.fromEntries(numbers.map(([key,field])=>[key,Number(field.value)])):
      cfg.retry || Object.hasOwn(retry.dataset,'touched')?{count:0,interval_ms:200,backoff:2}:undefined;
    const failureTitle=element('div','workflow-llm-section-title');
    failureTitle.append(sections.failure.querySelector('h4'));sections.failure.prepend(failureTitle);
    const error=control(failureTitle,'','select',cfg.on_error?.mode || 'stop',
      {stop:'无',default:'默认值',branch:'异常分支',model:'备用模型'});
    error.setAttribute('aria-label','异常处理');
    error.dataset.configKey='on_error';
    const fallback=control(sections.failure,'备用模型','select',cfg.on_error?.model,{'':'选择已启用的模型',
      ...Object.fromEntries(models.items.filter(item=>item.enabled || item.id===cfg.on_error?.model).map(item=>[item.id,item.name]))});
    fallback.dataset.configKey='on_error.model';
    const defaultValue=control(sections.failure,'默认输出（JSON 值）','textarea',cfg.defaultOutputRaw ??
      (cfg.on_error?.value!==undefined?JSON.stringify(cfg.on_error.value,null,2):''));
    defaultValue.dataset.configKey='on_error';
    const syncError=()=>{
      defaultValue.closest('label').hidden=error.value!=='default';
      fallback.closest('label').hidden=error.value!=='model';
    };
    error.addEventListener('input',syncError);syncError();
    readers.on_error=draft=>error.value==='stop'?undefined:error.value==='default'?
      {mode:'default',...(draft?{}:{value:jsonField(defaultValue)})}:error.value==='model'?
        {mode:'model',model:fallback.value}:{mode:'branch'};
    readers.defaultOutputRaw=draft=>draft && error.value==='default'?defaultValue.value:undefined;
  }

  function agentPromptPreview(field,refs,isJinja=()=>false) {
    const wrapper=field.parentElement;
    wrapper.classList.add('workflow-agent-template');
    const overlay=text(wrapper,'span','','workflow-agent-template-preview');
    overlay.setAttribute('aria-hidden','true');
    const labels=new Map(refs.map(ref=>[ref.ref,ref.label.split(' · ')[0]]));
    const sync=()=>{
      const value=field.value;
      const pattern=isJinja()?/\{\{\s*vars\[\s*["']([\w-]+\.[\w-]+)["']\s*\]\s*\}\}/g:/\{\{\s*([\w-]+\.[\w-]+)\s*\}\}/g;
      let cursor=0;
      overlay.replaceChildren();
      for(const match of value.matchAll(pattern)) {
        const ref=match[1];
        if(!labels.has(ref))continue;
        overlay.append(value.slice(cursor,match.index));
        const chip=text(overlay,'span',labels.get(ref)+' / ','workflow-agent-variable-token');
        text(chip,'strong','{x} '+ref.split('.')[1]);
        cursor=match.index+match[0].length;
      }
      wrapper.classList.toggle('has-variables',cursor>0);
      overlay.append(value.slice(cursor));
    };
    field.addEventListener('input',sync);sync();
    return sync;
  }
  function agentFeatures(sections,cfg,refs,models,readers,prediction=false) {
    const form=sections.model.closest('form');
    const change=()=>form.dispatchEvent(new Event('input',{bubbles:true}));
    const strategy=control(sections.strategy,'','select',cfg.strategy || 'fixed',agentStrategies);
    strategy.parentElement.hidden=true;
    strategy.dataset.configKey='strategy';
    strategy.setAttribute('aria-label','Agent 策略');
    const trigger=text(sections.strategy,'button','','workflow-agent-strategy-button');
    trigger.type='button';trigger.setAttribute('aria-haspopup','dialog');
    trigger.setAttribute('aria-label','选择 Agent 策略');
    text(trigger,'span','♙','workflow-agent-strategy-icon');
    const strategyName=text(trigger,'span',agentStrategies[strategy.value]);
    text(trigger,'span','⌄','workflow-agent-strategy-chevron');
    const strategies=text(sections.strategy,'div','','workflow-agent-strategy-picker');
    strategies.popover='auto';strategies.role='dialog';strategies.setAttribute('aria-label','Agent 策略');
    const lookup=control(strategies,'','input','');lookup.placeholder='搜索策略';lookup.setAttribute('aria-label','搜索策略');
    text(strategies,'small','Agent','hint');
    const strategyOptions=Object.entries(agentStrategies).map(([id,name])=>{
      const choice=text(strategies,'button',name);
      choice.type='button';
      choice.onclick=()=>{strategy.value=id;strategy.dispatchEvent(new Event('input',{bubbles:true}));strategies.hidePopover();trigger.focus();};
      return {id,choice};
    });
    lookup.oninput=event=>{
      event.stopPropagation();
      for(const {choice} of strategyOptions)choice.hidden=!choice.textContent.toLowerCase().includes(lookup.value.trim().toLowerCase());
    };
    trigger.onclick=()=>{
      const bounds=trigger.getBoundingClientRect();
      strategies.style.setProperty('--strategy-top',Math.max(8,Math.min(bounds.bottom+4,innerHeight-228))+'px');
      strategies.style.setProperty('--strategy-left',bounds.left+'px');
      strategies.style.setProperty('--strategy-width',bounds.width+'px');
      strategies.showPopover();lookup.focus();
    };
    const nativeHint=text(sections.strategy,'small','FunctionCalling 需要模型启用原生工具调用能力。','hint');
    const syncStrategy=()=>{
      const selection=sections.model.querySelector('[data-config-key=model]').value;
      const service=!selection && models.externalAgent;
      const id=selection || (!service && models.inherited);
      strategyName.textContent=agentStrategies[strategy.value];
      for(const option of strategyOptions)option.choice.setAttribute('aria-pressed',String(option.id===strategy.value));
      if(sections.toolSource)sections.toolSource.hidden=strategy.value!=='fixed' && !cfg.source;
      nativeHint.textContent=service?'此策略需要选择工作区模型。':'FunctionCalling 需要模型启用原生工具调用能力。';
      nativeHint.hidden=strategy.value==='fixed' || !service && (strategy.value!=='function_calling' ||
        Boolean(models.items.find(item=>item.id===id)?.workflow_capabilities?.includes('tool_calls')));
    };
    strategy.addEventListener('input',syncStrategy);
    sections.model.addEventListener('input',syncStrategy);
    syncStrategy();
    readers.strategy=()=>strategy.value;
    const connect=(section,key,available,value,type)=>{
      const picker=refField(section,'',available,value,type);
      picker.options[0].textContent='{x}  设置变量值';
      picker.setAttribute('aria-label',section.querySelector('h4').textContent);
      picker.dataset.configKey=key;
      return picker;
    };
    if(prediction) {
      const allowed=control(sections.allowed,'','select','node',{node:'使用工具列表中已授权的工具'});
      allowed.disabled=true;allowed.setAttribute('aria-label','允许的工具');
    } else {
      const allowed=connect(sections.allowed,'allowed_tools',refs,cfg.allowed_tools,'list');
      readers.allowed_tools=()=>allowed.value || undefined;
    }
    const title=sections.tools.querySelector('h4');
    const header=text(sections.tools,'div','','workflow-llm-section-title');
    header.append(title);
    const count=text(header,'small','','hint');
    const add=text(header,'button','＋');add.type='button';add.setAttribute('aria-label','添加工具');
    const list=text(sections.tools,'div','','workflow-agent-tool-list');
    list.dataset.configKey='tools';list.tabIndex=-1;
    const picker=text(sections.tools,'div','','workflow-agent-tool-picker');picker.popover='auto';
    const search=control(picker,'','input','');search.placeholder='搜索授权工具';search.setAttribute('aria-label','搜索授权工具');
    const choices=text(picker,'div','','workflow-agent-tool-choices');
    const retry=text(picker,'button','重新读取工具');
    retry.type='button';retry.onclick=loadTools;
    retry.hidden=true;
    const selected=new Map(configRows(cfg.tools).map(id=>[id,!configRows(cfg.disabled_tools).includes(id)]));
    let catalog=null, loadError=null, loading=false;
    const drawChoices=()=>{
      choices.replaceChildren();
      const matches=Object.entries(catalog || {}).filter(([id,name])=>!selected.has(id) &&
        (name+' '+id).toLowerCase().includes(search.value.trim().toLowerCase()));
      if(!matches.length)text(choices,'p',loadError || (catalog?'没有可添加的授权工具。':'正在读取授权工具…'),'hint');
      for(const [id,name] of matches) {
        const row=text(choices,'button',name);row.type='button';
        row.onclick=()=>{selected.set(id,true);drawTools();picker.hidePopover();change();};
      }
    };
    function drawTools() {
      count.textContent=Array.from(selected.values()).filter(Boolean).length+'/'+selected.size+' 启用';
      list.replaceChildren();
      if(!selected.size)text(list,'small','请选择可用的只读工具。','hint');
      for(const [id,enabled] of selected) {
        const name=catalog?.[id] || id.split(':').at(-1), row=text(list,'div','','workflow-agent-tool-row');
        toolBadge(row,name,id);
        const labels=text(row,'span','','workflow-agent-tool-title');
        const [service,tool]=name.split(' · ');
        text(labels,'small',tool?service.toUpperCase():'MCP');
        text(labels,'span',catalog && !Object.hasOwn(catalog,id)?'授权已失效 · '+name:tool || name);
        const toggle=checkbox(row,'',enabled);toggle.setAttribute('aria-label','启用 '+name);
        const unavailable=catalog && !Object.hasOwn(catalog,id);
        toggle.disabled=Boolean(unavailable && !enabled);
        toggle.oninput=()=>{
          selected.set(id,toggle.checked);
          if(unavailable)toggle.disabled=true;
          count.textContent=Array.from(selected.values()).filter(Boolean).length+'/'+selected.size+' 启用';
        };
        const remove=text(row,'button','×');remove.type='button';remove.setAttribute('aria-label','删除 '+name);
        remove.onclick=()=>{selected.delete(id);drawTools();change();};
      }
    }
    add.onclick=()=>{loadTools();picker.showPopover();search.focus();};
    search.addEventListener('input',event=>{event.stopPropagation();drawChoices();});
    async function loadTools(){
      if(loading)return;
      loading=true;catalog=null;loadError=null;retry.hidden=true;drawChoices();
      try{
        const {bindings,agent_tools}=await window.ToolsCenter.loadMcpChoices();
        if(!list.isConnected)return;
        catalog=prediction?bindings:{...bindings,...agent_tools};
        agentToolNames.clear();for(const [id,name] of Object.entries(catalog))agentToolNames.set(id,name);
        for(const icon of document.querySelectorAll('.workflow-agent-card-tools [data-agent-tool]'))
          styleToolBadge(icon,agentToolNames.get(icon.dataset.agentTool) || 'MCP');
        drawTools();
      }catch(error){
        loadError='工具读取失败。'+error.message;retry.hidden=false;
      }finally{
        loading=false;drawChoices();
      }
    }
    loadTools();
    drawTools();
    readers.tools=()=>Array.from(selected.keys());
    readers.disabled_tools=()=>{
      const disabled=Array.from(selected).filter(([,enabled])=>!enabled).map(([id])=>id);
      return disabled.length?disabled:undefined;
    };
    const instruction=templateField(sections.instruction,'指令',cfg.instruction,refs,false,true,
      description=>models.promptDraft(sections.model.querySelector('[data-config-key=model]').value,description));
    instruction.maxLength=2000;
    instruction.dataset.configKey='instruction';
    const toolbar=instruction.closest('.workflow-llm-message-field').querySelector('.workflow-llm-message-tools');
    const jinja=checkbox(toolbar,'Jinja',cfg.instruction_mode==='jinja2');
    toolbar.querySelector('[data-reference]').parentElement.before(jinja.parentElement);
    jinja.parentElement.title="Jinja2 可使用 vars['节点ID.字段名']";
    jinja.setAttribute('aria-label','指令 Jinja2');
    const preview=agentPromptPreview(instruction,refs,()=>jinja.checked);
    const insert=toolbar.querySelector('[data-reference]');
    insert.onchange=()=>{
      if(!insert.value)return;
      const variable=jinja.checked?'{{ vars['+JSON.stringify(insert.value)+'] }}':'{{'+insert.value+'}}';
      instruction.setRangeText(variable,instruction.selectionStart,instruction.selectionEnd,'end');
      insert.value='';instruction.focus();instruction.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const syncInstruction=()=>{
      instruction.placeholder=jinja.checked?"例如 {{ vars['input.topic'] }}":"在这里写你的指令，或选择上游字段…";
      preview();
    };
    jinja.addEventListener('input',syncInstruction);syncInstruction();
    readers.instruction=()=>instruction.value || undefined;
    readers.instruction_mode=()=>jinja.checked?'jinja2':prediction && /\{\{\s*request\./.test(instruction.value)?'plain':undefined;
    if(prediction) {
      const context=control(sections.context,'','select',cfg.context || 'upstream',
        {upstream:'上游事实与本轮获准知识',facts:'仅上游已校验事实'});
      context.dataset.configKey='context';context.setAttribute('aria-label','预测上下文');
      readers.context=()=>context.value==='facts'?context.value:undefined;
    } else {
      const context=connect(sections.context,'context',refs.filter(item=>knowledgeKinds.includes(item.kind)),cfg.context,'list');
      readers.context=()=>context.value || undefined;
    }
    const query=templateField(sections.query,'查询',cfg.template,refs,!prediction,true);
    const required=query.parentElement.querySelector('.workflow-required');
    if(required)sections.query.querySelector('.workflow-llm-message-role').append(required);
    if(prediction)query.placeholder='留空时使用本轮分析目标，可插入预测标的和事实…';
    agentPromptPreview(query,refs);
    query.dataset.configKey='template';
    readers.template=()=>prediction && !query.value.trim()?undefined:query.value;
    if(prediction) {
      const files=control(sections.files,'','select','',{'':'当前预测入口无文件变量'});
      files.disabled=true;files.setAttribute('aria-label','当前轮文件');
    } else {
      const file=connect(sections.files,'vision.source',refs.filter(item=>files(item.type)),cfg.vision?.source,['file','file_list']);
      readers.vision=()=>file.value?{source:file.value,detail:cfg.vision?.detail || 'auto'}:undefined;
    }
    const iterations=control(sections.iterations,'','input',cfg.max_iterations ?? 3);
    iterations.type='number';iterations.min=1;iterations.max=10;iterations.step=1;
    iterations.dataset.configKey='max_iterations';iterations.setAttribute('aria-label','最大迭代次数');
    const slider=element('input');slider.type='range';slider.min=1;slider.max=10;slider.value=iterations.value;
    slider.setAttribute('aria-label','最大迭代次数滑块');
    sections.iterations.insertBefore(slider,iterations.parentElement);
    slider.oninput=()=>{iterations.value=slider.value;};
    iterations.oninput=()=>{slider.value=iterations.value;};
    if(prediction) {
      const update=()=>{slider.disabled=iterations.disabled=strategy.value==='fixed';};
      strategy.addEventListener('input',update);update();
    }
    readers.max_iterations=draft=>prediction && iterations.disabled && cfg.max_iterations===undefined?undefined:
      draft && !iterations.value?'':Number(iterations.value);
    const failureTitle=text(sections.failure,'div','','workflow-llm-section-title');
    failureTitle.append(sections.failure.querySelector('h4'));sections.failure.prepend(failureTitle);
    const error=control(failureTitle,'','select',prediction?cfg.failurePolicy:cfg.on_error?.mode || 'stop',
      prediction?{stop:'停止流程',degrade:'降级继续'}:{stop:'无',default:'默认值',branch:'异常分支'});
    error.setAttribute('aria-label','异常处理');error.dataset.configKey='on_error';
    if(prediction) {
      error.name='failurePolicy';
      return;
    }
    const defaultValue=control(sections.failure,'默认输出（JSON 值）','textarea',cfg.defaultOutputRaw ??
      (cfg.on_error?.value!==undefined?JSON.stringify(cfg.on_error.value,null,2):''));
    const syncError=()=>{defaultValue.parentElement.hidden=error.value!=='default';};
    error.oninput=syncError;syncError();
    readers.defaultOutputRaw=draft=>draft && error.value==='default'?defaultValue.value:undefined;
    readers.on_error=draft=>error.value==='stop'?undefined:error.value==='branch'?{mode:'branch'}:
      {mode:'default',...(draft?{}:{value:jsonField(defaultValue)})};
  }
  function toolBadge(host,name,id) {
    const icon=text(host,'span','','workflow-agent-tool-icon');
    icon.dataset.agentTool=id;
    styleToolBadge(icon,name || agentToolNames.get(id) || 'MCP');
  }
  function styleToolBadge(icon,name) {
    const google=/google|谷歌/i.test(name);
    icon.textContent=google?'G':name.charAt(0).toUpperCase();
    icon.classList.toggle('google',google);icon.title=name;
  }

  function classifierSettings(sections,cfg,refs,models,linked) {
    const form=sections.model.closest('form');
    const binding=modelSettings(sections.model,sections.modelParameters,null,cfg,models,'分类模型');
    const modelPicker=sections.model.querySelector('[data-config-key=model]');
    const source=refField(sections.input,'',refs,linked && cfg.source_mode!=='variable'?'':cfg.source,'text');
    source.dataset.configKey='source';source.setAttribute('aria-label','输入变量');
    source.options[0].textContent=linked?'使用已连接的文本输入':'{x}  设置变量值';
    source.required=!linked;
    const title=text(sections.vision,'div','','workflow-llm-section-title');
    title.append(sections.vision.querySelector('h4'));
    const vision=checkbox(title,'',cfg.vision);
    vision.setAttribute('aria-label','视觉');vision.dataset.configKey='vision';
    const file=refField(sections.vision,'上游文件',refs.filter(item=>files(item.type)),cfg.vision?.source,['file','file_list']);
    const detail=control(sections.vision,'图像细节','select',cfg.vision?.detail || 'auto',{auto:'自动',low:'低',high:'高'});
    const visionHint=text(sections.vision,'small','请选择支持图像或 PDF 的模型以使用视觉。','hint');
    const fallback=checkbox(sections.advanced,'启用默认出口',cfg.fallback);
    const instruction=templateField(sections.advanced,'指令',cfg.instruction,refs,false,true);
    instruction.rows=2;instruction.maxLength=1000;instruction.dataset.configKey='instruction';
    const list=text(sections.cases,'div','','workflow-classifier-cases');
    const add=text(sections.cases,'button','＋ 添加分类');add.type='button';
    const editors=new Map();
    let dragging=null, promptVariables=Boolean(cfg.prompt_variables);
    const change=()=>form.dispatchEvent(new Event('input',{bubbles:true}));
    const supportsVision=()=>{
      const profile=models.items.find(item=>item.id===(modelPicker.value || models.inherited));
      return Boolean(profile?.enabled && profile.workflow_capabilities?.some(cap=>['image_url','pdf_file'].includes(cap)));
    };
    const prompt=(field,container)=>{
      agentPromptPreview(field,refs);
      container.querySelector('[data-reference]').addEventListener('change',()=>{promptVariables=true;},{capture:true});
    };
    const refresh=()=>{add.disabled=editors.size>=8;};
    function addCase(item){
      const row=text(list,'div','','workflow-classifier-case');
      const description=templateField(row,item.label,item.description,refs,false,true);
      description.rows=2;description.maxLength=200;
      description.placeholder='在这里输入你的主题内容';description.dataset.configKey='cases.'+item.id;
      const toolbar=row.querySelector('.workflow-llm-message-tools');
      const name=control(toolbar,'','input',item.label);
      name.placeholder='分类标题';name.setAttribute('aria-label','分类标题');name.dataset.configKey='cases';
      name.maxLength=80;name.required=true;
      name.parentElement.classList.add('workflow-classifier-name');
      name.title='编辑分类标题。按 Alt 和方向键可调序。';
      toolbar.querySelector('strong').replaceWith(name.parentElement);
      const remove=text(toolbar,'button','','workflow-classifier-remove');remove.type='button';remove.setAttribute('aria-label','删除分类 '+item.label);
      toolbar.querySelector('[aria-label="复制内容"]').before(remove);
      remove.onclick=()=>{
        if(editors.size===1)return;
        editors.delete(row);row.remove();refresh();change();
      };
      prompt(description,row);
      toolbar.draggable=true;
      toolbar.ondragstart=event=>{dragging=row;event.dataTransfer.setData('text/plain',item.id);};
      toolbar.ondragend=()=>{dragging=null;};
      row.ondragover=event=>{if(dragging)event.preventDefault();};
      row.ondrop=event=>{
        if(!dragging || dragging===row)return;
        event.preventDefault();
        if(dragging.compareDocumentPosition(row)&Node.DOCUMENT_POSITION_FOLLOWING)row.after(dragging);
        else row.before(dragging);
        dragging=null;change();
      };
      name.onkeydown=event=>{
        if(!event.altKey || !['ArrowUp','ArrowDown'].includes(event.key))return;
        const other=event.key==='ArrowUp'?row.previousElementSibling:row.nextElementSibling;
        if(!other)return;
        event.preventDefault();
        if(event.key==='ArrowUp')other.before(row);
        else other.after(row);
        name.focus();change();
      };
      editors.set(row,{name,description,remove,read:()=>({id:item.id,label:name.value.trim(),description:description.value.trim()})});
    }
    function sync(){
      const supported=supportsVision();
      file.parentElement.hidden=detail.parentElement.hidden=!vision.checked;
      file.required=vision.checked && supported;
      visionHint.hidden=supported || !vision.checked;
      for(const {description,remove} of editors.values()){
        description.required=true;
        remove.disabled=editors.size===1;
      }
      refresh();
    }
    for(const item of cfg.cases || [])addCase(item);
    prompt(instruction,instruction.closest('.workflow-llm-message-field'));
    add.onclick=()=>{
      let index=editors.size+1;
      const labels=Array.from(editors.values(),item=>item.read().label);
      while(labels.includes('CLASS '+index))index++;
      addCase(newClass(index));change();
    };
    form.addEventListener('input',sync);sync();
    return draft=>{
      if(!draft){
        const requireValue=(field,message)=>{
          if(!field.value.trim())throw Object.assign(Error(message),{field});
        };
        if(!linked)requireValue(source,'请选择要分类的上游文本。');
        if(vision.checked){
          if(!supportsVision())throw Object.assign(Error(visionHint.textContent),{field:modelPicker});
          requireValue(file,'请选择视觉文件变量。');
        }
        for(const item of editors.values()){
          requireValue(item.name,'请填写分类标题。');
          requireValue(item.description,'请填写分类说明。');
        }
      }
      const {model,shared_model,parameters}=binding;
      const config={source:source.value || (linked?cfg.source || '':''),
        ...(source.value && (linked || cfg.source_mode==='variable')?{source_mode:'variable'}:{}),
        cases:Array.from(list.children,row=>editors.get(row).read()),fallback:fallback.checked,strategy:'model',
        model:model(),shared_model:shared_model(),parameters:parameters(draft),instruction:instruction.value.trim() || undefined,
        prompt_variables:promptVariables || undefined,vision:vision.checked?{source:file.value,detail:detail.value}:undefined};
      return Object.fromEntries(Object.entries(config).filter(([,value])=>value!==undefined));
    };
  }

  const branchOps={contains:'包含',not_contains:'不包含',starts_with:'开头为',ends_with:'结尾为',
    equals:'是',not_equals:'不是',empty:'为空',not_empty:'不为空',exists:'存在',not_exists:'不存在',
    gt:'大于',gte:'大于等于',lt:'小于',lte:'小于等于'};
  const branchTextOps=['starts_with','ends_with'], branchNumericOps=['gt','gte','lt','lte'];
  function branchSummary(test,source){
    const ref=test.source || source;
    const value=test.compare_ref || test.matchRaw || (test.match===undefined?'':JSON.stringify(test.match));
    return [ref?.split('.').at(-1),branchOps[test.operation],value].filter(Boolean).join(' ');
  }
  function branchSettings(host,node,graph,cfg,refs,structure){
    const form=host.closest('form'), cases=configRows(cfg.cases);
    const wired=graph.edges.find(edge=>edge.target===node.id && edge.input==='source');
    const upstreamNode=wired && graph.nodes.find(item=>item.id===wired.source);
    const defaultRef=upstreamNode?upstreamNode.id+'.'+edgeField(upstreamNode,wired):cfg.source;
    const typeOf=ref=>refs.find(item=>item.ref===ref)?.type || 'any';
    const inherited=Boolean(defaultRef);
    const change=()=>form.dispatchEvent(new Event('input',{bubbles:true}));
    const groups=[];
    function read(draft){
      return {source:cfg.source || '',cases:groups.map(group=>group(draft)),fallback:cfg.fallback===true};
    }
    for(const [index,item] of cases.entries()){
      const group=text(host,'div','','workflow-branch-group');
      const header=text(group,'div','','workflow-branch-group-heading');
      text(header,'strong',index===0?'IF':'ELIF');
      const label=control(header,'','input',item.label);
      label.maxLength=80;label.setAttribute('aria-label','分支名称');
      label.parentElement.hidden=cases.length===1 && item.label==='CASE 1';
      const add=text(group,'button','＋ 添加条件','workflow-branch-add-condition');add.type='button';
      const list=text(group,'div','','workflow-branch-conditions');
      const logic=control(list,'组合条件','select',item.logic || 'and',{and:'AND · 全部满足',or:'OR · 任一满足'});
      const entries=new Map();
      const sync=()=>{
        logic.parentElement.hidden=entries.size<2;
        add.disabled=entries.size>=8;
        group.classList.toggle('has-conditions',entries.size>0);
      };
      function condition(test){
        const row=text(list,'div','','workflow-branch-condition');
        const source=refField(row,'',refs,test.source);
        source.setAttribute('aria-label','条件变量');
        source.options[0].textContent=wired?'使用连线输入':inherited?'使用现有变量 · '+defaultRef:'{x} 选择变量';
        const op=control(row,'','select',test.operation || 'equals',branchOps);
        op.setAttribute('aria-label','运算符');
        const currentType=()=>typeOf(source.value || defaultRef);
        const textValue=()=>currentType()==='text' || branchTextOps.includes(op.value);
        const initial=()=>{
          if(test.matchRaw!==undefined)return test.matchRaw;
          if(test.compare_ref)return '{{'+test.compare_ref+'}}';
          if(test.match===undefined)return '';
          if(textValue() && typeof test.match==='string' && test.match && !test.match.startsWith('"') && !test.match.startsWith('{{'))return test.match;
          return JSON.stringify(test.match);
        };
        const value=control(row,'','input',initial());
        value.setAttribute('aria-label','比较值');
        const remove=text(row,'button','×','workflow-branch-remove-condition');
        remove.type='button';remove.setAttribute('aria-label','移除此条件');
        remove.onclick=()=>{entries.delete(row);row.remove();sync();change();};
        const update=()=>{
          const kind=currentType();
          const supported=id=>kind==='any' ||
            (branchTextOps.includes(id)?kind==='text':
              branchNumericOps.includes(id)?kind==='number':
              ['contains','not_contains'].includes(id)?['text','list'].includes(kind):
              ['empty','not_empty'].includes(id)?['text','list','object'].includes(kind):true);
          for(const option of op.options)option.disabled=!supported(option.value) && option.value!==op.value;
          op.toggleAttribute('aria-invalid',!supported(op.value));
          value.parentElement.hidden=branchNoValue.includes(op.value);
          value.placeholder=textValue()?'输入比较文本或 {{节点.变量}}':'输入 JSON 值或 {{节点.变量}}';
        };
        source.addEventListener('input',update);op.addEventListener('input',update);update();
        entries.set(row,(draft,position)=>{
          const path='cases.'+item.id+'.'+position;
          for(const field of [source,op,value])field.dataset.configKey=path;
          if(!draft && !source.value && !inherited)throw Object.assign(Error('请选择条件变量。'),{field:source});
          if(!draft && op.hasAttribute('aria-invalid'))throw Object.assign(Error('此运算符不适用于所选变量。'),{field:op});
          const rule={...(source.value?{source:source.value}:{}),operation:op.value};
          if(value.parentElement.hidden)return rule;
          if(draft)return {...rule,matchRaw:value.value};
          const reference=value.value.trim().match(/^\{\{\s*([\w-]+\.[\w-]+)\s*\}\}$/);
          if(reference)return {...rule,compare_ref:reference[1]};
          const match=textValue() && !value.value.startsWith('"')?value.value:jsonField(value);
          if(match===undefined || value.value==='')throw Object.assign(Error('请填写比较值。'),{field:value});
          return {...rule,match};
        });
        sync();
      }
      for(const test of item.conditions || [item])condition(test);
      add.onclick=()=>{condition({});change();list.lastElementChild.querySelector('select').focus();};
      if(cases.length>1){
        const remove=text(group,'button','移除','workflow-branch-remove-group');
        remove.type='button';remove.setAttribute('aria-label','移除分支 '+item.label);
        remove.onclick=()=>{
          const next=read(true);next.cases.splice(index,1);structure(next,'已移除分支');
        };
      }
      groups.push(draft=>{
        if(!draft && !entries.size)throw Object.assign(Error('请为此分支添加条件。'),{field:add});
        if(!draft && !label.value.trim())throw Object.assign(Error('请输入分支名称。'),{field:label});
        return {id:item.id,label:label.value.trim(),...(item.description?{description:item.description}:{}),
          logic:logic.value,conditions:Array.from(entries.values(),(entry,position)=>entry(draft,position))};
      });
      sync();
    }
    const append=text(host,'button','＋ ELIF','workflow-branch-add-group');append.type='button';append.disabled=cases.length>=8;
    append.onclick=()=>{
      const next=read(true), used=new Set(next.cases.map(item=>item.label));
      let index=next.cases.length+1;
      while(used.has('CASE '+index))index++;
      next.cases.push(branchCase(index));structure(next,'已添加 ELIF 分支');
    };
    const otherwise=text(host,'div','','workflow-branch-else');
    text(otherwise,'strong','ELSE');
    text(otherwise,'p','用于定义当 IF 和 ELIF 条件均不满足时执行的逻辑。','hint');
    if(!cfg.fallback){
      const enable=text(otherwise,'button','启用 ELSE');enable.type='button';
      enable.onclick=()=>structure({...read(true),fallback:true},'已启用 ELSE 分支');
    }
    return read;
  }

  function knowledgeLibraries(kind,cfg) {
    return cfg.libraries ?? (kind===multiKnowledge?[]:[cfg.library || 'default']);
  }
  let knowledgeProfiles;
  function loadKnowledgeProfiles(scope) {
    const key=[scope.workspace,scope.key,scope.mode,scope.knowledgeScope].join('|');
    if(knowledgeProfiles?.key===key && Date.now()<knowledgeProfiles.expires)return knowledgeProfiles.promise;
    const promise=api('knowledge/libraries','GET',undefined,undefined,scope).then(response=>new Map(response.items.map(item=>[item.id,item])));
    knowledgeProfiles={key,promise,expires:Date.now()+10000};
    promise.catch(()=>{if(knowledgeProfiles?.promise===promise)knowledgeProfiles=null;});
    return promise;
  }
  function knowledgeBadge(host,id,profile,mode=false) {
    const row=text(host,'div','','workflow-knowledge-library');
    text(row,'span','▤','workflow-knowledge-library-icon').setAttribute('aria-hidden','true');
    text(row,'span',profile?.name || (id==='default'?'默认知识库':id),'workflow-knowledge-library-name');
    if(mode && profile)text(row,'small',profile.retrieval==='lexical'?'经济 · 倒排索引':'自动检索');
    return row;
  }
  function knowledgeCard(host,kind,cfg,scope) {
    const selected=knowledgeLibraries(kind,cfg);
    if(!selected.length)return;
    const draw=profiles=>{
      host.replaceChildren();
      for(const id of selected.slice(0,2))knowledgeBadge(host,id,profiles?.get(id));
      if(selected.length>2)text(host,'small','另有 '+(selected.length-2)+' 个知识库','hint');
    };
    draw();if(scope.knowledgeScope)loadKnowledgeProfiles(scope).then(draw,()=>{});
  }
  function knowledgeButton(parent,label,action) {
    const button=text(parent,'button',label);button.type='button';button.onclick=action;return button;
  }
  function knowledgePopup(host,anchor) {
    const panel=text(host,'div','','workflow-knowledge-popup');panel.popover='auto';
    anchor.setAttribute('aria-haspopup','dialog');
    panel.setAttribute('role','dialog');panel.setAttribute('aria-label',anchor.ariaLabel || anchor.textContent);
    anchor.onclick=()=>{
      if(panel.matches(':popover-open')){panel.hidePopover();return;}
      panel.showPopover();
      const bounds=anchor.getBoundingClientRect(), box=panel.getBoundingClientRect();
      Object.assign(panel.style,{top:Math.max(8,Math.min(bounds.bottom+4,innerHeight-box.height-8))+'px',
        left:Math.max(8,Math.min(bounds.right-box.width,innerWidth-box.width-8))+'px'});
      panel.querySelector('input,button,select')?.focus();
    };
    return panel;
  }
  function knowledgeSettings(host,node,graph,config,cfg,refs,knowledgeAccess) {
    const kind=node.data.type;
    const wired=graph.edges.find(edge=>edge.target===node.id && edge.input==='source');
    let source=wired && cfg.source_mode!=='variable'?'':cfg.source || '';
    let libraries=knowledgeLibraries(kind,config).slice(), changedLibraries=false, profiles;
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const query=text(host,'section','','workflow-knowledge-section');
    text(query,'h4','查询文本');
    const pick=knowledgeButton(query,'');
    pick.dataset.configKey='source';pick.className='workflow-knowledge-query';pick.ariaLabel='查询文本 · 设置变量值';
    const upstream=refs.filter(item=>item.type==='text' || item.type==='any');
    const syncQuery=()=>{
      const selected=upstream.find(item=>item.ref===source);
      pick.replaceChildren();
      if(selected || wired && !source){
        const caption=selected?.label.split(' · ').slice(0,2).join(' / {x} ') || '使用已连接的文本输入';
        text(pick,'span',caption+'  String');
      }else pick.textContent=source?'失效引用 · '+source:'{x}　设置变量值';
    };
    syncQuery();
    const choices=knowledgePopup(query,pick);
    const search=element('input');search.placeholder='搜索变量';search.ariaLabel='搜索变量';choices.append(search);
    const results=text(choices,'div','');
    const selectQuery=value=>{source=value;pick.removeAttribute('aria-invalid');syncQuery();choices.hidePopover();pick.focus();changed();};
    const drawChoices=()=>{
      results.replaceChildren();
      if(wired)knowledgeButton(results,'使用已连接的文本输入',()=>selectQuery(''));
      const groups=Map.groupBy(upstream.filter(item=>item.label.toLowerCase().includes(search.value.trim().toLowerCase())),
        item=>item.ref.split('.')[0]);
      for(const items of groups.values()){
        text(results,'small',items[0].label.split(' · ')[0],'hint');
        for(const item of items) {
          const name=item.ref.split('.')[1];
          const choice=knowledgeButton(results,'{x} '+name,()=>selectQuery(item.ref));choice.dataset.ref=item.ref;
          text(choice,'span',item.type==='text'?'String':'JSON','hint');
        }
      }
      if(!results.children.length)text(results,'p','暂无匹配的上游文本变量','hint');
    };
    search.oninput=event=>{event.stopPropagation();drawChoices();};drawChoices();

    const library=text(host,'section','','workflow-knowledge-section');
    const {context, setScope} = knowledgeAccess;
    const header=text(library,'header','','workflow-knowledge-heading');
    text(text(header,'h4','知识库'),'span',' *','workflow-required');
    const recallButton=knowledgeButton(header,'☷ 召回设置');
    const add=knowledgeButton(header,'＋',choose);add.ariaLabel='添加知识库';add.dataset.configKey='libraries';
    const scopeField=control(library,'资料范围','select',context().knowledgeScope,{local:'本机资料',private:'私有资料'});
    scopeField.oninput=event=>event.stopPropagation();
    scopeField.onchange=()=>{
      setScope(scopeField.value);
      profiles=undefined;
      drawLibraries();
      loadProfiles();
    };
    const rows=text(library,'div','','workflow-knowledge-rows');
    const messages=text(library,'small','','warn');messages.role='status';
    function drawLibraries(){
      rows.replaceChildren();
      if(!libraries.length)text(rows,'p','点击“＋”按钮添加知识库','workflow-knowledge-empty');
      for(const id of libraries){
        const row=knowledgeBadge(rows,id,profiles?.get(id),true);
        const remove=knowledgeButton(row,'×',()=>{
          libraries=libraries.filter(item=>item!==id);changedLibraries=true;drawLibraries();changed();
        });
        remove.ariaLabel='移除 '+(profiles?.get(id)?.name || id);
      }
      recallButton.disabled=!libraries.length;
      messages.textContent=profiles && libraries.some(id=>!profiles.has(id))?'当前资料范围无法访问已选知识库。':'';
    }
    async function choose(){
      const dialog=element('dialog','workflow-knowledge-dialog'), selected=new Set(libraries);
      const heading=text(dialog,'header','','workflow-knowledge-heading');
      text(heading,'h3','选择引用知识库');
      const close=knowledgeButton(heading,'×',()=>dialog.close());close.ariaLabel='关闭知识库选择';
      dialog.setAttribute('aria-label','选择引用知识库');
      const list=text(dialog,'div','','workflow-knowledge-rows');
      text(list,'p','正在加载知识库…','hint');
      const footer=text(dialog,'footer','');
      knowledgeButton(footer,'取消',()=>dialog.close());
      const apply=knowledgeButton(footer,'添加',()=>{
        libraries=[...selected];changedLibraries=true;drawLibraries();changed();dialog.close();
      });
      apply.className='btn primary';apply.disabled=true;
      dialog.onclose=()=>{dialog.remove();if(add.isConnected)add.focus();};
      document.body.append(dialog);dialog.showModal();
      try {
        profiles=await loadKnowledgeProfiles(context());
        if(!dialog.open)return;
        list.replaceChildren();apply.disabled=false;
        for(const [id,profile] of profiles){
          const row=knowledgeBadge(list,id,profile,true);
          const toggle=knowledgeButton(row,'',()=>{
            if(selected.has(id))selected.delete(id);
            else if(selected.size<10)selected.add(id);
            sync();
          });
          toggle.ariaLabel=profile.name;toggle.className='workflow-knowledge-library-choice';
          const sync=()=>{toggle.setAttribute('aria-pressed',String(selected.has(id)));row.classList.toggle('chosen',selected.has(id));};
          sync();
        }
      }catch(error){list.textContent=error.message;}
    }
    drawLibraries();
    function loadProfiles() {
      const scope=context();
      const current=()=>host.isConnected && AnalysisMode.current(scope) && scope.knowledgeScope===context().knowledgeScope;
      messages.textContent='正在读取知识库…';
      loadKnowledgeProfiles(scope).then(items=>{
        if(current()){profiles=items;drawLibraries();}
      },error=>{if(current())messages.textContent=error.message;});
    }
    loadProfiles();

    const recall=knowledgePopup(library,recallButton);
    recall.classList.add('knowledge-recall');text(recall,'strong','召回设置');
    const retrieval=control(recall,'检索方式','select',cfg.retrieval || 'inherit',
      {inherit:'沿用各库设置',auto:'自动检索',lexical:'词法检索'});
    const preset=control(recall,'检索场景','select',cfg.preset || 'stock',{general:'通用资料',stock:'股票研究'});
    preset.dataset.configKey='preset';
    const limit=control(recall,'Top K','input',cfg.limit);
    limit.type='number';limit.min=1;limit.max=8;limit.required=true;limit.dataset.configKey='limit';
    const threshold=checkbox(recall,'启用 Score 阈值',config.score_threshold!==undefined);
    const score=control(recall,'Score 阈值（0–1）','input',cfg.score_threshold ?? '0');
    score.type='number';score.min=0;score.max=1;score.step='0.01';score.required=true;score.dataset.configKey='score_threshold';
    const end=control(recall,'截止日期（默认运行日）','input',cfg.as_of);
    end.type='date';end.dataset.configKey='as_of';
    const syncScore=()=>{score.disabled=!threshold.checked;score.closest('label').hidden=score.disabled;};
    threshold.addEventListener('input',syncScore);syncScore();
    text(recall,'p','按各库排名合并，阈值使用归一化的本地召回分。','hint');
    knowledgeButton(recall,'完成',()=>{recall.hidePopover();recallButton.focus();});

    const metadata=text(host,'section','','workflow-knowledge-section');
    const metaHead=text(metadata,'header','','workflow-knowledge-heading');
    text(metaHead,'h4','元数据过滤 ⓘ').title='缩小参与检索的文档范围';
    const modes={disabled:['禁用','禁用元数据过滤'],automatic:['自动','从查询提取唯一的带市场后缀的股票代码'],
      manual:['手动','手动设置日期、股票代码或实体条件']};
    let mode=cfg.metadata_mode || (['start_date','stock_code','entity'].some(key=>cfg[key])?'manual':'disabled');
    const modeButton=knowledgeButton(metaHead,modes[mode]?.[0] || '禁用');
    modeButton.ariaLabel='元数据过滤';modeButton.dataset.configKey='metadata_mode';
    const modeMenu=knowledgePopup(metadata,modeButton);
    const manual=text(metadata,'div','','workflow-knowledge-filters');
    const filters={};
    for(const [key,label,type,max] of [['start_date','起始日期','date'],
      ['stock_code','股票代码','text',80],['entity','实体','text',200]]){
      const field=control(manual,label,'input',cfg[key]);field.type=type;field.dataset.configKey=key;
      if(max)field.maxLength=max;filters[key]=field;
    }
    const syncMode=()=>{
      const stock=preset.value==='stock';
      if(!stock && mode==='automatic')mode='disabled';
      const stockCode=filters.stock_code;
      stockCode.disabled=!stock;stockCode.closest('label').hidden=!stock;
      automatic.disabled=!stock;
      modeButton.textContent=modes[mode][0]+'⌄';manual.hidden=mode!=='manual';
    };
    if(!Object.hasOwn(modes,mode))mode='disabled';
    let automatic;
    for(const [id,[label,hint]] of Object.entries(modes)){
      const option=knowledgeButton(modeMenu,label,()=>{
        mode=id;syncMode();modeMenu.hidePopover();modeButton.focus();changed();
      });
      if(id==='automatic')automatic=option;
      text(option,'small',hint,'hint');
    }
    preset.addEventListener('input',syncMode);
    syncMode();
    function invalid(field,message){throw Object.assign(Error(message),{field});}
    return draft=>{
      if(!draft){
        if(!libraries.length || profiles && libraries.some(id=>!profiles.has(id)))invalid(add,'请选择当前资料范围内的知识库。');
        if(!source && !wired || source && !upstream.some(item=>item.ref===source))invalid(pick,'请选择可访问的上游文本变量。');
        if(!limit.checkValidity())invalid(recallButton,'Top K 须为 1 至 8 的整数。');
        if(threshold.checked && !score.checkValidity())invalid(recallButton,'Score 阈值须为 0 至 1。');
      }
      const selected=Object.hasOwn(config,'libraries') || changedLibraries || kind===multiKnowledge?{libraries}:
        config.library?{library:config.library}:{};
      return {...selected,source,...(wired && source?{source_mode:'variable'}:{}),
        limit:draft?limit.value:Number(limit.value),...(retrieval.value!=='inherit' || config.retrieval?{retrieval:retrieval.value}:{}),
        ...(preset.value!=='stock' || config.preset?{preset:preset.value}:{}),
        ...(threshold.checked?{score_threshold:draft?score.value:Number(score.value)}:{}),metadata_mode:mode,
        ...(end.value?{as_of:end.value}:{}),
        ...(mode==='manual' || draft?Object.fromEntries(Object.entries(filters).filter(([,field])=>!field.disabled && field.value.trim())
          .map(([key,field])=>[key,field.value.trim()])):{})};
    };
  }

  function inputBindings(host, initial, refs, changed) {
    const entries=[];
    const header=reviewHeading(host,'输入变量',()=>add({name:'',source:''}).focus(),'添加输入变量');
    const plus=header.querySelector('button'), list=text(host,'div','','workflow-review-rows');
    function add(item,notify=true){
      const row=text(list,'div','','workflow-review-row'), name=element('input');
      name.value=item.name;name.maxLength=40;name.placeholder='变量名';name.ariaLabel='输入变量名';name.dataset.configKey='bindings';
      row.append(name);
      let source=item.source;
      const anchor=knowledgeButton(row,'');anchor.className='workflow-review-value';anchor.ariaLabel='选择输入变量来源';
      const update=()=>{anchor.textContent=refs.find(entry=>entry.ref===source)?.label || (source?'失效引用 · '+source:'{x}  设置变量值');};
      update();
      referencePopup(row,anchor,refs,entry=>{source=entry.ref;update();changed();});
      const remove=knowledgeButton(row,'',()=>{
        entries.splice(entries.indexOf(entry),1);row.remove();plus.disabled=false;changed();
      });
      remove.className='workflow-review-delete';remove.ariaLabel='删除输入变量';
      const entry={row,name,anchor,get:()=>({name:name.value.trim(),source})};entries.push(entry);
      plus.disabled=entries.length>=12;if(notify)changed();return name;
    }
    configRows(initial).forEach(item=>add(item,false));
    return {
      header,
      apply(names){
        const old=entries.map(entry=>entry.get());
        entries.length=0;list.replaceChildren();plus.disabled=false;
        for(const name of names) add(old.find(item=>item.name===name) || {name,source:''},false);
        changed();
      },
      read(draft){
        const values=entries.map(item=>item.get()), seen=new Set();
        if(!draft)for(const [index,value] of values.entries()){
          if(!/^[A-Za-z_][\w]{0,39}$/.test(value.name) || seen.has(value.name))
            throw Object.assign(Error('请输入唯一的变量名'),{field:entries[index].name});
          if(!refs.some(item=>item.ref===value.source))
            throw Object.assign(Error('请选择可达的上游变量'),{field:entries[index].anchor});
          seen.add(value.name);
        }
        return values;
      }
    };
  }
  function transformEditor(host,title,key,value) {
    const wrap=text(host,'section','','workflow-transform-editor'), toolbar=reviewHeading(wrap,title);
    const editor=text(wrap,'div','','workflow-transform-editable');
    const gutter=text(editor,'pre','','workflow-transform-lines');gutter.setAttribute('aria-hidden','true');
    const label=text(editor,'label','', 'workflow-transform-label');
    label.append(document.createTextNode(key==='template'?'模板':key==='expression'?'计算表达式':'Python3 代码'));
    const preview=text(label,'pre','','workflow-transform-highlight');preview.setAttribute('aria-hidden','true');
    const input=element('textarea');input.value=value;input.wrap='off';input.spellcheck=false;input.maxLength=key==='expression'?1000:4000;
    input.dataset.configKey=key;label.append(input);
    const scroll=()=>{gutter.scrollTop=preview.scrollTop=input.scrollTop;preview.scrollLeft=input.scrollLeft;};
    const sync=()=>{
      const source=input.value;
      const tokens=/#[^\n]*|"[^"\n]*"|'[^'\n]*'|\b(?:def|return|str|dict|bool|True|False|None|if|else|for|endif|endfor)\b|\{\{|\}\}|\{%|%\}/g;
      gutter.textContent=source.split('\n').map((_,index)=>index+1).join('\n')+'\n';
      preview.replaceChildren();
      let index=0;
      for(const match of source.matchAll(tokens)){
        preview.append(source.slice(index,match.index));
        const style=match[0][0]==='#'?'comment':/["']/.test(match[0][0])?'string':'keyword';
        text(preview,'span',match[0],style);index=match.index+match[0].length;
      }
      preview.append(source.slice(index)+'\n');
      scroll();
    };
    input.addEventListener('input',sync);input.addEventListener('scroll',scroll);sync();
    const copy=knowledgeButton(toolbar,'▣',async()=>{
      try{await navigator.clipboard.writeText(input.value);copy.title='已复制';}
      catch(_){input.focus();input.select();}
    });copy.ariaLabel='复制代码';
    const expand=knowledgeButton(toolbar,'⤢',()=>{
      const dialog=element('dialog','workflow-knowledge-dialog workflow-transform-dialog');
      dialog.setAttribute('aria-label','展开编辑代码');text(dialog,'h3','编辑代码');
      const large=element('textarea');large.value=input.value;large.maxLength=input.maxLength;large.rows=15;large.spellcheck=false;
      large.setAttribute('aria-label','代码内容');dialog.append(large);
      knowledgeButton(dialog,'完成',()=>{input.value=large.value;input.dispatchEvent(new Event('input',{bubbles:true}));dialog.close();});
      dialog.onclose=()=>{dialog.remove();expand.focus();};document.body.append(dialog);dialog.showModal();
    });expand.ariaLabel='展开编辑代码';
    return {wrap,toolbar,input,copy};
  }
  function conversionSettings(host, config, refs) {
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const named=text(host,'section','','workflow-transform-section'), variables=inputBindings(named,config.bindings,refs,changed);
    const editor=transformEditor(host,'代码','template',config.template || '');
    const mode=text(editor.toolbar,'small','Jinja2','hint');editor.copy.before(mode);
    const insert=knowledgeButton(editor.toolbar,'{x}');insert.ariaLabel='插入上游变量';editor.copy.before(insert);
    referencePopup(host,insert,refs,ref=>{
      const value='{{ vars['+JSON.stringify(ref.ref)+'] }}';
      editor.input.setRangeText(value,editor.input.selectionStart,editor.input.selectionEnd,'end');
      editor.input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    return draft=>({template:editor.input.value,mode:'jinja2',bindings:variables.read(draft)});
  }
  function codeSettings(host,config,refs) {
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const programInputs=text(host,'section','','workflow-transform-section');
    const variables=inputBindings(programInputs,config.bindings,refs,changed);
    const editor=transformEditor(host,'PYTHON3','program',config.program ?? codeExample);
    const syncInputs=knowledgeButton(variables.header,'↻',()=>{
      const params=editor.input.value.match(/^\s*def\s+main\(([^)]*)\)/m)?.[1];
      if(params===undefined){editor.input.focus();return;}
      const names=params.split(',').map(text=>text.trim().split(':')[0].trim()).filter(Boolean);
      if(names.length<=12 && names.every(name=>/^[A-Za-z_][\w]{0,39}$/.test(name)))variables.apply([...new Set(names)]);
    });syncInputs.ariaLabel='从 main 同步输入变量';
    variables.header.insertBefore(syncInputs,variables.header.querySelector('button'));
    const output=text(host,'section','','workflow-transform-section');
    const fields=[], typesShown={text:'String',number:'Number',boolean:'Boolean',object:'Object',list:'Array'};
    const header=reviewHeading(output,'输出变量',()=>add({name:'',type:'text'}).name.focus(),'添加代码输出变量');
    text(header.querySelector('h4'),'span',' *','workflow-required');
    const rows=text(output,'div','','workflow-review-rows'), button=header.querySelector('button');
    const retry=text(host,'section','','workflow-transform-section');
    const mayRetry=checkbox(retry,'失败时重试',Boolean(config.retry));
    const retryFields=text(retry,'div','','workflow-transform-options');
    const count=control(retryFields,'重试次数','input',config.retry?.count ?? 1);
    const delay=control(retryFields,'重试间隔（毫秒）','input',config.retry?.delay_ms ?? 1000);
    for(const [field,min,max] of [[count,1,10],[delay,0,5000]]){field.type='number';field.min=min;field.max=max;field.step=1;field.required=true;field.dataset.configKey='retry';}
    const failure=text(host,'section','','workflow-transform-section'), failBar=reviewHeading(failure,'异常处理');
    const policy=control(failBar,'','select',config.on_error?.mode || 'stop',{stop:'无',default:'默认值',branch:'异常分支'});
    policy.ariaLabel='异常处理';policy.dataset.configKey='on_error';
    const hint=text(failure,'p','错误出口提供 error 对象，可连接单独的下游。','hint');
    const defaults=text(failure,'div','','workflow-transform-defaults');
    function add(item,notify=true){
      const row=text(rows,'div','','workflow-review-row workflow-code-field');
      const name=element('input');name.ariaLabel='代码输出变量名';name.maxLength=40;name.placeholder='变量名';name.value=item.name;name.dataset.configKey='fields';
      row.append(name);
      const kind=element('select');kind.ariaLabel='代码输出变量类型';
      for(const [type,label] of Object.entries(typesShown))kind.add(new Option(label,type));kind.value=item.type;row.append(kind);
      const defaultValue=control(defaults,item.name || '输出变量','input',config.defaultRaw?.[item.name] ??
        (Object.hasOwn(config.on_error?.output || {},item.name)?JSON.stringify(config.on_error.output[item.name]):''));
      defaultValue.dataset.configKey='on_error';
      name.addEventListener('input',()=>{defaultValue.parentElement.firstChild.textContent=name.value || '输出变量';});
      const remove=knowledgeButton(row,'',()=>{
        fields.splice(fields.indexOf(entry),1);row.remove();defaultValue.parentElement.remove();button.disabled=false;changed();
      });
      remove.className='workflow-review-delete';remove.ariaLabel='删除代码输出变量';
      const entry={name,kind,defaultValue};fields.push(entry);
      button.disabled=fields.length>=12;if(notify)changed();return entry;
    }
    configRows(config.fields ?? [{name:'result',type:'text'}]).forEach(item=>add(item,false));
    function update(){
      retryFields.hidden=!mayRetry.checked;defaults.hidden=policy.value!=='default';hint.hidden=policy.value!=='branch';
    }
    mayRetry.addEventListener('input',update);policy.addEventListener('input',update);update();
    return draft=>{
      const declared=fields.map(({name,kind})=>({name:name.value.trim(),type:kind.value,required:true}));
      const outputValue={}, raw=Object.fromEntries(fields.map(({name,defaultValue})=>[name.value.trim(),defaultValue.value]));
      if(!draft){
        validateFields(declared,rows,'output');
        if(!declared.length || declared.some(field=>['value','error'].includes(field.name)))
          throw Object.assign(Error('添加有效的输出变量，value 和 error 为保留名称'),{field:button});
        if(mayRetry.checked && (!count.checkValidity() || !delay.checkValidity()))throw Object.assign(Error('请填写有效的重试次数和间隔'),{field:count});
        if(policy.value==='default')for(const [index,item] of declared.entries()){
          const input=fields[index].defaultValue;
          const value=item.type==='text'?(input.value.startsWith('"')?jsonField(input):input.value):jsonField(input);
          try{validateValue(item,value);}catch(error){throw Object.assign(error,{field:input});}
          outputValue[item.name]=value;
        }
      }
      return {program:editor.input.value,bindings:variables.read(draft),fields:declared,
        ...(mayRetry.checked?{retry:{count:Number(count.value),delay_ms:Number(delay.value)}}:{}),
        ...(policy.value!=='stop'?{on_error:{mode:policy.value,...(policy.value==='default'?{output:outputValue}:{})}}:{}),
        ...(draft && policy.value==='default'?{defaultRaw:raw}:{})};
    };
  }

  function sessionSettings(host,cfg,entry,readers) {
    const area=text(host,'details','');text(area,'summary','会话变量');
    area.open=Boolean(cfg.session_variables?.length);
    const hint=text(area,'p','','hint'), rows=[];
    editableRows(area,'会话变量',cfg.session_variables,(row,item)=>{
      const name=control(row,'会话变量名','input',item.name);
      name.maxLength=40;name.dataset.configKey='session_variables';markRequired(name);
      const type=control(row,'会话变量类型','select',item.type,valueTypes);
      const initial=control(row,'会话默认值（JSON）','input',item.defaultRaw ?? JSON.stringify(item.default));
      initial.dataset.configKey='session_variables';markRequired(initial);
      return draft=>{
        const field={name:name.value.trim(),type:type.value};
        if(draft)return {...field,defaultRaw:initial.value};
        try {
          const value=jsonField(initial);
          validateValue(field,value);
          return {...field,default:value};
        }catch(error){throw Object.assign(Error(error.message),{field:initial});}
      };
    },()=>({name:'',type:'text',default:''}),12,rows,item=>item.name || '新会话变量');
    const add=area.querySelector('fieldset > button');
    const update=()=>{
      add.disabled=entry.value!=='manual' || rows[0](true).length>=12;
      hint.textContent=entry.value==='manual'?'从输入节点的输出读取本轮快照。流程对话成功结束后才保存本轮赋值。':
        '自动触发入口需移除会话变量。';
    };
    update();entry.addEventListener('input',update);area.addEventListener('input',update);
    readers.session_variables=draft=>{
      const fields=rows[0](draft);
      return fields.length?fields:undefined;
    };
  }

  function referencePopup(host, anchor, refs, select) {
    const popup=knowledgePopup(host,anchor);
    const search=element('input');search.placeholder='搜索变量';search.ariaLabel='搜索变量';popup.append(search);
    const choices=text(popup,'div','');
    const draw=()=>{
      choices.replaceChildren();
      const filtered=refs.filter(item=>item.label.toLowerCase().includes(search.value.trim().toLowerCase()));
      for(const items of Map.groupBy(filtered,item=>item.ref.split('.')[0]).values()){
        text(choices,'small',items[0].label.split(' · ')[0],'hint');
        for(const item of items){
          const button=knowledgeButton(choices,'{x} '+item.ref.split('.')[1],()=>{
            select(item);popup.hidePopover();anchor.focus();
          });
          button.dataset.ref=item.ref;text(button,'span',types[item.type] || item.type,'hint');
        }
      }
      if(!filtered.length)text(choices,'p','暂无匹配的上游变量','hint');
    };
    search.oninput=event=>{event.stopPropagation();draw();};draw();
    return popup;
  }
  function reviewHeading(host,title,action,label) {
    const header=text(host,'header','','workflow-review-heading');
    text(header,'h4',title);
    if(action){const add=knowledgeButton(header,'＋',action);add.ariaLabel=label;}
    return header;
  }
  function dataSource(host,label,refs,selected,expected,placeholder) {
    const row=text(host,'div','','workflow-data-source');
    const field=refField(row,label,refs,selected,expected);
    if(placeholder)field.options[0].textContent=placeholder;
    field.setAttribute('aria-label',label);
    const search=knowledgeButton(row,'⌕');search.ariaLabel='搜索'+label;
    let popup;
    const update=()=>{
      popup?.remove();
      const visible=new Set([...field.options].filter(option=>!option.dataset.referenceError).map(option=>option.value));
      popup=referencePopup(row,search,refs.filter(item=>visible.has(item.ref)),item=>{
        field.value=item.ref;field.dispatchEvent(new Event('input',{bubbles:true}));
      });
    };
    return {field,update};
  }
  function documentSettings(host,node,graph,cfg,refs) {
    reviewHeading(host,'输入变量');
    const wire=graph.edges.find(edge=>edge.target===node.id && edge.input==='source');
    const upstreamNode=wire && graph.nodes.find(item=>item.id===wire.source);
    const wired=upstreamNode && wire.source+'.'+edgeField(upstreamNode,wire);
    const available=refs.filter(item=>files(item.type) || item.type==='text' && [cfg.source,wired].includes(item.ref));
    const selected=wire && cfg.source_mode!=='variable'?'':cfg.source;
    const {field,update}=dataSource(host,'上游文件引用',available,selected,null,wired?'沿用已连接的文件':'选择文件变量');
    field.dataset.configKey='source';field.required=!wired;update();
    text(host,'p','可读取已处理的 PDF、DOCX、XLSX、CSV、JSON、TXT 和 Markdown。','hint');
    return ()=>{
      const spec=available.find(item=>item.ref===(field.value || wired));
      const mode=spec?.type==='file_list' || !spec && cfg.mode==='list'?'list':'single';
      return {source:field.value,...(field.value && wired?{source_mode:'variable'}:{}),...(mode==='list'?{mode}:{})};
    };
  }
  function assignmentSettings(host,node,graph,cfg,refs) {
    const declared=configRows(startConfig(graph)?.session_variables);
    const wired=graph.edges.some(edge=>edge.target===node.id && edge.input==='source');
    const rows=[];
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const header=reviewHeading(host,'变量',()=>{append({scope:declared.length?'conversation':'run',value_type:'text',operation:'overwrite'});changed();},'添加赋值规则');
    const add=header.querySelector('button');
    const empty=text(host,'p','添加赋值规则，为本轮或流程对话设置变量。','workflow-data-empty');
    const list=text(host,'div','','workflow-data-rows');
    const sync=()=>{
      empty.hidden=rows.length>0;add.disabled=rows.length>=12;
      rows.forEach(({row},index)=>row.dataset.configKey='assignments.'+index);
    };
    function append(item) {
      const row=text(list,'section','','workflow-data-rule');
      const scope=control(row,'赋值作用域','select',item.scope || 'run',{run:'本次运行',conversation:'流程对话'});
      scope.options[1].disabled=!declared.length && item.scope!=='conversation';
      const name=control(row,'目标变量名','input',item.scope==='conversation'?'':item.name || '');name.maxLength=40;
      const kind=control(row,'目标类型','select',item.value_type || 'text',valueTypes);kind.dataset.configKey='value_type';
      const choices={'':'选择会话变量',...Object.fromEntries(declared.map(spec=>[spec.name,spec.name+' · '+types[spec.type]]))};
      if(item.scope==='conversation' && item.name && !Object.hasOwn(choices,item.name))choices[item.name]='失效变量 · '+item.name;
      const target=control(row,'目标会话变量','select',item.scope==='conversation'?item.name:'',choices);
      const operation=control(row,'赋值操作','select',item.operation || 'overwrite',
        {overwrite:'覆盖',set:'设置固定值',reset:'恢复默认值',append:'追加列表'});
      const {field:source,update:updatePicker}=dataSource(row,'上游变量',refs,item.source || '',item.value_type,
        wired && !rows.length?'沿用已连接的变量':'选择参数来源');
      source.dataset.configKey='source';operation.dataset.configKey='operation';scope.dataset.configKey='scope';
      const constant=control(row,'固定值（JSON）','input',item.valueRaw ?? (Object.hasOwn(item,'value')?JSON.stringify(item.value):''));
      const controls=text(row,'div','','workflow-data-rule-actions');
      const remove=knowledgeButton(controls,'移除',()=>{rows.splice(rows.indexOf(entry),1);row.remove();sync();changed();});
      remove.ariaLabel='移除赋值规则';
      const selectedType=()=>scope.value==='conversation'?(declared.find(spec=>spec.name===target.value)?.type || kind.value):kind.value;
      const syncRow=()=>{
        const session=scope.value==='conversation', type=selectedType();
        name.closest('label').hidden=kind.closest('label').hidden=session;target.closest('label').hidden=!session;
        delete (session?name:target).dataset.configKey;(session?target:name).dataset.configKey='name';
        for(const [op,allowed] of [['reset',session],['append',session && type==='list']]){
          const option=[...operation.options].find(option=>option.value===op);
          option.disabled=option.hidden=!allowed;
          if(!allowed && operation.value===op)operation.value='overwrite';
        }
        source.disabled=source.closest('.workflow-data-source').hidden=!['overwrite','append'].includes(operation.value);
        constant.closest('label').hidden=operation.value!=='set';
        source.updateReferenceTypes(type);updatePicker();
      };
      const entry={row,read(draft){
        const session=scope.value==='conversation', op=operation.value, id=(session?target.value:name.value).trim();
        const index=rows.indexOf(entry);
        if(!draft && (!/^[A-Za-z_][A-Za-z_0-9]{0,39}$/.test(id) || session && !declared.some(spec=>spec.name===id)))
          throw Object.assign(Error('请选择有效的目标变量。'),{field:session?target:name});
        if(!draft && ['overwrite','append'].includes(op) && ((!source.value && !(wired && index===0 && op==='overwrite')) || source.getAttribute('aria-invalid')==='true'))
          throw Object.assign(Error('请选择类型匹配的上游变量。'),{field:source});
        let fixed;
        if(!draft && op==='set'){
          fixed=jsonField(constant);
          try{validateValue({name:id,type:selectedType()},fixed);}
          catch(error){throw Object.assign(error,{field:constant});}
        }
        return {name:id,value_type:selectedType(),scope:scope.value,operation:op,
          ...(['overwrite','append'].includes(op) && source.value?{source:source.value}:{}),
          ...(op==='set'?(draft?{valueRaw:constant.value}:{value:fixed}):{})};
      }};
      rows.push(entry);
      for(const control of [scope,kind,target,operation])control.addEventListener('input',syncRow);
      syncRow();sync();
    }
    for(const item of cfg.assignments || (cfg.name?[wired?{...cfg,source:''}:cfg]:[]))append(item);
    sync();
    return draft=>{
      if(!draft && !rows.length)throw Object.assign(Error('请添加一条赋值规则。'),{field:add});
      const assignments=rows.map(entry=>entry.read(draft));
      if(!draft && new Set(assignments.map(item=>item.name)).size!==rows.length)throw Object.assign(Error('目标变量需要唯一名称。'),{field:add});
      return {assignments};
    };
  }
  function aggregateGroupEditor(host,initial,refs,defaultType) {
    const groups=[], kinds={...valueTypes,file:types.file,file_list:types.file_list};
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const list=text(host,'div','','workflow-data-rows');
    const add=knowledgeButton(host,'添加聚合组',()=>append().focus());
    const sync=()=>{
      add.disabled=groups.length>=8;
      groups.forEach(({row},index)=>row.dataset.configKey='groups.'+index);
    };
    function append(spec,notify=true) {
      let index=1;
      while(groups.some(item=>item.name.value==='Group'+index))index++;
      const row=text(list,'section','','workflow-data-rule');
      const name=control(row,'分组输出名','input',spec?.name ?? 'Group'+index);name.maxLength=40;
      const type=control(row,'分组类型','select',spec?.type || defaultType(),kinds);
      const entries=[], sourceList=text(row,'div','','workflow-data-group-sources');
      const controls=text(row,'div','','workflow-data-group-actions');
      const addSource=knowledgeButton(controls,'添加分组变量',()=>appendSource().focus());
      const remove=knowledgeButton(controls,'移除分组',()=>{groups.splice(groups.indexOf(group),1);row.remove();sync();changed();});
      remove.ariaLabel='移除聚合组';
      function appendSource(ref='',notify=true) {
        const slot=text(sourceList,'div','','workflow-data-group-slot');
        const {field,update}=dataSource(slot,'分组来源',refs,ref,type.value,'选择同类型变量');
        const refresh=()=>{field.updateReferenceTypes(type.value);update();};
        const entry={field,refresh};entries.push(entry);refresh();
        const remove=knowledgeButton(slot,'×',()=>{entries.splice(entries.indexOf(entry),1);slot.remove();addSource.disabled=false;changed();});
        remove.ariaLabel='移除分组变量';addSource.disabled=entries.length>=12;
        if(notify)changed();
        return field;
      }
      type.addEventListener('input',()=>entries.forEach(entry=>entry.refresh()));
      for(const ref of spec?.sources || [])appendSource(ref,false);
      const group={row,name,type,entries};groups.push(group);sync();if(notify)changed();
      return name;
    }
    for(const item of initial)append(item,false);
    return {enable(refs){if(!groups.length)append({sources:refs});},read(draft){
      if(!draft && !groups.length)throw Object.assign(Error('请添加一个聚合组。'),{field:add});
      const names=new Set();
      return groups.map(({name,type,entries})=>{
        const id=name.value.trim(), sources=entries.map(entry=>entry.field.value);
        if(!draft){
          if(!/^[A-Za-z_][A-Za-z_0-9]{0,39}$/.test(id) || ['value','__proto__','prototype','constructor'].includes(id) || names.has(id))
            throw Object.assign(Error('分组需要唯一的输出名，value 为保留名称。'),{field:name});
          const invalid=entries.find(({field})=>!field.value || field.getAttribute('aria-invalid')==='true');
          if(!sources.length || invalid || new Set(sources).size!==sources.length)
            throw Object.assign(Error('请选择不同且类型匹配的分组来源。'),{field:invalid?.field || name});
        }
        names.add(id);return {name:id,type:type.value,sources};
      });
    }};
  }
  function repeatStarter(kind) {
    const loop=kind==='loop', item=loop?'state':'item', counter=loop?'round':'index';
    const node=(id,type,label,x,config)=>({id,position:{x,y:40},data:{type,label,config}});
    return {body:{version:2,nodes:[node('entry','input','局部输入',30,{fields:[{name:item,type:loop?'object':'text',required:true},
      {name:counter,type:'number',required:true}]}),node('result','output','子流程输出',510,{format:'json',fields:[
        {name:'result',type:'any',required:true,source:'entry.'+item}]})],edges:[{source:'entry',target:'result',condition:'always'}]},result_field:'result'};
  }
  function repeatBodyDialog(kind,initial,accept) {
    const body=structuredClone(initial), dialog=element('dialog','plugin-dialog workflow-repeat-dialog');
    const actions=text(dialog,'div','','actions');
    text(actions,'h3',label(kind)+'子流程');
    const close=knowledgeButton(actions,'关闭',()=>dialog.close());
    close.setAttribute('aria-label','关闭子流程编辑器');
    const layout=text(dialog,'div','','workflow-repeat-layout');
    const aside=text(layout,'aside',''), work=text(layout,'section','');
    const status=text(dialog,'p','','hint');status.role='status';
    const footer=text(dialog,'div','','actions');
    const apply=knowledgeButton(footer,'应用子流程',()=>{if(saveCurrent()){accept(body);dialog.close();}});
    const nodeTypes={code:'代码执行',template:'模板转换',branch:'条件分支',assign:'变量赋值',list:'列表操作',aggregate:'变量聚合器'};
    let current=body.nodes[0].id, read;
    function saveCurrent() {
      if(!read)return true;
      try {
        body.nodes.find(node=>node.id===current).data.config=read(false);status.textContent='';return true;
      } catch(error) {status.textContent=error.message;error.field?.focus();return false;}
    }
    function show(id) {
      if(id!==current && !saveCurrent())return;
      current=id;render();
    }
    function render() {
      aside.replaceChildren();work.replaceChildren();apply.disabled=false;
      for(const node of body.nodes) {
        const button=knowledgeButton(aside,node.data.label,()=>show(node.id));
        button.className='workflow-repeat-child';button.dataset.child=node.id;
        button.setAttribute('aria-pressed',String(current===node.id));
      }
      const add=control(aside,'添加子节点','select','',{'':'选择节点类型',...nodeTypes});
      add.onchange=()=>{
        if(!add.value || body.nodes.length>=8 || !saveCurrent())return;
        const id='child-'+crypto.randomUUID().slice(0,8), target=body.nodes.find(node=>node.data.type==='output');
        const entry=body.nodes.find(node=>node.data.type==='input');
        const before=body.edges.filter(edge=>edge.target===target.id);
        const data={type:add.value,label:nodeTypes[add.value],config:defaults(add.value)};
        body.nodes.splice(body.nodes.indexOf(target),0,{id,position:{x:200,y:40},data});
        if(before.length===1){
          const edge=before[0];
          body.edges=body.edges.filter(item=>item!==edge);
          body.edges.push({...edge,target:id,input:'value'},{source:id,target:target.id,condition:'always',
            ...(data.type==='branch'?{output:data.config.cases[0].id}:{})});
        } else body.edges.push({source:entry.id,target:id,condition:'always'});
        current=id;render();
      };
      add.disabled=body.nodes.length>=8;
      const node=body.nodes.find(item=>item.id===current);
      const kindOfNode=node.data.type;
      text(work,'h4',node.data.label);
      const form=text(work,'form','');form.onsubmit=event=>event.preventDefault();
      if(kindOfNode==='input'){
        const item=node.data.config.fields.find(field=>field.name===(kind==='iteration'?'item':'state')) || node.data.config.fields[0];
        const type=control(form,'局部输入类型','select',item.type,kind==='loop'?{object:'对象',...valueTypes}:valueTypes);
        read=()=>({...node.data.config,fields:node.data.config.fields.map(field=>field.name===item.name?{...field,type:type.value}:field)});
      } else {
        const configure=(next)=>{node.data.config=next;render();return true;};
        read=settings(form,node,body,node.data.config,{structure:configure});
      }
      text(work,'h4','子流程连线');
      for(const [index,edge] of body.edges.entries()){
        if(edge.source!==current && edge.target!==current)continue;
        const title=id=>body.nodes.find(item=>item.id===id)?.data.label || id;
        const row=text(work,'div','','workflow-repeat-wire');
        text(row,'span',title(edge.source)+' → '+title(edge.target)+(edge.output?' · '+edge.output:''));
        knowledgeButton(row,'移除',()=>{if(saveCurrent()){body.edges.splice(index,1);render();}});
      }
      if(kindOfNode!=='output'){
        const wire=text(work,'div','','workflow-repeat-wire');
        const port=control(wire,'出口','select','value',Object.fromEntries(ports(node,true).map(port=>[port.id,port.label])));
        const next=control(wire,'连接到','select','',{'':'选择下游',...Object.fromEntries(body.nodes.filter(item=>item.id!==current && item.data.type!=='input').map(item=>[item.id,item.data.label]))});
        knowledgeButton(wire,'连线',()=>{
          if(!next.value || body.edges.length>=16 || !saveCurrent())return;
          if(!body.edges.some(edge=>edge.source===current && edge.target===next.value && (edge.output || 'value')===port.value))
            body.edges.push({source:current,target:next.value,output:port.value,condition:'always'});
          render();
        });
      }
      if(!['input','output'].includes(kindOfNode))knowledgeButton(work,'删除子节点',()=>{
        body.nodes=body.nodes.filter(node=>node.id!==current);body.edges=body.edges.filter(edge=>edge.source!==current && edge.target!==current);
        current=body.nodes[0].id;render();
      });
    }
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);render();dialog.showModal();
  }
  function repeatSettings(host,node,graph,cfg,refs,importBody) {
    const kind=node.data.type, iteration=kind==='iteration';
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const hasLegacyExpression=Object.hasOwn(cfg,'expression');
    const wired=graph.edges.some(edge=>edge.target===node.id && edge.input==='source');
    const recognized=body=>Array.isArray(body?.nodes) && Array.isArray(body.edges) &&
      ['input','output'].every(kind=>body.nodes.some(node=>node?.data?.type===kind));
    let body=recognized(cfg.body)?cfg.body:null;
    let resultField=cfg.result_field || '', breakField=cfg.break_field || '', named=!iteration && Array.isArray(cfg.variables), importCount=0;
    const main=text(host,'div','','workflow-repeat-settings');
    const sourceSection=text(main,'section','');
    reviewHeading(sourceSection,iteration?'输入列表':'初始状态');
    const input=dataSource(sourceSection,'上游变量',refs,cfg.source,iteration?'list':null,wired?'沿用已连接的输入':'选择上游变量');
    input.field.dataset.configKey='source';input.update();
    const advanced=text(host,'details','','workflow-repeat-advanced');text(advanced,'summary','处理方式与子流程导入');
    advanced.open=hasLegacyExpression;
    const mode=control(advanced,'处理方式','select',hasLegacyExpression?'expression':'body',{body:'子流程',expression:'受限表达式'});
    const childMode=()=>mode.value==='body';
    const expression=control(advanced,iteration?'逐项计算':'更新状态','textarea',cfg.expression ?? (iteration?'item':'state'));
    expression.dataset.configKey='expression';
    const formula=iteration?null:control(advanced,'停止条件（布尔值）','textarea',cfg.until || '');
    if(formula)formula.dataset.configKey='until';
    const file=control(advanced,'导入子流程 JSON','input','');file.type='file';file.accept='.json,application/json';file.dataset.configKey='body';
    const info=text(advanced,'p','','hint');info.role='status';
    const bodySection=text(main,'section','');reviewHeading(bodySection,'子流程');
    const edit=knowledgeButton(bodySection,'编辑子流程',()=>{
      if(!body){const starter=repeatStarter(kind);body=starter.body;resultField=starter.result_field;}
      repeatBodyDialog(kind,body,next=>{body=next;update();changed();edit.focus();});
    });
    edit.dataset.repeatEdit='';
    const size=text(bodySection,'small','','hint');
    const result=control(bodySection,'输出变量','select',resultField);
    const leave=iteration?null:control(bodySection,'退出标记','select',cfg.break_field || '');
    if(leave){leave.dataset.configKey='break_field';leave.oninput=()=>{breakField=leave.value;};}
    const variablePanel=iteration?null:text(main,'section',''), conditionsPanel=iteration?null:text(main,'section','');
    const initType=iteration?null:control(advanced,'状态来源','select',named?'named':'source',{named:'循环变量',source:'单个上游变量'});
    const variableRows=[], conditionRows=[];
    let refreshConditions=()=>{};
    if(!iteration){
      reviewHeading(variablePanel,'循环变量');
      editableRows(variablePanel,'循环变量',configRows(cfg.variables),(row,item)=>{
        const name=control(row,'变量名','input',item.name), type=control(row,'类型','select',item.type,valueTypes);
        const initialization=control(row,'初始值来源','select',Object.hasOwn(item,'source')?'source':'value',{value:'固定值',source:'上游变量'});
        const constant=control(row,'初始值（JSON）','input',item.valueRaw ?? (Object.hasOwn(item,'value')?JSON.stringify(item.value):''));
        const picker=dataSource(row,'初始变量',refs,item.source,type.value);
        const render=()=>{
          constant.closest('label').hidden=initialization.value==='source';picker.field.closest('.workflow-data-source').hidden=initialization.value!=='source';
          picker.field.updateReferenceTypes(type.value);picker.update();
        };
        initialization.addEventListener('input',render);type.addEventListener('input',render);render();
        return draft=>{
          if(initialization.value==='source')return {name:name.value.trim(),type:type.value,source:picker.field.value};
          if(draft)return {name:name.value.trim(),type:type.value,valueRaw:constant.value};
          const value=jsonField(constant);try{validateValue({name:'初始值',type:type.value},value);}catch(error){throw Object.assign(error,{field:constant});}
          return {name:name.value.trim(),type:type.value,value};
        };
      },()=>({name:'',type:'text',value:''}),8,variableRows,item=>item.name || '循环变量');
      reviewHeading(conditionsPanel,'循环终止条件');
      const localChoices=()=>[{ref:'local.round',type:'number',label:'循环 · 已完成轮数'},
        ...variableRows[0](true).filter(item=>item.name).map(item=>({ref:'local.'+item.name,type:item.type,label:'循环 · '+item.name})),...refs];
      const listeners=new Set();
      refreshConditions=()=>listeners.forEach(update=>update());
      editableRows(conditionsPanel,'条件',configRows(cfg.conditions),(row,item)=>{
        const source=control(row,'条件变量','select',item.source), operation=control(row,'运算符','select',item.operation || 'equals',branchOps);
        const compare=control(row,'比较值（JSON）','input',item.matchRaw ?? (item.compare_ref?'{{'+item.compare_ref+'}}':
          Object.hasOwn(item,'match')?JSON.stringify(item.match):''));
        const update=()=>{
          const previous=source.value || item.source, choices=localChoices();
          source.replaceChildren(new Option('选择变量',''),...choices.map(item=>new Option(item.label,item.ref)));
          if(previous && !choices.some(item=>item.ref===previous))source.add(new Option('失效变量 · '+previous,previous));
          source.value=previous || '';compare.closest('label').hidden=branchNoValue.includes(operation.value);
        };
        listeners.add(update);operation.addEventListener('input',update);update();
        return draft=>{
          const rule={source:source.value,operation:operation.value};
          if(!draft && !localChoices().some(item=>item.ref===source.value))throw Object.assign(Error('请选择循环条件变量。'),{field:source});
          if(branchNoValue.includes(operation.value))return rule;
          if(draft)return {...rule,matchRaw:compare.value};
          const ref=compare.value.trim().match(/^\{\{\s*([\w-]+\.[\w-]+)\s*\}\}$/)?.[1];
          return ref?{...rule,compare_ref:ref}:{...rule,match:jsonField(compare)};
        };
      },()=>({source:'local.round',operation:'gte',match:1}),8,conditionRows,item=>branchSummary(item));
      conditionRows.logic=control(conditionsPanel,'组合条件','select',cfg.logic || 'and',{and:'全部满足',or:'任一满足'});
      variablePanel.addEventListener('input',refreshConditions);
    }
    const run=text(main,'section','');
    const limit=control(run,iteration?'最大项数':'最大循环次数','input',cfg.limit ?? (iteration?20:10));
    limit.type='number';limit.min=1;limit.max=50;limit.dataset.configKey='limit';
    const range=control(run,'','input',limit.value);range.type='range';range.min=1;range.max=50;range.ariaLabel=limit.parentElement.firstChild.textContent;
    range.value=limit.value;range.oninput=()=>{limit.value=range.value;};limit.oninput=()=>{range.value=limit.value;};
    const limitRow=text(iteration?advanced:run,'div','','workflow-repeat-limit');
    limitRow.append(limit.parentElement,range.parentElement);
    const parallel=iteration?checkbox(run,'并行模式',(cfg.parallel || 1)>1):null;
    const concurrency=iteration?control(run,'并发项数','input',Math.max(2,cfg.parallel || 2)):null;
    if(concurrency){concurrency.type='number';concurrency.min=2;concurrency.max=10;concurrency.dataset.configKey='parallel';}
    const errors=iteration?control(run,'单项失败时','select',cfg.on_error || 'stop',{stop:'错误时终止',null:'保留空结果',skip:'移除失败结果'}):null;
    if(errors)errors.dataset.configKey='on_error';
    const flatten=iteration?checkbox(run,'扁平化输出',cfg.flatten ?? false):null;
    if(!iteration)main.append(bodySection);
    const selection=(field,options,selected)=>{
      field.replaceChildren(new Option('整个子流程结果',''),...options.map(item=>new Option(item.name+' · '+(types[item.type] || item.type),item.name)));
      if(selected && !options.some(item=>item.name===selected))field.add(new Option('失效字段 · '+selected,selected));
      field.value=selected || '';
    };
    result.oninput=()=>{resultField=result.value;};
    const update=()=>{
      const child=childMode(), output=body?.nodes?.find(item=>item.data.type==='output')?.data.config;
      const fields=configRows(output?.fields).filter(item=>item.required);
      selection(result,fields,resultField);
      if(leave){selection(leave,fields.filter(field=>field.type==='boolean'),breakField);leave.options[0].textContent='无需退出标记';}
      size.textContent=body?`${body.nodes.length} 个节点 · ${body.edges.length} 条连线`:'尚未设置子流程';
      expression.closest('label').hidden=child;bodySection.hidden=file.closest('label').hidden=!child;
      if(leave){
        named=child && initType.value==='named';
        initType.closest('label').hidden=!child;sourceSection.hidden=named;formula.closest('label').hidden=named;
        variablePanel.hidden=conditionsPanel.hidden=!named;
      }
      if(parallel){
        parallel.closest('label').hidden=flatten.closest('label').hidden=!child;concurrency.closest('label').hidden=!child || !parallel.checked;
        errors.querySelector('[value=null]').disabled=!child;
        if(!child && errors.value==='null')errors.value='stop';
      }
    };
    file.onchange=async()=>{
      const upload=file.files[0];file.value='';if(!upload)return;
      const index=++importCount;
      try {
        if(upload.size>64*1024)throw Error('子流程文件超过 64 KiB');
        const parsed=importBody(JSON.parse(await upload.text()));
        if(!file.isConnected || index!==importCount)return;
        if(!recognized(parsed))throw Error('子流程需包含局部输入和一个输出');
        const upgraded=window.WorkflowNodeUpgrade.upgradeBody({body:parsed});
        body=upgraded.body;resultField=upgraded.result_field || '';
        if(initType && !body.nodes.some(item=>item.data.type==='input' && item.data.config.fields?.some(field=>field.name==='state' && field.type==='object')))
          initType.value='source';
        info.textContent='已载入子流程';update();changed();
      } catch(error){if(file.isConnected && index===importCount)info.textContent='导入失败 · '+error.message;}
    };
    mode.addEventListener('input',update);parallel?.addEventListener('input',update);initType?.addEventListener('input',update);
    update();
    return draft=>{
      if(!draft && (!limit.value || Number(limit.value)<1 || Number(limit.value)>50))throw Object.assign(Error('请填写 1 至 50 的次数上限。'),{field:limit});
      if(!draft && childMode() && !body)throw Object.assign(Error('请选择子流程文件，或打开子流程编辑器添加节点。'),{field:edit});
      const variables=named?variableRows[0](draft):undefined;
      return {limit:Number(limit.value),...(iteration?{on_error:errors.value}:{}),
        ...(named?{variables,conditions:conditionRows[0](draft),logic:conditionRows.logic.value}:{source:input.field.value}),
        ...(childMode()?{body:body || null,...(resultField?{result_field:resultField}:{}),...(leave?.value?{break_field:leave.value}:{}),
          ...(iteration?{parallel:parallel.checked?Number(concurrency.value):1,flatten:flatten.checked}:{})}:{expression:expression.value.trim()}),
        ...(!named && formula && (formula.value.trim() || !childMode())?{until:formula.value.trim()}:{})};
    };
  }
  function outputSettings(host,graph,node,cfg,refs) {
    const next=checkbox(host,'输出后继续执行',cfg.continue_flow);
    next.dataset.configKey='continue_flow';
    const rows=[], changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const title=reviewHeading(host,'输出变量',()=>append({name:'',type:'text',required:false}).name.focus(),'添加输出变量');
    const heading=title.querySelector('h4'), add=title.querySelector('button');
    text(heading,'span',' *','workflow-required');
    const list=text(host,'div','','workflow-review-rows');
    let dragging;
    function sync(){
      add.disabled=rows.length>=12;
      list.replaceChildren(...rows.map(item=>item.row));
      changed();
    }
    function append(initial,notify=true){
      const item={...initial}, row=text(list,'div','','workflow-review-row');
      const name=element('input');name.value=item.name;name.placeholder='变量名';name.ariaLabel='输出变量名';name.maxLength=40;name.dataset.configKey='fields';
      row.append(name);
      const anchor=knowledgeButton(row,'');anchor.className='workflow-review-value';anchor.ariaLabel='选择输出变量来源';
      const describe=()=>{
        const found=refs.find(ref=>ref.ref===item.source);
        const wire=graph.edges.find(edge=>edge.target===node.id && edge.input===initial.name);
        const prior=wire && graph.nodes.find(node=>node.id===wire.source);
        anchor.replaceChildren();
        if(found){
          const [label, field]=found.label.split(' · ');
          const chip=text(anchor,'span','');
          chip.append(label+' / ');text(chip,'b','{x} '+field);
          chip.append(' '+({text:'String',object:'Object',list:'Array',number:'Number',boolean:'Boolean'}[found.type] || types[found.type] || 'JSON'));
          anchor.title=found.label;
        }else if(item.template!==undefined){anchor.textContent='编辑生成文本';anchor.title=item.template;}
        else anchor.textContent=item.source?'失效引用 · '+item.source:prior?prior.data.label+' / '+edgeField(prior,wire):'{x}  设置变量值';
      };
      describe();
      const picker=referencePopup(row,anchor,refs,ref=>{
        item.source=ref.ref;item.type=ref.type;delete item.template;editTemplate?.remove();describe();changed();
      });
      const editTemplate=item.template===undefined?null:knowledgeButton(picker,'编辑生成文本',()=>{
        picker.hidePopover();
        const dialog=element('dialog','workflow-knowledge-dialog workflow-transform-dialog');
        dialog.setAttribute('aria-label','编辑生成文本');text(dialog,'h3','生成文本');
        const editor=element('textarea');editor.value=item.template;editor.rows=8;editor.maxLength=4000;dialog.append(editor);
        knowledgeButton(dialog,'完成',()=>{item.template=editor.value;describe();changed();dialog.close();});
        dialog.onclose=()=>{dialog.remove();anchor.focus();};document.body.append(dialog);dialog.showModal();
      });
      const remove=knowledgeButton(row,'',()=>{rows.splice(rows.indexOf(model),1);sync();});
      remove.ariaLabel='删除输出变量';remove.className='workflow-review-delete';
      const handle=knowledgeButton(row,'⋮⋮');handle.className='workflow-review-grip';handle.ariaLabel='拖动排序，或使用方向键';handle.draggable=true;
      const model={row,name,read:()=>({...item,name:name.value.trim()})};
      const move=index=>{
        const from=rows.indexOf(model);
        if(index<0 || index>=rows.length || index===from)return;
        rows.splice(from,1);rows.splice(index,0,model);sync();handle.focus();
      };
      handle.ondragstart=event=>{dragging=model;event.dataTransfer.setData('text/plain',name.value);};
      handle.ondragend=()=>{dragging=null;};
      row.ondragover=event=>{if(dragging)event.preventDefault();};
      row.ondrop=event=>{
        if(!dragging || dragging===model)return;
        event.preventDefault();const target=rows.indexOf(model);
        rows.splice(rows.indexOf(dragging),1);rows.splice(target,0,dragging);sync();
      };
      handle.onkeydown=event=>{
        if(!['ArrowUp','ArrowDown'].includes(event.key))return;
        event.preventDefault();move(rows.indexOf(model)+(event.key==='ArrowUp'?-1:1));
      };
      rows.push(model);add.disabled=rows.length>=12;if(notify)changed();return model;
    }
    cfg.fields.forEach(item=>append(item,false));
    return draft=>{
      const fields=rows.map(item=>item.read());
      if(!draft){
        if(!fields.length)throw Object.assign(Error('请添加至少一个输出变量'),{field:add});
        const used=new Set();
        for(const [index,item] of fields.entries()){
          if(!/^[A-Za-z_][\w]{0,39}$/.test(item.name) || used.has(item.name) || ['__proto__','constructor','prototype'].includes(item.name))
            throw Object.assign(Error('输出变量名需要唯一且有效'),{field:rows[index].name});
          used.add(item.name);
          if(item.template===undefined && !item.source && !graph.edges.some(edge=>edge.target===node.id && edge.input===item.name) &&
            !cfg.fields.some(old=>old.name===item.name && !Object.hasOwn(old,'source')))
            throw Object.assign(Error('请选择上游变量'),{field:rows[index].row.querySelector('.workflow-review-value')});
        }
      }
      return {format:'json',fields,...(next.checked?{continue_flow:true}:{})};
    };
  }
  function humanSettings(host,cfg,refs,structure) {
    const changed=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    let channel=cfg.channel || '';
    const contact=text(host,'section','','workflow-review-section');
    const addChannel=knowledgeButton(reviewHeading(contact,'提交方式'),'＋');
    addChannel.ariaLabel='添加提交方式';
    const method=knowledgePopup(contact,addChannel);
    const channelRow=text(contact,'div','','workflow-review-contact');
    const syncChannel=()=>{
      channelRow.replaceChildren();
      channelRow.classList.toggle('empty',!channel);
      text(channelRow,'span',channel?'Web 应用 · 由运行所有者提交':'未添加提交方式，无法触发操作。');
      if(channel){
        const remove=knowledgeButton(channelRow,'×',()=>{channel='';syncChannel();changed();});
        remove.ariaLabel='移除提交方式';
      }
    };
    knowledgeButton(method,'Web 应用',()=>{channel='webapp';syncChannel();method.hidePopover();changed();});
    syncChannel();
    const body=text(host,'section','','workflow-review-section');
    const bar=reviewHeading(body,'表单内容');
    const formText=element('textarea');formText.value=cfg.prompt;formText.placeholder='在此输入内容';formText.ariaLabel='表单内容';
    formText.dataset.configKey='prompt';formText.maxLength=4000;formText.rows=5;
    const preview=knowledgeButton(bar,'◉ 预览');const sample=knowledgePopup(body,preview);
    const previewForm=text(sample,'div','');
    sample.addEventListener('beforetoggle',event=>{
      if(event.newState!=='open')return;
      previewForm.replaceChildren();window.WorkflowCanvasUI.markdown(previewForm,formText.value || '暂无表单内容');
      for(const field of readFields[0](true))text(previewForm,'p',field.label || field.name || '输入字段');
      for(const row of actions)text(previewForm,'span',row.label.value);
    });
    const addRef=knowledgeButton(bar,'{x}');addRef.ariaLabel='插入表单变量';
    referencePopup(body,addRef,refs,ref=>{
      formText.setRangeText('{{'+ref.ref+'}}',formText.selectionStart,formText.selectionEnd,'end');changed();
    });
    const copy=knowledgeButton(bar,'▣',async()=>{
      try{await navigator.clipboard.writeText(formText.value);copy.title='已复制';}
      catch(_){formText.focus();formText.select();}
    });copy.ariaLabel='复制表单内容';
    const expand=knowledgeButton(bar,'⤢',()=>{
      const dialog=element('dialog','workflow-knowledge-dialog');
      dialog.setAttribute('aria-label','展开编辑表单内容');
      text(dialog,'h3','表单内容');
      const editor=element('textarea');editor.value=formText.value;editor.rows=12;editor.maxLength=4000;editor.ariaLabel='表单内容';
      dialog.append(editor);knowledgeButton(dialog,'完成',()=>{formText.value=editor.value;changed();dialog.close();});
      dialog.onclose=()=>{dialog.remove();expand.focus();};document.body.append(dialog);dialog.showModal();
    });expand.ariaLabel='展开编辑表单内容';
    body.append(formText);
    const readFields=[];
    const fields=text(body,'details','','workflow-review-fields');text(fields,'summary','表单字段');
    fields.hidden=!cfg.fields.length;
    const showFields=knowledgeButton(bar,'⊞',()=>{fields.hidden=false;fields.open=!fields.open;});
    showFields.ariaLabel='配置表单字段';
    editableRows(fields,'字段',cfg.fields,(row,item)=>{
      const name=control(row,'变量名','input',item.name);name.dataset.configKey='fields';
      const label=control(row,'显示名称','input',item.label);
      const description=control(row,'说明','input',item.description);
      const type=control(row,'类型','select',item.type || 'text',valueTypes);
      const required=checkbox(row,'必填',item.required);
      const initial=control(row,'默认值（JSON）','input',item.defaultRaw ?? (Object.hasOwn(item,'default')?JSON.stringify(item.default):''));
      initial.dataset.configKey='default';
      return draft=>({name:name.value.trim(),label:label.value.trim(),type:type.value,required:required.checked,
        ...(description.value?{description:description.value}:{}),
        ...(initial.value.trim()?(draft?{defaultRaw:initial.value}:{default:jsonField(initial)}):{})});
    },()=>({name:'',type:'text',required:true}),12,readFields,item=>item.label || item.name || '输入字段');
    const actionSection=text(host,'section','','workflow-review-section');
    const actions=[];
    const actionList=element('div','workflow-review-rows');
    const empty=text(actionSection,'p','点击 “＋” 按钮添加用户操作','workflow-review-contact empty');
    const actionBar=reviewHeading(actionSection,'用户操作',()=>{
      let index=actions.length+1;
      while(actions.some(row=>row.id.value==='action_'+index))index++;
      syncChannel();
      const model=append({id:'action_'+index,label:'Button Text '+index,style:'default'});
      updateActions();structure(read(true),'已添加用户操作',items=>[...items,{id:model.id.value,label:model.label.value,style:model.style}]);
    },'添加用户操作');
    actionSection.prepend(actionBar);actionSection.append(actionList);
    const addAction=actionBar.querySelector('button');
    function updateActions(){empty.hidden=Boolean(actions.length);addAction.disabled=actions.length>=8;}
    function append(item){
      const row=text(actionList,'div','','workflow-review-row');
      const input=(caption,value)=>{
        const field=element('input');field.value=value;field.ariaLabel=caption;field.dataset.configKey='actions';row.append(field);return field;
      };
      const model={id:input('操作 ID',item.id),label:input('按钮文本',item.label),style:item.style};
      model.id.maxLength=40;model.label.maxLength=80;
      const appearance=knowledgeButton(row,'Aa');appearance.ariaLabel='按钮样式';
      const styles=knowledgePopup(row,appearance);styles.classList.add('workflow-review-styles');
      text(styles,'strong','按钮样式');
      const buttons=text(styles,'div','');
      for(const style of ['primary','default','outline','ghost']){
        const option=knowledgeButton(buttons,model.label.value,()=>{
          model.style=style;
          for(const button of buttons.children)button.setAttribute('aria-pressed',String(button===option));
          styles.hidePopover();changed();
        });
        option.className='workflow-response-button '+style;
        option.ariaLabel={primary:'主按钮',default:'默认按钮',outline:'描边按钮',ghost:'文字按钮'}[style];
        option.setAttribute('aria-pressed',String(style===model.style));
        model.label.addEventListener('input',()=>{option.textContent=model.label.value;});
      }
      const remove=knowledgeButton(row,'',()=>{
        const index=actions.indexOf(model);
        actions.splice(index,1);
        if(!structure(read(true),'已删除用户操作',items=>items.filter((_,position)=>position!==index)))actions.splice(index,0,model);
      });
      remove.ariaLabel='删除用户操作';remove.className='workflow-review-delete';actions.push(model);return model;
    }
    configRows(cfg.actions).forEach(append);updateActions();
    const timeout=text(host,'section','','workflow-review-section');
    const timeBar=reviewHeading(timeout,'超时设置');
    const scale={day:86400,hour:3600,second:1}, value=Number(cfg.wait_seconds) || 300;
    let unit=value%scale.day===0?'day':value%scale.hour===0?'hour':'second';
    const amount=element('input');amount.type='number';amount.min=1;amount.step=1;amount.value=value/scale[unit];
    amount.ariaLabel='等待时长';amount.dataset.configKey='wait_seconds';timeBar.append(amount);
    const units=text(timeBar,'div','','workflow-review-units');
    for(const [id,label] of Object.entries({day:'日',hour:'小时',...(unit==='second'?{second:'秒'}:{})})){
      const button=knowledgeButton(units,label,()=>{
        unit=id;for(const choice of units.children)choice.setAttribute('aria-pressed',String(choice===button));changed();
      });
      button.setAttribute('aria-pressed',String(id===unit));
    }
    function read(draft){
      const fieldValues=readFields[0](draft);
      const wait_seconds=Number(amount.value)*scale[unit];
      const specs=actions.map(row=>({id:row.id.value.trim(),label:row.label.value.trim(),style:row.style}));
      const prompt=formText.value.trim();
      const fail=(field,message)=>{throw Object.assign(Error(message),{field});};
      if(!draft){
        validateFields(fieldValues,fields,'human');
        if(!prompt)fail(formText,'请填写表单内容');
        if(!Number.isInteger(wait_seconds) || wait_seconds<5 || wait_seconds>604800)fail(amount,'请设置有效的等待时长');
        if(!channel)fail(addChannel,'请添加提交方式');
        if(!specs.length)fail(addAction,'请添加至少一个用户操作');
        const ids=new Set(['value','timeout','__action_id','__action_value','__rendered_content',...fieldValues.map(item=>item.name)]);
        for(const [index,item] of specs.entries()){
          if(!/^[A-Za-z_][\w-]{0,39}$/.test(item.id) || ids.has(item.id) || !item.label)
            fail(actions[index].id,'操作 ID 必须唯一，并且按钮文本不能为空');
          ids.add(item.id);
        }
      }
      return {prompt,fields:fieldValues,wait_seconds,actions:specs,channel,...(cfg.dialog?{dialog:cfg.dialog}:{})};
    }
    return read;
  }

  function requestSection(host,title) {
    const section=text(host,'section','','workflow-request-section');
    reviewHeading(section,title);
    return section;
  }
  function requestDialog(title, action, draw, anchor) {
    const dialog=element('dialog','workflow-knowledge-dialog workflow-request-dialog');
    dialog.setAttribute('aria-label',title);
    text(dialog,'h3',title);
    const form=text(dialog,'form');form.method='dialog';
    const read=draw(form), message=text(form,'p','','hint');
    message.role='alert';
    const buttons=text(form,'div','','actions');
    knowledgeButton(buttons,'取消',()=>dialog.close());
    const submit=text(buttons,'button',action);submit.type='submit';
    form.onsubmit=event=>{
      event.preventDefault();
      try{read();dialog.close();}catch(error){message.textContent=error.message;}
    };
    document.body.append(dialog);
    dialog.onclose=()=>{dialog.remove();if(anchor?.isConnected)anchor.focus();};
    dialog.showModal();
  }
  function extractSettings(host,node,graph,cfg,refs,models) {
    const wired=graph.edges.some(edge=>edge.target===node.id && edge.input==='source');
    const model=requestSection(host,'模型');
    const strategy=control(model,'提取方式','select',cfg.strategy || 'json',{model:'模型提取',json:'JSON 解析'});
    strategy.dataset.configKey='strategy';
    const modelArea=text(model,'div');
    const disclosure=text(modelArea,'div','','workflow-llm-parameters');
    disclosure.setAttribute('popover','auto');
    const parameters=text(disclosure,'div','','workflow-llm-parameter-body');
    const binding=modelSettings(modelArea,parameters,null,cfg,models,'提取模型');
    const picker=modelArea.querySelector('[data-config-key=model]');
    const input=requestSection(host,'输入变量');
    const source=dataSource(input,'来源文本',refs,wired && cfg.source_mode!=='variable'?'':cfg.source,'text',
      wired?'使用已连接的文本输入':'选择上游文本变量');
    source.field.dataset.configKey='source';source.field.required=!wired;source.update();
    const visual=requestSection(host,'视觉');
    const vision=checkbox(visual,'启用视觉',Boolean(cfg.vision));vision.dataset.configKey='vision';
    const filesArea=text(visual,'div');
    const file=dataSource(filesArea,'上游文件',refs.filter(item=>files(item.type)),cfg.vision?.source,null,'选择文件变量');
    file.field.dataset.configKey='vision.source';file.update();
    const detail=control(filesArea,'图像细节','select',cfg.vision?.detail || 'auto',{auto:'自动',low:'低',high:'高'});
    const visionHint=text(visual,'small','','hint');
    const declared=requestSection(host,'提取参数');
    const rows=text(declared,'div','','workflow-request-rows');rows.dataset.configKey='fields';
    const actions=text(declared,'div','','actions');
    const fields=configRows(cfg.fields).map(item=>({...item}));
    const change=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    function setField(index,spec) {
      const next=[...fields];next[index]=spec;
      validateFields(next,rows,'extract');
      fields.splice(index,1,spec);render();change();
    }
    function edit(index,anchor) {
      const item=fields[index] || {type:'text',required:true};
      requestDialog(fields[index]?'编辑参数':'添加参数','确认',form=>{
        const name=control(form,'变量名','input',item.name);name.required=true;name.maxLength=40;
        const label=control(form,'显示标签','input',item.label);label.maxLength=80;
        const type=control(form,'值类型','select',item.type,valueTypes);
        const desc=control(form,'说明','textarea',item.description);desc.maxLength=240;
        const required=checkbox(form,'必填',item.required);
        const initial=control(form,'默认值（JSON，可留空）','input',item.default===undefined?'':JSON.stringify(item.default));
        return ()=>setField(index,{name:name.value.trim(),label:label.value.trim(),type:type.value,required:required.checked,
          ...(desc.value.trim()?{description:desc.value.trim()}:{}),...(initial.value.trim()?{default:jsonField(initial)}:{})});
      },anchor);
    }
    const add=knowledgeButton(actions,'＋ 添加参数',()=>edit(fields.length,add));
    const importTool=knowledgeButton(actions,'从工具定义导入',()=>requestDialog('从工具定义导入','导入',form=>{
      const definition=control(form,'工具参数 JSON Schema','textarea','');definition.required=true;definition.rows=8;
      text(form,'p','粘贴工具定义或对象 Schema。支持文本、数值、布尔、对象和列表。','hint');
      return ()=>{
        const value=jsonField(definition), schema=value?.function?.parameters || value?.inputSchema || value?.parameters || value;
        const type={string:'text',number:'number',integer:'number',boolean:'boolean',object:'object',array:'list'};
        if(schema?.type!=='object' || !schema.properties || Array.isArray(schema.properties) ||
          typeof schema.properties!=='object' || (schema.required!==undefined && !Array.isArray(schema.required)))throw Error('需要包含 properties 的对象 Schema。');
        const imported=Object.entries(schema.properties).map(([name,item])=>{
          if(!item || !Object.hasOwn(type,item.type))throw Error('不支持的工具参数类型 · '+name);
          return {name,type:type[item.type],required:(schema.required || []).includes(name),
            ...(item.description?{description:String(item.description).slice(0,240)}:{}),
            ...(item.default!==undefined?{default:item.default}:{})};
        });
        if(!imported.length || fields.length+imported.length>12)throw Error('请导入 1 至 12 个参数，合计不得超过 12 个。');
        validateFields([...fields,...imported],rows,'extract');
        fields.push(...imported);render();change();
      };
    },importTool));
    function render(){
      rows.replaceChildren();
      if(!fields.length)text(rows,'p','添加需要返回的参数。','hint');
      fields.forEach((item,index)=>{
        const row=text(rows,'div','','workflow-request-field');
        const info=text(row,'div');
        text(info,'strong',item.name);text(info,'small',[types[item.type],item.required?'必填':'可选',item.description].filter(Boolean).join(' · '));
        const button=knowledgeButton(row,'编辑',()=>edit(index,button));button.ariaLabel='编辑参数 '+item.name;
        const remove=knowledgeButton(row,'×',()=>{fields.splice(index,1);render();change();});
        remove.ariaLabel='删除参数 '+item.name;
      });
      add.disabled=importTool.disabled=fields.length>=12;
    }
    render();
    const instructionArea=requestSection(host,'指令');
    const instruction=templateField(instructionArea,'提取指令',cfg.instruction,refs,false,true);
    instruction.rows=3;instruction.maxLength=1000;instruction.dataset.configKey='instruction';
    const advanced=text(host,'details','','workflow-classifier-details');
    text(advanced,'summary','高级设置');
    const modelOptions=text(advanced,'div');
    const inference=control(modelOptions,'推理方式','select',cfg.inference || 'prompt',{prompt:'提示词 JSON',tools:'原生工具调用'});
    inference.dataset.configKey='inference';
    const inferenceHint=text(modelOptions,'p','','hint');
    const memory=requestNumber(modelOptions,'会话记忆轮数',cfg.memory_turns || 0,0,5,'memory_turns');
    text(modelOptions,'p','0 表示关闭。流程对话按用户、会话和节点隔离。','hint');
    const diagnostics=checkbox(advanced,'公开提取状态与用量',cfg.diagnostics);
    diagnostics.dataset.configKey='diagnostics';
    const invalid=control(advanced,'参数校验失败', 'select',cfg.on_invalid || '',{'':'停止流程',report:'输出失败状态并继续'});
    invalid.dataset.configKey='on_invalid';
    const refresh=()=>{
      const active=strategy.value==='model', profile=models.items.find(item=>item.id===(picker.value || models.inherited));
      const caps=profile?.workflow_capabilities || [], tool=caps.includes('tool_calls');
      const visionSupported=caps.includes('image_url') || caps.includes('pdf_file');
      for(const area of [modelArea,visual,instructionArea,modelOptions])area.hidden=!active;
      filesArea.hidden=!vision.checked;file.field.required=active && vision.checked;
      detail.disabled=!caps.includes('image_url');
      visionHint.textContent=visionSupported?'文件需符合模型声明的类型与当前用户的资料权限。':'视觉需要支持图片或 PDF 的模型。';
      inference.options[1].disabled=!tool && inference.value!=='tools';
      inferenceHint.textContent=tool?'此模型可使用原生工具调用。':'原生工具调用需要模型声明 tool_calls 能力。';
      invalid.closest('label').hidden=!diagnostics.checked;
      return {active,tool,visionSupported};
    };
    host.addEventListener('input',refresh);refresh();
    return draft=>{
      const {active,tool,visionSupported}=refresh(), reserved=['__is_success','__reason','__usage'];
      if(!draft){
        if(!wired && !source.field.value)throw Object.assign(Error('请选择来源文本。'),{field:source.field});
        if(active && !fields.length)throw Object.assign(Error('请添加至少一个提取参数。'),{field:add});
        if(active && inference.value==='tools' && !tool)throw Object.assign(Error(inferenceHint.textContent),{field:inference});
        if(active && vision.checked && (!visionSupported || !file.field.value))throw Object.assign(Error('请选择可用的视觉模型和上游文件。'),{field:visionSupported?file.field:vision});
        if(active && !memory.validity.valid)throw Object.assign(Error('会话记忆须为 0 至 5 轮。'),{field:memory});
        if(diagnostics.checked && fields.some(item=>reserved.includes(item.name)))throw Object.assign(Error('参数名与提取状态输出冲突。'),{field:diagnostics});
      }
      return {strategy:strategy.value,fields:[...fields],...(diagnostics.checked?{diagnostics:true,...(invalid.value?{on_invalid:invalid.value}:{})}:{}),
        ...(source.field.value?{source:source.field.value,...(wired?{source_mode:'variable'}:{})}:{}),
        ...(active?{...Object.fromEntries(Object.entries(binding).map(([name,get])=>[name,get(draft)]).filter(([,value])=>value!==undefined)),
          ...(cfg.inference || instruction.value.trim()!==(cfg.instruction || '') || inference.value==='tools'?{inference:inference.value}:{}),
          ...(instruction.value.trim()?{instruction:instruction.value.trim()}:{}),...(Number(memory.value)?{memory_turns:Number(memory.value)}:{}),
          ...(vision.checked?{vision:{source:file.field.value,detail:detail.disabled?'auto':detail.value}}:{})}:{}),
      };
    };
  }
  function requestNumber(host,label,value,min,max,key) {
    const field=control(host,label,'input',value);
    field.type='number';field.min=min;field.max=max;field.step=1;field.dataset.configKey=key;
    return field;
  }
  function requestRows(host,title,key,initial,refs) {
    const section=requestSection(host,title), list=text(section,'div','','workflow-request-rows'), rows=[];
    const change=()=>host.dispatchEvent(new Event('input',{bubbles:true}));
    const add=knowledgeButton(section,'＋ 添加'+title,()=>{append().focus();change();});
    const sync=()=>{add.disabled=rows.length>=12;};
    function append(item={name:'',value:''}) {
      const row=text(list,'div','','workflow-request-pair');
      const name=control(row,'键','input',item.name);name.maxLength=80;name.dataset.configKey=key;
      const value=control(row,'值','input',item.value);value.maxLength=1000;
      const picker=knowledgeButton(row,'{x}');picker.ariaLabel='插入上游变量至'+title;
      referencePopup(row,picker,refs,item=>{
        value.setRangeText('{{'+item.ref+'}}',value.selectionStart,value.selectionEnd,'end');
        value.focus();change();
      });
      const slot={name,value};rows.push(slot);
      const remove=knowledgeButton(row,'×',()=>{rows.splice(rows.indexOf(slot),1);row.remove();sync();change();});
      remove.ariaLabel='删除'+title;
      sync();return name;
    }
    initial.forEach(append);sync();
    return {section,read:()=>rows.map(({name,value})=>({name:name.value.trim(),value:value.value})),
      replace(items){rows.length=0;list.replaceChildren();items.forEach(append);sync();}};
  }
  function parseCurl(source,options,selected) {
    const command=source.trim().replace(/\\\r?\n/g,' ');
    const tokens=(command.match(/"[^"]*"|'[^']*'|[^\s"']+/g) || []).map(token=>token.replace(/^(['"])([\s\S]*)\1$/,'$2'));
    if(tokens.shift()!=='curl')throw Error('请粘贴一条 cURL 命令。');
    let url, verb, data;
    const headers=[];
    for(let index=0;index<tokens.length;index++){
      const token=tokens[index], next=()=>tokens[++index] ?? '';
      if(token==='-X' || token==='--request')verb=next().toUpperCase();
      else if(token==='-H' || token==='--header'){
        const header=next(), colon=header.indexOf(':');
        if(colon<=0)throw Error('请求头格式应为“名称: 值”。');
        headers.push({name:header.slice(0,colon).trim(),value:header.slice(colon+1).trim()});
      } else if(['-d','--data','--data-raw'].includes(token) && data===undefined) {
        data=next();
        if(token!=='--data-raw' && data.startsWith('@'))throw Error('导入仅接受内嵌文本。');
      } else if(!url && token.startsWith('https://'))url=new URL(token);
      else throw Error('只支持 HTTPS URL、请求方法、请求头和一段内嵌正文。');
    }
    if(!url || url.username || url.password || url.hash)throw Error('请输入授权目标的 HTTPS URL。');
    const query=[...url.searchParams].map(([name,value])=>({name,value}));url.search='';
    const method=verb || (data===undefined?'GET':'POST');
    const match=Object.entries(options).filter(([,item])=>item.endpoint===url.href && item.method===method);
    const [target,profile]=match.find(([id])=>id===selected) || (match.length===1?match[0]:[]);
    if(!target)throw Error('请选择与此方法和地址一致的授权目标。');
    if(headers.length>12 || query.length>12 || headers.some(item=>!profile.headers.includes(item.name.toLowerCase())))throw Error('请求头必须获目标授权，且两种键值表各最多 12 项。');
    const mode=data===undefined?'none':'raw';
    if(!profile.body_modes.includes(mode))throw Error('此目标不允许 cURL 命令中的正文类型。');
    const names=items=>items.map(item=>item.name.toLowerCase());
    if([names(headers),names(query)].some(items=>new Set(items).size!==items.length))throw Error('请先合并命令中的重复键。');
    return {target,headers,query,data,mode};
  }
  function httpSettings(host,node,graph,cfg,refs,options) {
    const api=requestSection(host,'请求地址');
    const targets=Object.fromEntries(Object.entries(options).map(([id,item])=>[id,item.method+' · '+id]));
    if(cfg.target && !Object.hasOwn(targets,cfg.target))targets[cfg.target]='授权失效 · '+cfg.target;
    const target=control(api,'授权目标','select',cfg.target,{'':'选择 HTTP 目标',...targets});
    target.required=true;target.dataset.configKey='target';
    const endpoint=text(api,'div','','workflow-request-endpoint');
    const method=text(endpoint,'strong',''), address=text(endpoint,'code','');
    const auth=text(api,'p','','hint');
    const wired=graph.edges.some(edge=>edge.target===node.id && edge.input==='source');
    const source=dataSource(api,'参数对象（可留空）',refs,wired?'':cfg.source,'object',wired?'使用已连接的参数对象':'选择上游对象');
    source.field.dataset.configKey='source';
    if(wired) {
      source.field.disabled=true;
      source.field.closest('.workflow-data-source').querySelector('button').disabled=true;
    } else source.update();
    const headers=requestRows(host,'请求头','headers',configRows(cfg.headers),refs);
    const headerHint=text(headers.section,'p','','hint');
    const query=requestRows(host,'查询参数','query',configRows(cfg.query),refs);
    const body=requestSection(host,'请求正文');
    const bodyType=control(body,'正文类型','select',cfg.body?.mode || '',{'':'沿用目标默认',none:'无正文',json:'JSON 对象',form:'URL 编码表单',
      multipart:'Multipart 文本表单',raw:'原始文本'});
    bodyType.dataset.configKey='body';
    const bodyVariable=dataSource(body,'正文对象变量',refs,cfg.body?.source,'object','沿用请求参数对象');
    bodyVariable.field.dataset.configKey='body.source';bodyVariable.update();
    const raw=templateField(body,'原始正文',cfg.body?.content,refs,false,true);raw.dataset.configKey='body.content';
    const tls=requestSection(host,'连接');
    text(tls,'p','HTTPS 证书验证已启用。请求只访问授权地址。','hint');
    const timeout=requestNumber(tls,'请求超时（秒）',cfg.timeout ?? 10,1,30,'timeout');timeout.required=true;
    const limits=text(tls,'details','','workflow-classifier-details');
    limits.open=Boolean(cfg.timeouts);text(limits,'summary','分项超时');
    const times=Object.fromEntries([['connect','连接'],['read','读取'],['write','写入']].map(([id,label])=>
      [id,requestNumber(limits,label+'（秒）',cfg.timeouts?.[id],1,30,'timeouts.'+id)]));
    const retry=requestSection(host,'失败时重试');
    const enabled=checkbox(retry,'启用重试',Boolean(cfg.retry));enabled.dataset.configKey='retry';
    const retryFields=text(retry,'div');
    const count=requestNumber(retryFields,'重试次数',cfg.retry?.count ?? 2,1,10,'retry.count');
    const delay=requestNumber(retryFields,'间隔（毫秒）',cfg.retry?.delay_ms ?? 200,0,5000,'retry.delay_ms');
    const retryNote=text(retry,'p','','hint');
    const failure=requestSection(host,'异常处理');
    const policy=control(failure,'失败行为','select',cfg.on_error?.mode || 'stop',{stop:'停止流程',default:'使用默认输出',branch:'走异常分支'});
    policy.dataset.configKey='on_error';
    const fallback=text(failure,'div');
    const status=requestNumber(fallback,'默认状态码',cfg.on_error?.status ?? 0,0,599,'on_error.status');
    const result=control(fallback,'默认正文','textarea',cfg.on_error?.value);result.maxLength=4000;result.dataset.configKey='on_error.value';
    const importButton=knowledgeButton(api,'导入 cURL',()=>requestDialog('导入 cURL','应用到节点',form=>{
      const input=control(form,'cURL 命令','textarea','');input.required=true;input.rows=7;input.maxLength=8000;
      text(form,'p','支持授权请求的地址、方法、查询参数、请求头和内嵌文本。将替换当前请求头、查询参数和正文。','hint');
      return ()=>{
        const imported=parseCurl(input.value,options,target.value);
        target.value=imported.target;headers.replace(imported.headers);query.replace(imported.query);
        bodyType.value=imported.mode;raw.value=imported.data ?? '';bodyVariable.field.value='';
        host.dispatchEvent(new Event('input',{bubbles:true}));
      };
    },importButton));
    function sync() {
      const profile=options[target.value], allowed=profile?.headers || [];
      method.textContent=profile?.method || 'HTTPS';address.textContent=profile?.endpoint || (profile?'已注册 · '+target.value:'选择服务端授权的目标');
      address.title=address.textContent;
      auth.textContent=profile?(profile.auth==='bearer'?'鉴权 · 服务端 Bearer':'鉴权 · 无'):'在控制台服务端注册请求地址、方法与凭据。';
      importButton.disabled=!Object.values(options).some(item=>item.endpoint);
      importButton.title=importButton.disabled?'需要管理员启用地址显示后才能导入。':'仅导入与已注册地址匹配的请求。';
      headerHint.textContent=allowed.length?'允许的请求头 · '+allowed.join('、'):'当前目标没有开放自定义请求头。';
      for(const option of bodyType.options)option.disabled=Boolean(option.value && !profile?.body_modes?.includes(option.value) && bodyType.value!==option.value);
      raw.closest('.workflow-llm-message-field').hidden=bodyType.value!=='raw';
      bodyVariable.field.closest('.workflow-data-source').hidden=!['json','form','multipart'].includes(bodyType.value);
      retryFields.hidden=!enabled.checked;fallback.hidden=policy.value!=='default';
      enabled.disabled=!profile?.retry_safe && !enabled.checked;
      retryNote.textContent=profile?.retry_safe?'只重试临时连接、超时、429 和 5xx 错误。':'自动重试需要目标明确支持。';
      for(const field of Object.values(times))field.max=timeout.value || 30;
      return profile;
    }
    host.addEventListener('input',sync);sync();
    return draft=>{
      const profile=sync(), headerRows=headers.read(), queryRows=query.read();
      const durations=Object.fromEntries(Object.entries(times).filter(([,field])=>field.value!=='').map(([key,field])=>[key,Number(field.value)]));
      if(!draft){
        const fail=(field,message)=>{throw Object.assign(Error(message),{field});};
        if(!profile)fail(target,'请选择有效的授权目标。');
        for(const [editor,items] of [[headers,headerRows],[query,queryRows]]){
          const seen=new Set(), names=editor.section.querySelectorAll('input[data-config-key]');
          items.forEach((item,index)=>{
            const key=item.name.toLowerCase();
            if(!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/.test(key) || seen.has(key))fail(names[index],'请填写合法且唯一的键。');
            if(editor===headers && !profile.headers.includes(key))fail(names[index],'此请求头未获目标授权。');
            seen.add(key);
          });
        }
        const bodyMode=bodyType.value || (['GET','HEAD'].includes(profile.method)?'none':'json');
        if(!profile.body_modes.includes(bodyMode))fail(bodyType,'请选择此目标允许的正文类型。');
        if(enabled.checked && !profile.retry_safe)fail(enabled,'此目标未授权自动重试。');
        const activeNumbers=[timeout,...Object.values(times).filter(field=>field.value!==''),...(enabled.checked?[count,delay]:[]),
          ...(policy.value==='default'?[status]:[])];
        for(const field of activeNumbers)if(field.value==='' || !field.validity.valid)fail(field,'请输入范围内的整数。');
      }
      const sourceRef=wired?cfg.source:source.field.value;
      return {target:target.value,timeout:Number(timeout.value),...(sourceRef?{source:sourceRef}:{}),
        ...(headerRows.length?{headers:headerRows}:{}),...(queryRows.length?{query:queryRows}:{}),
        ...(bodyType.value?{body:{mode:bodyType.value,...(bodyType.value==='raw'?{content:raw.value}:
          !bodyVariable.field.closest('.workflow-data-source').hidden && bodyVariable.field.value?{source:bodyVariable.field.value}:{})}}:{}),
        ...(Object.keys(durations).length?{timeouts:durations}:{}),
        ...(enabled.checked?{retry:{count:Number(count.value),delay_ms:Number(delay.value)}}:{}),
        ...(policy.value!=='stop'?{on_error:{mode:policy.value,...(policy.value==='default'?{value:result.value,status:Number(status.value)}:{})}}:{}),
      };
    };
  }

  const listItemNames={any:'任意元素',text:'文本',number:'数值',boolean:'布尔',file:'文件'};
  const listFileFields={category:'文件类型',mime:'MIME 类型',extension:'扩展名',size:'大小（字节）',name:'文件名',transfer:'传输方式'};
  const listComparisonNames={eq:'等于',ne:'不等于',contains:'包含',not_contains:'不包含',starts_with:'开头为',ends_with:'结尾为',
    gt:'大于',ge:'大于等于',lt:'小于',le:'小于等于'};
  const listComparisonType=(field,item)=>field==='size'?'number':field==='value'?item:'text';
  function listSettings(host,node,graph,cfg,refs) {
    const legacy=cfg.pipeline?null:cfg.operation;
    const pipeline=cfg.pipeline || {};
    const wire=graph.edges.find(edge=>edge.target===node.id && edge.input==='source');
    const sourceNode=wire && graph.nodes.find(item=>item.id===wire.source);
    const wired=sourceNode && wire.source+'.'+edgeField(sourceNode,wire);
    const section=title=>requestSection(host,title);
    const input=section('输入变量');
    text(input.querySelector('h4'),'span',' *','workflow-required');
    const inputRow=text(input,'div','','workflow-list-input');
    const source=dataSource(inputRow,'上游列表',refs,wired && cfg.source_mode!=='variable'?'':cfg.source,
      ['list','file_list'],wired?'使用已连接的列表':'选择上游列表');
    source.field.dataset.configKey='source';source.field.required=!wired;source.update();
    const badge=text(inputRow,'span','Array','workflow-list-badge');
    const itemType=control(input,'元素类型','select',pipeline.item_type || 'any',listItemNames);
    itemType.dataset.configKey='pipeline.item_type';

    function stage(title,enabled,key) {
      const wrap=section(title), header=wrap.querySelector('header'), toggle=checkbox(header,'',enabled);
      header.classList.add('workflow-llm-section-title');
      toggle.ariaLabel=title;toggle.dataset.configKey=key;
      const body=text(wrap,'div','','workflow-list-stage');
      return {toggle,body};
    }
    const filter=stage('过滤条件',Boolean(pipeline.filter || legacy==='filter'),'pipeline.filter');
    const filterField=control(filter.body,'筛选属性','select',pipeline.filter?.field || 'category',listFileFields);
    filterField.dataset.configKey='pipeline.filter.field';
    const expression=text(filter.body,'div','','workflow-list-expression');
    const comparison=control(expression,'比较条件','select','');comparison.dataset.configKey='pipeline.filter.operator';
    const raw=pipeline.filter?.valueRaw ?? cfg.valueRaw;
    const savedValue=pipeline.filter && Object.hasOwn(pipeline.filter,'value')?pipeline.filter.value:cfg.value;
    const match=control(expression,'比较值','input',pipeline.filter?.ref?'{{'+pipeline.filter.ref+'}}':
      raw ?? (savedValue===undefined?(legacy==='filter'?'null':''):
      listComparisonType(pipeline.filter?.field || 'value',pipeline.item_type || 'any')==='text'?String(savedValue):JSON.stringify(savedValue)));
    match.maxLength=2000;
    match.placeholder='键入 / 选择变量';
    const comparisonReference=()=>match.value.trim().match(/^\{\{\s*([\w-]+\.[\w-]+)\s*\}\}$/)?.[1];
    const variable=knowledgeButton(expression,'{x}');variable.ariaLabel='插入比较变量';
    const hint=text(filter.body,'small','','hint');
    let popup;

    const nth=stage('取第 N 项',pipeline.selection?.mode==='nth' || legacy==='item','pipeline.selection');
    const nthCount=requestNumber(nth.body,'项的位置',pipeline.selection?.mode==='nth'?pipeline.selection.count:
      legacy==='item' && cfg.start>=0?Math.min(200,cfg.start+1):1,1,200,'pipeline.selection.count');
    const top=stage('取前 N 项',pipeline.selection?.mode==='top' || legacy==='slice','pipeline.selection');
    const topRow=text(top.body,'div','','workflow-list-range');
    const topCount=requestNumber(topRow,'项数',pipeline.selection?.mode==='top'?pipeline.selection.count:
      legacy==='slice' && cfg.start===0 && cfg.end>=1 && cfg.end<=20?cfg.end:10,1,20,'pipeline.selection.count');
    const range=text(topRow,'input');range.type='range';range.min='1';range.max='20';range.value=topCount.value;
    range.ariaLabel='取前 N 项滑块';
    range.oninput=()=>{topCount.value=range.value;};
    topCount.oninput=()=>{if(topCount.validity.valid && topCount.value!=='')range.value=topCount.value;};
    nth.toggle.oninput=()=>{if(nth.toggle.checked)top.toggle.checked=false;};
    top.toggle.oninput=()=>{if(top.toggle.checked)nth.toggle.checked=false;};

    const sort=stage('排序',Boolean(pipeline.sort || legacy==='sort'),'pipeline.sort');
    const sortField=control(sort.body,'排序属性','select',pipeline.sort?.field || 'name',listFileFields);
    sortField.dataset.configKey='pipeline.sort.field';
    const orderControl=text(sort.body,'div','','workflow-list-order');orderControl.setAttribute('role','group');orderControl.ariaLabel='排序顺序';
    let order=pipeline.sort?.order || cfg.order || 'asc';
    const directions=Object.entries({asc:'升序',desc:'降序'}).map(([id,label])=>{
      const button=knowledgeButton(orderControl,label,()=>{
        order=id;host.dispatchEvent(new Event('input',{bubbles:true}));
      });
      button.dataset.listOrder=id;return button;
    });
    const indexed=legacy==='item' || legacy==='slice';
    let preserve, start, end, indexes;
    if(indexed) {
      const old=legacy==='item'?nth.body:top.body;
      preserve=checkbox(old,legacy==='item'?'沿用原索引及单值输出':'沿用原起止索引',true);
      preserve.dataset.configKey='operation';
      indexes=text(old,'div','','workflow-list-indices');
      start=requestNumber(indexes,legacy==='item'?'索引（从 0 开始）':'起始索引',cfg.start,-200,200,'start');
      if(legacy==='slice')end=requestNumber(indexes,'结束索引（不含）',cfg.end,-200,200,'end');
    }
    const resultSection=text(host,'details','','workflow-node-output-fields workflow-list-outputs');
    text(resultSection,'summary','输出变量');
    const output=text(resultSection,'div','','workflow-list-output-values');
    const captions={result:'处理后的列表',first_record:'第一条记录',last_record:'最后一条记录',value:'单个元素'};
    const typed=(type)=>({any:'Any',text:'String',number:'Number',boolean:'Boolean',file:'File'}[type] || 'Any');
    const keepsIndex=()=>Boolean(preserve?.checked && (legacy==='item'?nth.toggle.checked:top.toggle.checked));
    const fileMode=()=>itemType.value==='file';
    const matchType=()=>listComparisonType(fileMode()?filterField.value:'value',itemType.value);
    const operandType=()=>['gt','ge','lt','le'].includes(comparison.value)?'number':
      ['contains','not_contains','starts_with','ends_with'].includes(comparison.value)?'text':matchType();
    const useful=type=>refs.filter(item=>type==='any'?['text','number','boolean','object','list','any'].includes(item.type):typeMatches(item.type,type));
    const allowedOps=type=>type==='text'?['eq','ne','contains','not_contains','starts_with','ends_with']:
      type==='number'?['eq','ne','gt','ge','lt','le']:type==='boolean'?['eq','ne']:Object.keys(listComparisonNames);
    let oldOutput, oldType, oldRef, oldOperand;
    function refresh() {
      const ref=source.field.value || wired;
      const actual=refs.find(item=>item.ref===ref)?.type;
      const keep=keepsIndex();
      if(ref!==oldRef && oldRef && oldType==='file_list' && actual!=='file_list')itemType.value='any';
      if(actual==='file_list')itemType.value='file';
      else if(keep)itemType.value='any';
      itemType.disabled=actual==='file_list' || keep;oldRef=ref;oldType=actual;
      badge.textContent=itemType.value==='any'?'Array':'Array['+typed(itemType.value)+']';
      for(const row of [filter,nth,top,sort])row.body.hidden=!row.toggle.checked;
      filterField.closest('label').hidden=sortField.closest('label').hidden=!fileMode();
      const kind=matchType();
      match.dataset.configKey=comparisonReference()?'pipeline.filter.ref':'pipeline.filter.value';
      nthCount.closest('label').hidden=keep && legacy==='item';
      topRow.hidden=keep && legacy==='slice';
      if(indexes)indexes.hidden=!keep;
      const previous=comparison.value || pipeline.filter?.operator || (legacy==='filter'?'eq':'');
      if(comparison.dataset.kind!==kind){
        comparison.replaceChildren(new Option('选择条件',''),...allowedOps(kind).map(op=>new Option(listComparisonNames[op],op)));
        comparison.value=allowedOps(kind).includes(previous)?previous:'';
        comparison.dataset.kind=kind;
      }
      const operand=operandType();
      if(operand!==oldOperand){
        oldOperand=operand;popup?.remove();
        popup=referencePopup(expression,variable,useful(operand),item=>{
          match.value='{{'+item.ref+'}}';match.dispatchEvent(new Event('input',{bubbles:true}));
        });
      }
      hint.textContent=fileMode() && filterField.value==='transfer'?'比较值为 local_file 或 remote_url。':
        fileMode() && filterField.value==='category'?'示例值为 image 或 document。':
        kind==='any'?'填写 JSON 值或插入上游变量。':kind==='boolean'?'填写 true 或 false。':'';
      hint.hidden=!hint.textContent;
      for(const button of directions)button.setAttribute('aria-pressed',String(button.dataset.listOrder===order));
      const style=keep && legacy==='item'?'scalar':itemType.value;
      if(oldOutput!==style){
        oldOutput=style;output.replaceChildren();
        for(const name of style==='scalar'?['value']:['result','first_record','last_record']){
          const row=text(output,'div','','workflow-list-output');
          text(row,'code',name);
          text(row,'small',name==='result'?'Array['+typed(style)+']':typed(style));
          text(row,'p',captions[name],'hint');
        }
      }
    }
    match.onkeydown=event=>{
      if(event.key==='/' && !match.value){
        event.preventDefault();variable.click();
      }
    };
    host.addEventListener('input',refresh);refresh();
    return draft=>{
      const fail=(field,message)=>{throw Object.assign(Error(message),{field});};
      const include=(field,message)=>{
        if(!draft && (field.value==='' || !field.validity.valid))fail(field,message);
        return draft?field.value:Number(field.value);
      };
      if(!draft && (!wired && !source.field.value || source.field.getAttribute('aria-invalid')==='true'))
        fail(source.field,'请选择可访问的上游列表。');
      const inputConfig=source.field.value?{source:source.field.value,...(wired?{source_mode:'variable'}:{})}:
        wired && cfg.source_mode!=='variable' && cfg.source?{source:cfg.source}:{};
      const explicitRef=comparisonReference();
      const compareType=matchType();
      let value;
      if(filter.toggle.checked){
        if(!draft && !comparison.value)fail(comparison,'请选择过滤条件。');
        if(!draft && explicitRef && !useful(operandType()).some(item=>item.ref===explicitRef))fail(match,'所选比较变量不可达或类型不匹配。');
        if(!draft && !explicitRef){
          value=compareType==='text'?match.value:jsonField(match);
          if(value===undefined)fail(match,'请填写比较值或选择上游变量。');
          try{validateValue({name:'比较值',type:operandType()},value);}catch(error){fail(match,error.message);}
        }
      }
      if(keepsIndex()){
        if(!draft && (fileMode() || filter.toggle.checked || sort.toggle.checked))fail(preserve,'使用文件列表或组合过滤、排序前，请关闭原索引设置。');
        return {...inputConfig,operation:legacy,start:include(start,'索引须为 -200 至 200 的整数。'),
          ...(end?{end:include(end,'结束索引须为 -200 至 200 的整数。')}:{})};
      }
      if(legacy==='filter' && itemType.value==='any' && filter.toggle.checked && comparison.value==='eq' && !explicitRef &&
        !nth.toggle.checked && !top.toggle.checked && !sort.toggle.checked)
        return {...inputConfig,operation:'filter',...(draft?{valueRaw:match.value}:{value})};
      if(legacy==='sort' && itemType.value==='any' && sort.toggle.checked && !filter.toggle.checked && !nth.toggle.checked && !top.toggle.checked)
        return {...inputConfig,operation:'sort',order};
      return {...inputConfig,pipeline:{item_type:itemType.value,
        ...(filter.toggle.checked?{filter:{field:fileMode()?filterField.value:'value',operator:comparison.value,
          ...(explicitRef?{ref:explicitRef}:draft?{valueRaw:match.value}:{value})}}:{}),
        ...(nth.toggle.checked?{selection:{mode:'nth',count:include(nthCount,'项的位置须为 1 至 200 的整数。')}}:
          top.toggle.checked?{selection:{mode:'top',count:include(topCount,'项数须为 1 至 20 的整数。')}}:{}),
        ...(sort.toggle.checked?{sort:{field:fileMode()?sortField.value:'value',order}}:{}),
      }};
    };
  }

  function trainedSettings(host, saved) {
    const directory = window.ModelDirectory;
    const items = directory.predictionItems();
    const versions = Object.fromEntries([['', '请选择已启用训练版本'], ...items.map(item => [
      item.version, item.name + (item.available ? '' : ' · ' + (item.reason || '请先启用'))])]);
    if (saved.version && !versions[saved.version]) versions[saved.version] = '原绑定 · ' + saved.version;
    const version = control(host,'训练版本','select',saved.version,versions);
    for (const option of version.options) {
      if (option.value && option.value !== saved.version) option.disabled = !items.find(item => item.version === option.value)?.available;
    }
    const snapshots = {'': '请选择当前身份的快照'};
    if (saved.snapshot) snapshots[saved.snapshot] = '原快照 · ' + saved.snapshot.slice(0,12);
    const snapshot = control(host,'行情快照','select',saved.snapshot,snapshots);
    const subject = control(host,'标的','select','',{'': '请选择标的'});
    const cutoff = control(host,'数据截止日','input',saved.cutoff || '');
    cutoff.type = 'date';
    const feedback = text(host,'p','','hint'); feedback.role = 'status';
    const manage = action('管理模型', () => { showView('settings'); showPanel('models'); });
    host.append(manage);
    const selected = () => items.find(item => item.version === version.value);
    function refreshSubject(value) {
      const model = selected();
      subject.replaceChildren(new Option('请选择标的',''));
      for (const id of model?.universe || []) subject.add(new Option(id,id));
      if (value && ![...subject.options].some(option => option.value === value)) subject.add(new Option(value,value));
      subject.value = value || '';
      feedback.textContent = model?.available ? '周期 ' + model.horizon + ' 个交易日' :
        (model?.reason || (version.value ? '原绑定当前不可用，请重新选择或启用。' : '请先在模型服务启用训练版本。'));
    }
    for (const [key, field] of Object.entries({version,snapshot,subject,cutoff})) field.dataset.configKey = key;
    version.addEventListener('change', () => refreshSubject(''));
    refreshSubject(saved.subject);
    const scope = AnalysisMode.capture();
    api('model-directory/predictions/snapshots','GET',undefined,undefined,scope).then(({items}) => {
      if (!host.isConnected || !AnalysisMode.current(scope)) return;
      const value = snapshot.value;
      for (const item of items) {
        const option = [...snapshot.options].find(option => option.value === item.snapshot_id) || new Option('',item.snapshot_id);
        option.textContent = item.start + ' 至 ' + item.end + ' · ' + item.snapshot_id.slice(0,12);
        option.dataset.end = item.end;
        if (!option.parentElement) snapshot.add(option);
      }
      snapshot.value = value;
    }).catch(error => { if (host.isConnected && AnalysisMode.current(scope)) feedback.textContent = error.message; });
    snapshot.onchange = () => { if (snapshot.selectedOptions[0]?.dataset.end) cutoff.value = snapshot.selectedOptions[0].dataset.end; };
    return () => ({version:version.value,snapshot:snapshot.value,subject:subject.value,cutoff:cutoff.value,
      horizon:selected()?.horizon || saved.horizon || 0});
  }

  function settings(host, node, graph, config, {inputs=host, options={}, sections={}, models, structure, importBody, knowledgeAccess}={}) {
    const kind=node.data.type, cfg={...defaults(kind),...config}, refs=upstream(graph,node.id);
    if(kind==='trained_prediction')return trainedSettings(host,config);
    if(kind==='branch')return branchSettings(host,node,graph,cfg,refs,structure);
    if(kind==='template')return conversionSettings(host,config,refs);
    if(kind==='code')return codeSettings(host,config,refs);
    if(repeatKinds.includes(kind))return repeatSettings(host,node,graph,config,refs,importBody);
    if(kind==='document')return documentSettings(host,node,graph,cfg,refs);
    if(kind==='assign')return assignmentSettings(host,node,graph,config,refs);
    if(kind==='classifier')return classifierSettings(sections,{...config},refs,models,
      graph.edges.some(edge=>edge.target===node.id && edge.input==='source'));
    if(knowledgeKinds.includes(kind))return knowledgeSettings(host,node,graph,config,cfg,refs,knowledgeAccess);
    if(kind==='human')return humanSettings(host,config,refs,structure);
    if(kind==='delivery'){
      const source=refField(host,'邮件正文',refs,cfg.source,'text');
      const recipient=refField(host,'收件邮箱',refs.filter(item=>item.kind==='human' && item.ref.endsWith('.recipient')),cfg.recipient,'text');
      for(const [key,field] of Object.entries({source,recipient})){field.dataset.configKey=key;markRequired(field);}
      return ()=>({source:source.value,recipient:recipient.value});
    }
    if(kind==='output')return outputSettings(host,graph,node,config,refs);
    if(kind==='extract')return extractSettings(host,node,graph,config,refs,models);
    if(kind==='http')return httpSettings(host,node,graph,cfg,refs,options);
    if(kind==='list')return listSettings(host,node,graph,config,refs);
    const readers={};
    const modelNode=['llm','analysis'].includes(kind);
    const usesTool=['analysis','tool'].includes(kind);
    const output=sections.output || host;
    const named=modelNode?checkbox(output,'校验 JSON 字段',Array.isArray(config.fields)):null;
    const read=(name,field,convert=x=>x)=>{
      field.dataset.configKey=name;
      readers[name]=draft=>convert(field.value,draft);
    };
    let entry;
    if(kind==='input') {
      const mode=control(host,'入口方式','select',entryKind(cfg),entryNames);
      entry=mode;
      const timing=element('div');
      const current={...scheduleDefaults(),...cfg.schedule};
      const time=control(timing,'每日时刻','input',current.time);
      time.type='time';time.value=current.time;
      const zone=control(timing,'IANA 时区','input',current.timezone);zone.maxLength=80;
      const message=control(timing,'触发消息','textarea',current.message);message.maxLength=4000;
      const knowledge=control(timing,'资料范围','select',current.knowledge_scope,{local:'本机资料',private:'私有资料'});
      text(timing,'p','运行时使用触发消息与字段默认值。请填写所有必填字段的默认值。','hint');
      const hook=element('div');
      const scope=control(hook,'Webhook 资料范围','select',cfg.webhook?.knowledge_scope || 'private',{private:'私有资料',local:'本机资料'});
      text(hook,'p','签名事件提供 message 和 parameters。保存后可启用入口和签名密钥。','hint');
      const integration=element('div');
      const repo=control(integration,'GitHub 仓库','input',cfg.integration?.repository);repo.placeholder='owner/repository';repo.maxLength=140;
      const event=control(integration,'GitHub 事件','select',cfg.integration?.event || 'push',githubEvents);
      const branch=control(integration,'分支（可留空）','input',cfg.integration?.branch);branch.placeholder='main';branch.maxLength=240;
      const prereleases=checkbox(integration,'包含预发布',cfg.integration?.include_prereleases);
      const library=control(integration,'集成资料范围','select',cfg.integration?.knowledge_scope || 'private',{private:'私有资料',local:'本机资料'});
      text(integration,'p','GitHub 事件提供 event 对象。额外必填字段使用默认值。','hint');
      const syncGithub=()=>{
        branch.closest('label').hidden=event.value!=='push';
        prereleases.closest('label').hidden=event.value!=='release';
      };
      event.addEventListener('input',syncGithub);syncGithub();
      host.append(timing,hook,integration);
      const sync=()=>{
        timing.hidden=mode.value!=='schedule';
        hook.hidden=mode.value!=='webhook';
        integration.hidden=mode.value!=='integration';
        mode.dataset.configKey=mode.value;
      };
      mode.addEventListener('input',sync);sync();
      readers.schedule=()=>mode.value==='schedule'?
        {time:time.value,timezone:zone.value.trim(),message:message.value,knowledge_scope:knowledge.value}:undefined;
      readers.webhook=()=>mode.value==='webhook'?{knowledge_scope:scope.value}:undefined;
      readers.integration=()=>mode.value==='integration'?
        {provider:'github',repository:repo.value.trim(),event:event.value,knowledge_scope:library.value,
          ...(event.value==='release'?{include_prereleases:prereleases.checked}:{branch:branch.value.trim()})}:undefined;
    }
    if(kind==='input'||named) {
      if(kind==='input') text(host,'p','对话正文或触发消息提供 message（文本）。','hint');
      const rows=[];
      const fieldHost=named?element('div'):host;
      if(named) {
        fieldHost.hidden=!named.checked;output.append(fieldHost);
        text(fieldHost,'p',modelNode?'按此定义校验模型返回的 JSON 对象。':
          '从画布连接各字段。列表字段按连线顺序收集激活路径的值。','hint');
      }
      editableRows(fieldHost,'字段',cfg.fields || [],(row,field)=>{
        const name=control(row,'变量名','input',field.name);
        name.pattern='[A-Za-z_][A-Za-z_0-9]{0,39}';markRequired(name);
        const caption=control(row,'显示标签','input',field.label);
        caption.maxLength=80;
        const description=control(row,'说明','textarea',field.description);
        description.maxLength=240;
        const entry=kind==='input';
        const widgets={'':'文本',short:'短文本',long:'长文本',select:'单选'};
        const type=control(row,'值类型','select',field.widget || field.type || 'text',
          entry?{...valueTypes,short:widgets.short,long:widgets.long,select:widgets.select,file:types.file,file_list:types.file_list}:valueTypes);
        const optionsInput=entry?control(row,'选项（每行一项）','textarea',configRows(field.options).join('\n')):null;
        if(optionsInput)optionsInput.dataset.configKey='options';
        const required=checkbox(row,'必填',field.required);
        const prefill=entry?checkbox(row,'隐藏并预填',field.prefill):null;
        const initial=control(row,'默认值（JSON，可留空）','input',field.defaultRaw ?? (field.default===undefined?'':JSON.stringify(field.default)));
        name.dataset.configKey='fields';initial.dataset.configKey='default';
        const update=()=>{
          initial.closest('label').hidden=files(type.value);
          if(prefill)prefill.closest('label').hidden=files(type.value);
          if(optionsInput)optionsInput.closest('label').hidden=type.value!=='select';
        };
        type.addEventListener('input',update);update();
        return draft=>{
          const widget=entry && Object.hasOwn(widgets,type.value)?type.value:null;
          return {name:name.value.trim(),label:caption.value.trim(),type:widget?'text':type.value,required:required.checked,
            ...(description.value.trim()?{description:description.value.trim()}:{}),
            ...(widget?{widget}:{}),
            ...(widget==='select'?{options:optionsInput.value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean)}:{}),
            ...(!files(type.value) && prefill?.checked?{prefill:true}:{}),
            ...(!files(type.value) && initial.value.trim()?(draft?{defaultRaw:initial.value}:{default:jsonField(initial)}):{})};
        };
      },()=>({name:'',type:'text',required:true}),12,rows,
      field=>[field.label || field.name || '新字段',field.label && field.name,types[field.widget] || types[field.type],
        field.required && '必填',field.prefill && '预填',field.defaultRaw && '默认 '+field.defaultRaw].filter(Boolean).join(' · '));
      readers.fields=draft=>{
        if(named && !named.checked)return undefined;
        const specs=rows[0](draft);
        if(!draft)validateFields(specs,fieldHost,kind);
        return specs;
      };
      if(named)named.addEventListener('input',()=>{fieldHost.hidden=!named.checked;});
    }
    if(entry)sessionSettings(host,cfg,entry,readers);
    if(Object.hasOwn(sourceTypes,kind)) {
      const expected=sourceTypes[kind];
      const optional=kind==='http' || usesTool;
      const source=refField(inputs,optional?'参数对象（可留空）':'上游变量',refs,cfg.source,expected==='any'?null:expected);
      const linked=graph.edges.some(edge=>edge.target===node.id&&edge.input==='source');
      if(!linked && !optional)markRequired(source);
      read('source',source);
      if(!refs.length && !optional)text(inputs,'p','先连接产生变量的上游节点。','hint');
    }
    if(kind==='answer') {
      const area=sections.prompt || host;
      read('template',templateField(area,'回复文本',cfg.template,refs,true));
      text(area,'small','使用 {{节点ID.字段名}} 插入上游值。对象和列表按 JSON 渲染，可单节点调试预览。','hint');
    }
    if(kind==='llm') {
      llmMessages(sections.prompt,cfg,refs,readers,
        description=>models.promptDraft(sections.model.querySelector('[data-config-key=model]').value,description));
      const context=refField(sections.context,'',refs.filter(item=>knowledgeKinds.includes(item.kind)),cfg.context,'list');
      context.setAttribute('aria-label','知识检索结果');
      context.options[0].textContent='{x}  设置变量值';
      read('context',context,value=>value||undefined);
      context.title='检索片段会随本节点请求发送给模型，来源记录在上次运行';
    }
    if(modelNode) {
      const format=control(output,'输出格式','select',cfg.format,{text:'文本',json:'结构化 JSON'});
      const update=()=>{format.disabled=named.checked;};
      named.addEventListener('input',update);update();
      read('format',format,value=>named.checked?'json':value);
    }
    if(modelNode) Object.assign(readers,modelSettings(sections.model,sections.modelParameters,output,cfg,models));
    if(kind==='llm')llmFeatures(sections,cfg,refs,models,readers);
    if(kind==='analysis')agentFeatures(sections,cfg,refs,models,readers);
    if(kind==='tool') {
      const select=control(host,'授权工具','select','',{'':'请选择'});
      if(cfg.binding)select.append(new Option(cfg.binding,cfg.binding,true,true));
      read('binding',select);
      const status=text(host,'p','','hint');
      status.setAttribute('role','status');
      const refresh=text(host,'button','刷新工具','btn tiny');
      refresh.type='button';refresh.onclick=loadTools;
      async function loadTools(){
        refresh.disabled=true;status.textContent='正在读取授权工具…';
        try{
          const {bindings,agent_tools}=await window.ToolsCenter.loadMcpChoices();
          if(!select.isConnected)return;
          const available={...bindings,...agent_tools}, selected=select.value;
          select.replaceChildren(new Option('请选择',''),...Object.entries(available).map(([id,label])=>new Option(label,id)));
          const invalid=selected && !Object.hasOwn(available,selected);
          if(invalid)select.append(new Option('授权已失效 · '+selected,selected));
          select.value=selected;
          status.textContent=invalid ? '已保存的工具绑定失效，可重新授权或选择其他工具。' :
            Object.keys(available).length ? '参数使用上游 JSON 对象，留空时传入空对象。' : '工作区暂无可用的只读工具。';
        }catch(error){
          status.textContent='工具读取失败，可刷新重试。'+error.message;
        }finally{
          refresh.disabled=false;
        }
      }
      loadTools();
    }
    if(kind==='aggregate') {
      reviewHeading(host,'聚合变量');
      const legacyMode=config.mode || (Object.hasOwn(config,'sources')?'list':'exclusive');
      const mode=control(host,'汇合方式','select',legacyMode==='groups'?'exclusive':legacyMode,
        {exclusive:'互斥汇合',list:'列表收集',object:'命名对象'});
      mode.dataset.configKey='mode';
      const canGroup=()=>mode.value==='exclusive';
      const valueType=control(host,'汇合输出类型','select',cfg.value_type || 'text',{...valueTypes,file:types.file,file_list:types.file_list});
      const sources=[], entries=[];
      const sourceList=element('div'), namedList=element('div'), groupList=element('div');
      host.append(sourceList,namedList,groupList);
      editableRows(sourceList,'聚合来源',cfg.sources || [],(row,ref)=>{
        const picker=dataSource(row,'上游变量',refs,ref,canGroup()?valueType.value:undefined);
        picker.field.refreshPicker=picker.update;picker.update();
        return ()=>picker.field.value;
      },()=>'',12,sources,ref=>refs.find(item=>item.ref===ref)?.label || ref || '选择来源');
      editableRows(namedList,'命名来源',cfg.entries || [],(row,item)=>{
        const name=control(row,'结果键','input',item.name);
        name.maxLength=40;name.dataset.configKey='entries';
        const picker=dataSource(row,'上游变量',refs,item.source);picker.update();
        return ()=>({name:name.value.trim(),source:picker.field.value});
      },()=>({name:'',source:''}),12,entries,item=>item.name || '命名来源');
      const groupEditor=aggregateGroupEditor(groupList,configRows(cfg.groups),refs,()=>valueType.value);
      const empty=control(host,'缺失的来源','select',cfg.empty,{omit:'省略',null:'保留 null',error:'报错'});
      const grouped=checkbox(host,'聚合分组',legacyMode==='groups');
      grouped.dataset.configKey='groups';
      const isGrouped=()=>canGroup() && grouped.checked;
      readers.mode=()=>isGrouped()?'groups':mode.value==='list'&&!config.mode?undefined:mode.value;
      readers.value_type=()=>canGroup() && !isGrouped()?valueType.value:undefined;
      valueType.dataset.configKey='value_type';
      readers.sources=draft=>mode.value==='object' || isGrouped()?undefined:sources[0](draft);
      readers.entries=draft=>mode.value==='object'?entries[0](draft):undefined;
      readers.groups=draft=>isGrouped()?groupEditor.read(draft):undefined;
      readers.empty=()=>isGrouped()?undefined:canGroup()?'omit':empty.value || 'omit';
      const hint=text(host,'p','','hint');
      const update=()=>{
        valueType.closest('label').hidden=!canGroup() || isGrouped();
        empty.closest('label').hidden=canGroup();
        grouped.closest('label').hidden=!canGroup();
        sourceList.hidden=mode.value==='object' || isGrouped();
        namedList.hidden=mode.value!=='object';
        groupList.hidden=!isGrouped();
        for(const source of sourceList.querySelectorAll('select[data-reference]')) {
          source.updateReferenceTypes(canGroup()?valueType.value:undefined);source.refreshPicker();
        }
        hint.textContent=isGrouped()?'每组返回一个活动分支值，并提供独立的输出端口。':canGroup()?'读取本次激活分支的一个同类型值。':
          mode.value==='object'?'按唯一键收集连接的上游结果。缺失值按所选规则处理。':'按配置或连线顺序收集本轮结果。';
      };
      grouped.addEventListener('input',()=>{
        if(isGrouped())groupEditor.enable(sources[0](true).filter(Boolean));
        update();
      });
      update();mode.addEventListener('input',update);valueType.addEventListener('input',update);
    }
    return draft=>Object.fromEntries(Object.entries(readers).map(([name,get])=>[name,get(draft)]).filter(([,value])=>value!==undefined));
  }
  function references(config) {
    const templates=[config?.mode==='jinja2'?null:config?.template,config?.system,config?.assistant,config?.instruction,config?.actions?config.prompt:null,...configRows(config?.messages).map(item=>item.content),
      config?.body?.content,...[...configRows(config?.headers),...configRows(config?.query)].map(item=>item.value),
      ...configRows(config?.fields).map(item=>item.template),
      ...(config?.prompt_variables?configRows(config?.cases).map(item=>item.description):[])];
    const jinja=[...configRows(config?.messages),{mode:config?.instruction_mode,content:config?.instruction},
      {mode:config?.mode,content:config?.template}].filter(item=>item.mode==='jinja2').flatMap(item=>
      Array.from(String(item.content || '').matchAll(/\bvars\s*\[\s*['"]([\w-]+\.[\w-]+)['"]\s*\]/g),match=>match[1]));
    const branch=configRows(config?.cases).flatMap(item=>configRows(item.conditions)).flatMap(item=>[
      item.source,item.compare_ref,item.matchRaw?.trim().match(/^\{\{\s*([\w-]+\.[\w-]+)\s*\}\}$/)?.[1]]);
    const loop=configRows(config?.conditions).flatMap(item=>[item.source,item.compare_ref]).filter(ref=>typeof ref==='string' && !ref.startsWith('local.'));
    return [config?.source,config?.recipient,config?.context,config?.allowed_tools,config?.vision?.source,config?.body?.source,config?.pipeline?.filter?.ref,...branch,...loop,...configRows(config?.variables).map(row=>row.source),...configRows(config?.sources),
      ...configRows(config?.groups).flatMap(group=>configRows(group.sources)),
      ...[...configRows(config?.entries),...configRows(config?.bindings),...configRows(config?.fields),...configRows(config?.assignments)].map(entry=>entry.source),...templates.flatMap(value=>
      Array.from(String(value || '').matchAll(/\{\{\s*([\w-]+\.[\w-]+)\s*\}\}/g),match=>match[1])),...jinja].filter(Boolean);
  }
  function acceptsReference(node, config, ref, type) {
    if (!type) return false;
    if (config?.vision?.source===ref) return files(type);
    if(config?.pipeline?.filter?.ref===ref) {
      const filter=config.pipeline.filter;
      const expected=['gt','ge','lt','le'].includes(filter.operator)?'number':
        ['contains','not_contains','starts_with','ends_with'].includes(filter.operator)?'text':
        listComparisonType(filter.field,config.pipeline.item_type);
      return typeMatches(type,expected);
    }
    if(node.data.type==='output' && config?.fields?.some(item=>item.source===ref))
      return config.fields.filter(item=>item.source===ref).every(item=>typeMatches(type,item.type,node.data.type));
    if(node.data.type==='assign' && config?.assignments?.some(item=>item.source===ref))
      return config.assignments.filter(item=>item.source===ref).every(item=>typeMatches(type,item.value_type));
    if(node.data.type==='aggregate' && config?.groups?.some(item=>item.sources.includes(ref)))
      return config.groups.filter(item=>item.sources.includes(ref)).every(item=>typeMatches(type,item.type));
    const expected=config?.body?.source===ref?'object':[config?.context,config?.allowed_tools].includes(ref)?'list':config?.source===ref?
      inputPorts({...node,data:{...node.data,config}},true).find(port=>port.id==='source')?.type:
      config?.mode==='exclusive' && config.sources?.includes(ref)?config.value_type:undefined;
    return typeMatches(type,expected,node.data.type);
  }
  function toolEvent(event) {
    return [event.tool || event.label, event.method,
      {running:'执行中',completed:'已完成',failed:'失败',canceled:'已取消'}[event.status] || event.status,
      event.duration_ms==null?null:event.duration_ms+' ms',event.code].filter(Boolean).join(' · ');
  }
  const documentStatus={pending:'待处理',processing:'处理中',review:'待审核',ready:'可读取',failed:'处理失败'};
  function runFields(host, specs, values, {context, changed, idPrefix='', showPrefill=false}={}) {
    const inputs=new Map();
    const fileInputs=[];
    let generation=0;
    for(const spec of configRows(specs)) {
      if(spec.prefill && !showPrefill)continue;
      const json=['object','list'].includes(spec.type), multiple=spec.type==='file_list', file=files(spec.type);
      const choice=spec.widget==='select';
      const options=spec.type==='boolean'?{'':'未填写',true:'是',false:'否'}:choice?{'':'请选择',
        ...Object.fromEntries((spec.options || []).map(value=>[value,value]))}:file?{'':'选择已处理的文件'}:null;
      const label=(spec.label || spec.name)+(spec.prefill?' · 预填':spec.required?' · 必填':'');
      const field=control(host,label,options?'select':json || spec.widget==='long'?'textarea':'input','',options);
      if(idPrefix)field.id=idPrefix+spec.name;
      field.name=spec.name;
      if(spec.type==='number'){field.type='number';field.step='any';}
      if(spec.required)field.setAttribute('aria-required','true');
      if(spec.description)text(field.parentElement,'small',spec.description,'hint');
      if(json)field.placeholder=spec.type==='list'?'JSON 列表':'JSON 对象';
      if(spec.prefill)field.disabled=true;
      const value=spec.prefill?spec.default:values[spec.name] ?? spec.default;
      const raw=value===undefined?'':typeof value==='string'?value:JSON.stringify(value);
      let fileInput;
      if(file) {
        field.multiple=multiple;
        const status=text(field.parentElement,'small','正在读取文件状态…','hint');
        fileInput={field,status,multiple,raw};
        fileInputs.push(fileInput);
      } else field.value=raw;
      function rawValue() {
        return multiple?JSON.stringify(Array.from(field.selectedOptions).map(option=>option.value).filter(Boolean)):field.value;
      }
      inputs.set(spec.name,{spec,field,rawValue});
      field.addEventListener('input',()=>{
        field.removeAttribute('aria-invalid');
        const value=rawValue();
        if(fileInput)fileInput.raw=value;
        changed?.(spec.name,value);
      });
    }
    if(fileInputs.length) {
      const refresh=text(host,'button','刷新文件状态','btn tiny');
      refresh.type='button';refresh.onclick=()=>loadFiles();
    }
    async function loadFiles(reset=false) {
      if(!fileInputs.length)return;
      const requested=++generation, selected=context();
      for(const item of fileInputs) {
        item.field.disabled=true;
        item.status.textContent='正在读取所选范围默认知识库的文件…';
        if(reset)item.raw='';
      }
      try {
        const docs=[];
        let offset=0;
        do {
          const page=await api('knowledge/documents?limit=100&offset='+offset,'GET',undefined,undefined,selected);
          if(requested!==generation || !host.isConnected)return;
          docs.push(...page.items);offset+=page.items.length;
          if(!page.items.length || offset>=page.total)break;
        } while(true);
        for(const item of fileInputs) {
          const {field,status,multiple,raw}=item;
          const stored=multiple?parseStored(raw):[raw].filter(Boolean);
          const selectedIds=Array.isArray(stored)?stored:[];
          field.replaceChildren(...(multiple?[]:[new Option('选择已处理的文件','')]));
          for(const doc of docs) {
            const option=new Option(doc.filename+' · '+(documentStatus[doc.status] || doc.status)+' · '+(doc.hash || doc.id).slice(0,8),doc.id);
            option.disabled=doc.status!=='ready';
            option.selected=!option.disabled && selectedIds.includes(doc.id);
            field.append(option);
          }
          const available=Array.from(field.options).some(option=>option.value && !option.disabled);
          field.disabled=false;
          status.textContent=selectedIds.some(id=>!Array.from(field.options).some(option=>option.value===id&&!option.disabled))?
            '原文件不可访问或尚未处理，请重新选择。':available?
            (multiple?'最多选择 5 个已处理文件。':'请选择已处理文件。'):'请先在所选范围的默认知识库添加并处理文件。';
          if(reset)changed?.(field.name,'');
        }
      } catch(error) {
        if(requested!==generation)return;
        for(const {status} of fileInputs)status.textContent=error.message;
      }
    }
    function parseStored(raw) {
      try {return JSON.parse(raw);} catch(_){return null;}
    }
    function issueAt(name) {
      const input=inputs.get(name);
      if(!input || input.spec.prefill)return false;
      for(let parent=input.field.closest('details');parent;parent=parent.parentElement.closest('details'))parent.open=true;
      input.field.setAttribute('aria-invalid','true');input.field.focus();
      return true;
    }
    function read() {
      const parameters=Object.create(null);
      for(const [name,{spec,field,rawValue}] of inputs) {
        if(spec.prefill)continue;
        const raw=rawValue(), file=files(spec.type), label=spec.label || name;
        try {
          if(file && field.disabled)throw Error(label+'的文件状态尚不可用');
          if(raw==='' || spec.type==='file_list' && raw==='[]' && spec.required) {
            if(spec.required && (spec.default===undefined || spec.default===''))throw Error('请填写 '+label);
            continue;
          }
          const value=['list','object','boolean','number','file_list'].includes(spec.type)?JSON.parse(raw):raw;
          if(spec.type==='file_list' && value.length>5)throw Error(label+'最多选择 5 个文件');
          validateValue(spec,value);
          parameters[name]=value;
        } catch(error) {
          issueAt(name);
          if(error instanceof SyntaxError)throw Error(label+'的输入格式无效');
          throw error;
        }
      }
      if(new TextEncoder().encode(JSON.stringify(parameters)).length>12000)throw Error('参数合计超过 12 KB。');
      return parameters;
    }
    return {read, loadFiles, issueAt};
  }
  function pendingInput(task, events) {
    if(task?.status.state!=='working')return;
    const request=events.findLast(event=>event.kind==='step' && event.status==='needs_input');
    if(!request || events.some(event=>event.seq>request.seq && event.kind==='step' && event.step===request.step))return;
    return request;
  }
  function humanAction(host, task, events, submit) {
    const request=pendingInput(task,events);
    if(!request)return;
    const form=element('form','workflow-human-action');
    const dialog=request.dialog?element('dialog','plugin-dialog workflow-mail-dialog'):null;
    if(dialog)dialog.setAttribute('aria-label',request.label);
    text(form,'strong',dialog?request.label:request.label+' · 等待用户处理');
    if(request.actions)window.WorkflowCanvasUI.markdown(text(form,'div',''),request.prompt);
    else text(form,'p',request.prompt);
    if(Number.isFinite(request.expires_at)) {
      const deadline=new Date(request.expires_at*1000);
      text(form,'small','提交截止 '+deadline.toLocaleString('zh-CN',{hour12:false}),'hint');
    }
    const fields=request.fields.map(spec=>{
      const json=['object','list'].includes(spec.type);
      const field=control(form,spec.label || spec.name,json || !dialog && request.actions && spec.type==='text'?'textarea':spec.type==='boolean'?'select':'input','',
        spec.type==='boolean'?{'':'请选择',true:'是',false:'否'}:null);
      if(request.dialog==='mail_recipient'){
        field.type='email';field.autocomplete='email';field.maxLength=254;field.autofocus=true;
      }
      if(spec.type==='number'){field.type='number';field.step='any';}
      if(spec.default!==undefined && field.tagName!=='SELECT')field.placeholder=json?JSON.stringify(spec.default):String(spec.default);
      if(spec.type==='boolean' && spec.default!==undefined)field.value=String(spec.default);
      if(spec.required && spec.default===undefined)markRequired(field);
      if(json)text(field.parentElement,'small',spec.type==='list'?'JSON 列表':'JSON 对象','hint');
      return {spec,field,json};
    });
    const buttons=text(form,'div','','workflow-response-actions');
    for(const item of request.actions || [{label:fields.length?'提交并继续':'确认并继续',style:'primary'}]){
      const button=text(buttons,'button',item.label,'workflow-response-button '+item.style);
      button.type='submit';button.dataset.action=item.id || '';
      if(dialog && item.id==='skip')button.formNoValidate=true;
    }
    const actions=[...buttons.children];
    const feedback=text(form,'p','','warn');feedback.setAttribute('role','status');
    form.onsubmit=async event=>{
      event.preventDefault();
      const action=event.submitter || actions[0];
      if(action.disabled)return;
      feedback.textContent='';
      const values={};
      for(const {spec,field,json} of action.formNoValidate?[]:fields) {
        if(field.value==='')continue;
        try {values[spec.name]=json?JSON.parse(field.value):spec.type==='number'?field.valueAsNumber:
          spec.type==='boolean'?field.value==='true':field.value;}
        catch (_) {feedback.textContent=`${spec.label || spec.name} 的 JSON 格式无效`;field.focus();return;}
      }
      for(const button of actions)button.disabled=true;
      try {
        await submit({node:request.step,request_id:request.request_id,values,...(request.actions?{action:action.dataset.action}:{})});
        feedback.textContent='已提交，等待流程继续。';
        dialog?.close();
      }
      catch (error) {feedback.textContent=error.message;for(const button of actions)button.disabled=false;}
    };
    if(!dialog){host.append(form);return;}
    const reopen=text(host,'button',request.label,'btn');reopen.type='button';
    reopen.onclick=()=>dialog.showModal();
    dialog.append(form);host.append(dialog);
    queueMicrotask(()=>{if(dialog.isConnected && reopen.checkVisibility() && !dialog.open)dialog.showModal();});
  }
  return {groups, icon, modelChip, modelSettings, agentFeatures, llmOutputList, agentStrategies, toolBadge, label, appearance, isVariable, flowName, needsLibrary, knowledgeKinds, knowledgeCard, variableTypes, sourceTypes, branched, branchSummary, ports, inputPorts, outputs,
    defaults, summary, settings, types, typeMatches, references, acceptsReference, upstream, edgeField, toolEvent, humanAction, pendingInput, runFields, scheduleDefaults, triggerLabel,
    entryKind, entryNames, githubEvents, startConfig, variableEditors, repeatKinds, requestKinds};
})();
