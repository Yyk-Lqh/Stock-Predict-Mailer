/* The node library, port labels and variable-node configuration. */
window.WorkflowNodeUI = (() => {
  const multiKnowledge = 'knowledge-retrieval-v2';
  const knowledgeKinds = ['knowledge',multiKnowledge];
  const groups = [
    ['基础节点', '#446bc3', [['input','用户输入','↳'], ['llm','LLM','✦'], ['knowledge','知识检索','▤'],
      [multiKnowledge,'多库知识检索','▦'], ['analysis','Agent','◎'],
      ['answer','直接回复','↩'], ['output','输出','→'], ['validation','资料校验','✓'], ['merge','结果汇总','⋈'], ['forecast','预测归档','◷'],
      ['chart','图表','▥'], ['report','报告','▧'], ['delivery','邮件交付','✉']]],
    ['问题理解', '#258466', [['classifier','问题分类器','⋮']]],
    ['逻辑节点', '#327e92', [['branch','条件分支','⤴'], ['human','人工介入','◇'], ['iteration','迭代','↻'], ['loop','循环','∞']]],
    ['转换节点', '#7262ba', [['code','代码执行','⌘'], ['template','模板转换','¶'], ['aggregate','变量聚合器','⋈'],
      ['document','文档提取器','▤'], ['assign','变量赋值','='], ['extract','参数提取器','⊞']]],
    ['工具节点', '#966738', [['http','HTTP 请求','↗'], ['list','列表操作','≡'], ['retrieval','MCP 上下文','⌁'],
      ['database','数据库','▦'], ['tool','内置工具','⚙']]],
  ];
  const appearance = new Map(groups.flatMap(([,color,items]) => items.map(([kind,label,glyph]) => [kind,{color,label,glyph}])));
  for (const [kind,label,glyph] of [['model','模型','◎'],['trained','模型版本','◷'],['review','风险复核','✓'],['custom','自定义','◇']]) {
    appearance.set(kind,{color:'#687990',label,glyph});
  }
  const variableTypes = ['classifier','branch','template','aggregate','assign','extract','document','list','llm','answer','output',
    'human','iteration','loop','code','http',multiKnowledge];
  const sourceTypes = {classifier:'text',branch:'any',assign:'any',extract:'text',knowledge:'text',[multiKnowledge]:'text',document:'text',list:'list',
    output:'any',iteration:'list',loop:'any',code:'any',http:'object',tool:'object',analysis:'object'};
  const types = {text:'文本', number:'数值', boolean:'布尔', object:'对象', list:'列表', file:'单文件', file_list:'文件列表', any:'任意 JSON'};
  const typeMatches = (actual,expected,kind) => Boolean(actual) &&
    (!expected || actual==='any' || expected==='any' || actual===expected || kind==='document' && actual==='text' && expected==='file');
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
  const presenceBranch = node => node.data.type==='branch' &&
    configRows(node.data.config?.cases).every(item=>item.operation==='exists');
  function edgeField(node, edge) {
    const port=edge.output || 'value';
    return edge.field || (branched(node.data.type)?'label':node.data.type==='input' && port==='value'?'message':port);
  }
  const needsLibrary = graph => graph.nodes.some(node => [...knowledgeKinds,'document'].includes(node.data.type) || node.data.config?.vision ||
    (node.data.type==='input' && configRows(node.data.config?.fields).some(field=>files(field.type))));
  const element = (tag, name) => Object.assign(document.createElement(tag), {className:name || ''});
  function icon(kind, agent=false) {
    const node=element('span','workflow-node-glyph'), style=appearance.get(kind);
    if(kind==='llm')node.classList.add('workflow-llm-glyph');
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
  function modelChip(host,name,model) {
    const key=String(model || name);
    const logo=text(host,'span',/deepseek/i.test(key)?'':key.slice(0,1).toUpperCase(),'workflow-llm-provider');
    logo.classList.toggle('deepseek',/deepseek/i.test(key));
    logo.setAttribute('aria-hidden','true');
    text(host,'span',name,'workflow-llm-model-name');
    text(host,'span','CHAT','workflow-llm-card-mode');
    const capability=text(host,'span','','workflow-llm-model-capability');
    capability.title='聊天模型';capability.setAttribute('aria-hidden','true');
  }
  const label = kind => appearance.get(kind)?.label;
  function ports(node, variables) {
    const kind=node.data.type, cfg=node.data.config || {};
    if (variables && kind === 'output' || !variables && kind === 'delivery') return [];
    if (branched(kind)) return [...configRows(cfg.cases).map(item => ({id:item.id,label:item.label || '未命名出口'})),
      ...(cfg.fallback ? [{id:'default',label:'默认出口'}] : [])];
    return [{id:'value',label:'输出',type:variables?outputs(node,true).value || 'any':null},
      ...(variables?Object.entries(outputs(node,true)).filter(([id])=>id!=='value')
        .map(([id,type])=>({id,label:id,type})):[])];
  }
  function inputPorts(node,variables) {
    if(node.data.type==='input')return [];
    const kind=node.data.type, cfg=node.data.config || {};
    if(variables && kind==='output' && Array.isArray(cfg.fields))return cfg.fields.filter(field=>field?.name)
      .map(field=>({id:field.name,label:field.label || field.name,type:field.type,required:field.required}));
    if(variables && kind==='output' && Object.hasOwn(cfg,'template'))return [{id:'value',label:'依赖',type:'any'}];
    const type=kind==='assign' ? cfg.value_type || 'any' : kind==='document' ? (cfg.mode==='list'?'file_list':'file') :
      kind==='branch' && configRows(cfg.cases).some(item=>item.operation==='contains') ? 'text' : sourceTypes[kind];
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
      ...Object.fromEntries(configRows(cfg.fields).filter(field=>field.name).map(field=>[field.name,field.type]))};
    if (branched(kind)) return {selected:'text',label:'text'};
    if (kind === 'assign') return cfg.name ? {[cfg.name]:cfg.value_type} : {};
    if (knowledgeKinds.includes(kind)) return {hits:'list'};
    if (kind === 'document') return cfg.mode==='list'?{value:'list',source:'list',files:'file_list'}:{value:'text',source:'object',file:'file'};
    if (kind === 'aggregate') return {value:cfg.mode==='exclusive'?cfg.value_type || 'any':cfg.mode==='object'?'object':'list'};
    if (kind === 'list') return {value:cfg.operation==='item'?'any':'list'};
    if (kind === 'llm' || kind === 'analysis') return {value:cfg.format==='json'?'object':'text',
      ...Object.fromEntries(Object.values(kind==='llm'?llmPorts(cfg):agentPorts(cfg)).map(({id,type})=>[id,type])),
      ...Object.fromEntries(configRows(cfg.fields).filter(field=>field.name && field.name!=='value').map(field=>[field.name,field.type]))};
    if (kind === 'tool') return {value:'object'};
    if (kind === 'human') return {value:'object',...Object.fromEntries(configRows(cfg.fields)
      .filter(field=>field.name && field.name!=='value').map(field=>[field.name,field.type]))};
    if (kind === 'iteration') return {value:'list',processed:'number',skipped:'number'};
    if (kind === 'loop') return {value:'any',rounds:'number'};
    if (kind === 'code') return {value:cfg.value_type || 'any'};
    if (kind === 'http') return {value:'any',status:'number'};
    return {value:kind==='output'&&cfg.format==='json'?'any':'text'};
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
      const error=(kind==='llm'?llmPorts(cfg):kind==='analysis'?agentPorts(cfg):{}).error?.id;
      for (const [field,type] of Object.entries(outputs(node,true))) {
        if(error && ![...routes.get(node.id)].some(port=>(port===error)===(field===error)))continue;
        result.push({ref:node.id+'.'+field,type,kind:node.data.type,label:node.data.label+' · '+field+' · '+(types[type] || type)});
      }
    }
    return result;
  }
  function defaults(kind) {
    if (kind==='input' || kind==='extract') return {fields:[]};
    if (branched(kind)) return {source:'',cases:[{id:'case_'+crypto.randomUUID().slice(0,8),label:'类别 1',description:'',match:'',
      ...(kind==='branch'?{operation:'equals'}:{})}],fallback:true};
    return {template:{template:''},answer:{template:''},llm:{template:'',format:'text'},analysis:{template:'',format:'text',tools:[],source:''},
      tool:{binding:'',source:''},aggregate:{sources:[],empty:'omit'},
      assign:{source:'',name:'result',value_type:'text'},knowledge:{source:'',limit:4},
      [multiKnowledge]:{source:'',limit:4,libraries:['default'],retrieval:'inherit'},
      list:{source:'',operation:'slice',start:0,end:5},output:{source:'',format:'text'},
      human:{prompt:'请确认后继续。',fields:[],wait_seconds:300}, iteration:{source:'',expression:'item',limit:20,on_error:'stop'},
      loop:{source:'',expression:'state + 1',until:'state >= 10',limit:10}, code:{source:'',expression:'value',value_type:'text'},
      http:{source:'',target:'',timeout:10}}[kind] || {};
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
    if(kind==='human') return [cfg.prompt || '待配置 · 处理说明',`${cfg.wait_seconds ?? 300} 秒内确认`];
    if(kind==='iteration'||kind==='loop') return [kind==='iteration'?`最多 ${cfg.limit ?? 20} 项`:`最多 ${cfg.limit ?? 10} 轮`,cfg.expression].filter(Boolean);
    if(kind==='code') return [cfg.expression || '待配置 · 表达式',types[cfg.value_type]].filter(Boolean);
    if(kind==='http') return [cfg.target || '待配置 · 授权目标'];
    if(kind==='output') return [Object.hasOwn(cfg,'template')?'文本模板':Array.isArray(cfg.fields)?'返回 '+cfg.fields.length+' 个字段':
      cfg.source ? (cfg.format==='json'?'返回 JSON':'返回文本')+' · '+cfg.source.split('.').at(-1) : '选择返回变量或连接数据输入'];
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
    const options={'':'选择上游变量'};
    for(const item of refs) if(!expected || [expected].flat().includes(item.type) || item.type==='any') options[item.ref]=item.label;
    const wrongType=refs.find(item=>item.ref===value);
    const unavailable=value && !Object.hasOwn(options,value);
    if(unavailable) options[value]=(wrongType?'类型不匹配':'失效引用')+' · '+value;
    const field=control(host,title,'select',value || '',options);
    field.dataset.reference='';
    if(unavailable) {
      const message=text(field.parentElement,'small',wrongType ? `需要${[expected].flat().map(kind=>types[kind]).join('或')}，当前为${types[wrongType.type]}` : '请选择仍然可访问的上游字段。','warn');
      field.setAttribute('aria-invalid','true');
      field.addEventListener('change',()=>{
        field.toggleAttribute('aria-invalid',field.value===value);
        message.hidden=field.value!==value;
      });
    }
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
    const {items, state, inherited, source, manage, retry}=catalog;
    const options={'':'跟随工作区模型'};
    const caption=model=>`${model.name} · ${model.provider} / ${model.model}`;
    for(const model of items.filter(item=>item.enabled))options[model.id]=parameters?model.name:caption(model);
    const binding=cfg.model || cfg.shared_model;
    const saved=items.find(item=>item.id===binding);
    if(binding && !Object.hasOwn(options,binding)) {
      options[binding]=saved?`已停用 · ${caption(saved)}`:`已绑定 · ${binding}`;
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
      const format=output.querySelector('[data-config-key=format]');
      for(const [name,kind] of [['回复格式','format'],['读取链接','bool'],['内容安全检查','text'],['生成会话标题','bool']]) {
        const row=element('div','workflow-llm-param');
        const available=kind==='format', input=checkbox(row,name,available && format.value==='json');
        input.disabled=!available;
        if(!available)row.title='当前供应商适配器未声明此能力';
        if(available) {
          const value=control(row,'','select',format.value,{text:'文本',json:'JSON'});
          value.setAttribute('aria-label','回复格式');
          value.addEventListener('input',()=>{format.value=value.value;format.dispatchEvent(new Event('input',{bubbles:true}));});
          input.addEventListener('input',()=>{format.value=input.checked?'json':'text';format.dispatchEvent(new Event('input',{bubbles:true}));});
          format.addEventListener('input',()=>{value.value=format.value;input.checked=format.value==='json';});
        } else {
          const value=control(row,'','select','',{'':'未设置'});value.disabled=true;value.setAttribute('aria-label',name);
          if(kind==='bool')booleanParameter(row,value)(false,'false');
        }
        const anchor=kind==='format'?fields.find(item=>item.name==='enable_search')?.row:fields.find(item=>item.stop)?.row;
        parameters.insertBefore(row,anchor || null);
      }
      parameters.prepend(text(element('div'),'h4','参数'));
    }
    const sync=()=>{
      const id=select.value || inherited, profile=items.find(item=>item.id===id);
      const configured=profile?.provider==='mock' || (profile?.has_secret && modelConfigured(profile));
      if(alternate)alternate.value=select.value;
      for(const {field,chip} of previews) {
        chip.replaceChildren();
        field.classList.toggle('has-preview',Boolean(profile));
        if(profile)modelChip(chip,profile.name,profile.model);
      }
      select.disabled=state==='loading' && !binding;
      if(shared)shared.disabled=!select.value;
      status.textContent=state==='loading'?'正在读取模型配置…':state==='failed'?'模型配置读取失败，请重试。':
        id && !profile?`模型已删除 · ${id}。请重新选择。`:
        profile && !profile.enabled?`模型已停用 · ${caption(profile)}。请重新选择或在设置中启用。`:
        profile?`${select.value?(shared?.checked?'共享模型配置':'节点指定'):source} · ${caption(profile)}${configured?'':profile.has_secret?' · 缺少模型报价':' · 缺少 API Key'}`:
        items.some(item=>item.enabled)?'尚未配置继承模型。请选择指定模型或设置工作区默认模型。':'工作区暂无启用的模型。';
      status.toggleAttribute('data-problem',state!=='ready' || !profile?.enabled || !configured);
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
  function modelStrategy(host, kind, cfg, models, readers) {
    const extract=kind==='extract', action=extract?'提取':'分类', local=extract?'json':'keyword';
    const strategy=control(host,action+'方式','select',cfg.strategy || local,{[local]:extract?'JSON 解析':'关键词匹配',model:'模型'+action});
    const active=()=>strategy.value==='model';
    const hint=text(host,'small','','hint'), area=element('div');
    host.append(area);
    const binding=modelSettings(area,null,null,cfg,models,action+'模型');
    const instruction=control(area,action+'指令（可选）','textarea',cfg.instruction);
    instruction.maxLength=1000;
    instruction.dataset.configKey='instruction';strategy.dataset.configKey='strategy';
    readers.strategy=()=>strategy.value===local&&!cfg.strategy?undefined:strategy.value;
    readers.model=()=>active()?binding.model():undefined;
    readers.instruction=()=>active()?(instruction.value.trim() || undefined):undefined;
    const sync=()=>{
      area.hidden=!active();
      hint.textContent=active()?(extract?'上游文本和字段定义会发送给所选模型。':'上游文本和分类说明会发送给所选模型。'):
        extract?'输入为 JSON 对象文本，只读取已声明字段。':'按显示顺序使用首个匹配出口。';
    };
    strategy.addEventListener('input',sync);sync();
    return strategy;
  }
  function templateField(host, label, value, refs, required=false, compact=false, draftPrompt) {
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
        const area=templateField(dialog,label,template.value,refs,required);area.rows=15;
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
      template.setRangeText('{{'+picker.value+'}}',template.selectionStart,template.selectionEnd,'end');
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
    const legacy=element('div','workflow-llm-messages'), ordered=element('div','workflow-llm-messages');
    host.append(legacy,ordered);
    let editing=Array.isArray(cfg.messages);
    legacy.hidden=editing;ordered.hidden=!editing;
    const rows=[], fields={};
    for(const [name,label] of [['system','SYSTEM'],['template','USER'],['assistant','ASSISTANT']]) {
      fields[name]=templateField(legacy,label,cfg[name],refs,name==='template',true,draftPrompt);
      fields[name].dataset.configKey=name;
      readers[name]=()=>editing?undefined:fields[name].value.trim()?fields[name].value:
        name==='template'?fields[name].value:undefined;
    }
    const append=initial=>editableRows(ordered,'消息',initial,(row,item)=>{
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
    if(editing)append(cfg.messages);
    else {
      const convert=text(legacy,'button','＋ 添加消息');convert.type='button';convert.dataset.llmConvert='';convert.onclick=()=>{
        editing=true;legacy.hidden=true;ordered.hidden=false;
        append([['system','system'],['assistant','assistant'],['template','user']]
          .filter(([name])=>name==='template' || fields[name].value.trim())
          .map(([name,role])=>({role,mode:'plain',content:fields[name].value})));
        ordered.querySelector('fieldset > button').click();
      };
    }
    readers.messages=draft=>editing?rows[0](draft):undefined;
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
  function agentFeatures(sections,cfg,refs,models,readers) {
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
      const id=sections.model.querySelector('[data-config-key=model]').value || models.inherited;
      strategyName.textContent=agentStrategies[strategy.value];
      for(const option of strategyOptions)option.choice.setAttribute('aria-pressed',String(option.id===strategy.value));
      if(sections.toolSource)sections.toolSource.hidden=strategy.value!=='fixed' && !cfg.source;
      nativeHint.hidden=strategy.value!=='function_calling' ||
        Boolean(models.items.find(item=>item.id===id)?.workflow_capabilities?.includes('tool_calls'));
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
    const allowed=connect(sections.allowed,'allowed_tools',refs,cfg.allowed_tools,'list');
    readers.allowed_tools=()=>allowed.value || undefined;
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
    const selected=new Map(configRows(cfg.tools).map(id=>[id,!configRows(cfg.disabled_tools).includes(id)]));
    let catalog=null, loadError=null;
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
      if(!selected.size)text(list,'small','请选择已授权的只读 MCP 工具。','hint');
      for(const [id,enabled] of selected) {
        const name=catalog?.[id] || id.split(':').at(-1), row=text(list,'div','','workflow-agent-tool-row');
        toolBadge(row,name,id);
        const labels=text(row,'span','','workflow-agent-tool-title');
        const [service,tool]=name.split(' · ');
        text(labels,'small',tool?service.toUpperCase():'MCP');
        text(labels,'span',catalog && !Object.hasOwn(catalog,id)?'授权已失效 · '+name:tool || name);
        const toggle=checkbox(row,'',enabled);toggle.setAttribute('aria-label','启用 '+name);
        toggle.oninput=()=>{selected.set(id,toggle.checked);count.textContent=
          Array.from(selected.values()).filter(Boolean).length+'/'+selected.size+' 启用';};
        const remove=text(row,'button','×');remove.type='button';remove.setAttribute('aria-label','删除 '+name);
        remove.onclick=()=>{selected.delete(id);drawTools();change();};
      }
    }
    add.onclick=()=>{drawChoices();picker.showPopover();search.focus();};
    search.addEventListener('input',event=>{event.stopPropagation();drawChoices();});
    api('workflows/tools/mcp').then(({bindings})=>{
      catalog=bindings;
      agentToolNames.clear();for(const [id,name] of Object.entries(bindings))agentToolNames.set(id,name);
      for(const icon of document.querySelectorAll('.workflow-agent-card-tools [data-agent-tool]'))
        styleToolBadge(icon,agentToolNames.get(icon.dataset.agentTool) || 'MCP');
      drawTools();drawChoices();
    })
      .catch(error=>{loadError=error.message;drawChoices();});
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
    readers.instruction_mode=()=>jinja.checked?'jinja2':undefined;
    const context=connect(sections.context,'context',refs.filter(item=>knowledgeKinds.includes(item.kind)),cfg.context,'list');
    readers.context=()=>context.value || undefined;
    const query=templateField(sections.query,'查询',cfg.template,refs,true,true);
    sections.query.querySelector('.workflow-llm-message-role').append(query.parentElement.querySelector('.workflow-required'));
    agentPromptPreview(query,refs);
    query.dataset.configKey='template';
    readers.template=()=>query.value;
    const file=connect(sections.files,'vision.source',refs.filter(item=>files(item.type)),cfg.vision?.source,['file','file_list']);
    readers.vision=()=>file.value?{source:file.value,detail:cfg.vision?.detail || 'auto'}:undefined;
    const iterations=control(sections.iterations,'','input',cfg.max_iterations ?? 3);
    iterations.type='number';iterations.min=1;iterations.max=10;iterations.step=1;
    iterations.dataset.configKey='max_iterations';iterations.setAttribute('aria-label','最大迭代次数');
    const slider=element('input');slider.type='range';slider.min=1;slider.max=10;slider.value=iterations.value;
    slider.setAttribute('aria-label','最大迭代次数滑块');
    sections.iterations.insertBefore(slider,iterations.parentElement);
    slider.oninput=()=>{iterations.value=slider.value;};
    iterations.oninput=()=>{slider.value=iterations.value;};
    readers.max_iterations=draft=>draft && !iterations.value?'':Number(iterations.value);
    const failureTitle=text(sections.failure,'div','','workflow-llm-section-title');
    failureTitle.append(sections.failure.querySelector('h4'));sections.failure.prepend(failureTitle);
    const error=control(failureTitle,'','select',cfg.on_error?.mode || 'stop',{stop:'无',default:'默认值',branch:'异常分支'});
    error.setAttribute('aria-label','异常处理');error.dataset.configKey='on_error';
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

  function settings(host, node, graph, config, {inputs=host, options={}, sections={}, models}={}) {
    const kind=node.data.type, cfg={...defaults(kind),...config}, refs=upstream(graph,node.id);
    const readers={};
    const modelNode=['llm','analysis'].includes(kind);
    const usesTool=['analysis','tool'].includes(kind);
    const output=sections.output || host;
    const named=modelNode || kind==='output'?checkbox(output,modelNode?'校验 JSON 字段':'返回多个字段',Array.isArray(cfg.fields)):null;
    const compose=kind==='output'?checkbox(host,'使用文本模板',Object.hasOwn(config,'template')):null;
    if(compose) {
      const sync=()=>{
        compose.disabled=named.checked;
        named.disabled=compose.checked;
      };
      compose.addEventListener('input',sync);named.addEventListener('input',sync);sync();
    }
    const read=(name,field,convert=x=>x)=>{
      field.dataset.configKey=name;
      readers[name]=draft=>convert(field.value,draft);
    };
    const strategy=['classifier','extract'].includes(kind)?modelStrategy(host,kind,cfg,models,readers):null;
    if(kind==='input') {
      const mode=control(host,'入口方式','select',entryKind(cfg),entryNames);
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
    if(kind==='input'||kind==='extract'||kind==='human'||named) {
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
    if(kind==='document') {
      const mode=control(host,'读取方式','select',cfg.mode,{single:'单文件',list:'文件列表'});
      if(!cfg.mode)mode.value='single';
      read('mode',mode,value=>value==='single' && !config.mode?undefined:value);
      const slot=element('div');inputs.append(slot);
      let source;
      const update=()=>{
        const value=source?.value ?? cfg.source;
        slot.replaceChildren();
        source=refField(slot,'上游文件引用',refs,value,mode.value==='list'?'file_list':['file','text']);
        source.dataset.configKey='source';
      };
      update();mode.addEventListener('input',update);
      text(inputs,'p','请选择已解析的文本资料。仅供模型使用的图片附件无法提取文本。','hint');
      readers.source=()=>source.value;
    } else if(Object.hasOwn(sourceTypes,kind)) {
      const expected=sourceTypes[kind];
      const optional=kind==='http' || usesTool;
      const source=refField(inputs,optional?'参数对象（可留空）':'上游变量',refs,cfg.source,expected==='any'?null:expected);
      const linked=graph.edges.some(edge=>edge.target===node.id&&edge.input==='source');
      if(!linked && !optional)markRequired(source);
      const update=()=>{
        source.closest('label').hidden=kind==='output' && Boolean(named?.checked || compose?.checked);
        source.disabled=source.closest('label').hidden;
      };
      named?.addEventListener('input',update);compose?.addEventListener('input',update);update();
      read('source',source,value=>source.disabled?undefined:value);
      if(!refs.length && !optional)text(inputs,'p','先连接产生变量的上游节点。','hint');
    }
    if(branched(kind)) {
      const rows=[];
      const comparisonSource=inputs.querySelector('[data-config-key="source"]');
      const semantic=()=>strategy?.value==='model';
      if(!strategy)text(host,'small','按显示顺序使用首个匹配出口。','hint');
      editableRows(host,kind==='classifier'?'分类出口':'条件出口',cfg.cases || [],(row,item)=>{
        const title=control(row,'出口名称','input',item.label);
        markRequired(title);title.maxLength=80;
        const description=control(row,'说明','input',item.description);
        description.maxLength=200;
        const op=kind==='branch'?control(row,'判断','select',item.operation,{equals:'等于（JSON）',contains:'文本包含',exists:'变量存在'}):null;
        const value=control(row,kind==='classifier'?'关键词（逗号分隔）':'匹配值','input',
          item.matchRaw ?? (op?.value==='equals'&&item.match!==undefined?JSON.stringify(item.match):item.match));
        title.dataset.configKey='cases';value.dataset.configKey='match';
        markRequired(value);
        const updateOperation=()=>{
          value.disabled=value.closest('label').hidden=semantic() || op?.value==='exists';
          description.required=semantic();
          if(!op)return;
          const type=refs.find(ref=>ref.ref===comparisonSource?.value)?.type;
          const contains=op.querySelector('[value="contains"]');
          contains.disabled=Boolean(type && !['text','any'].includes(type) && op.value!=='contains');
          value.placeholder=op.value==='equals'?({text:'"示例"',number:'0',boolean:'false',object:'{}',list:'[]'}[type] || 'JSON 值'):'';
        };
        if(op){op.oninput=updateOperation;comparisonSource?.addEventListener('input',updateOperation);}
        else {value.maxLength=240;strategy.addEventListener('input',updateOperation);}
        updateOperation();
        return draft=>{
          if(!draft && semantic() && !description.value.trim()) {
            throw Object.assign(Error('请填写分类说明。'),{field:description});
          }
          return {id:item.id,label:title.value.trim(),description:description.value.trim(),
            ...(op?{operation:op.value}:{}),...(op?.value==='exists'?{}:op?.value==='equals' ?
              (draft ? {matchRaw:value.value}:{match:jsonField(value)}) : {match:value.value})};
        };
      },()=>({id:'case_'+crypto.randomUUID().slice(0,8),label:'新出口',operation:'equals'}),8,rows,
      item=>[item.label||'未命名出口',item.description].filter(Boolean).join(' · '));
      readers.cases=rows[0];
      const fallback=checkbox(host,'启用默认出口',cfg.fallback);
      readers.fallback=()=>fallback.checked;
    }
    if(kind==='template'||kind==='answer'||compose) {
      const area=compose?element('div'):sections.prompt || host;
      if(compose) {
        host.append(area);area.hidden=!compose.checked;
        compose.addEventListener('input',()=>{area.hidden=!compose.checked;});
      }
      const template=templateField(area,kind==='llm'?'用户提示词':modelNode?'提示词':kind==='answer'?'回复文本':'模板',cfg.template,refs,true);
      read('template',template,value=>compose && !compose.checked?undefined:value);
      if(kind==='template'||kind==='answer')text(area,'small','使用 {{节点ID.字段名}} 插入上游值。对象和列表按 JSON 渲染，可单节点调试预览。','hint');
    }
    if(kind==='llm') {
      llmMessages(sections.prompt,cfg,refs,readers,
        description=>models.promptDraft(sections.model.querySelector('[data-config-key=model]').value,description));
      const context=refField(sections.context,'',refs.filter(item=>knowledgeKinds.includes(item.kind) && item.ref.endsWith('.hits')),cfg.context,'list');
      context.setAttribute('aria-label','知识检索结果');
      context.options[0].textContent='{x}  设置变量值';
      read('context',context,value=>value||undefined);
      context.title='检索片段会随本节点请求发送给模型，来源记录在上次运行';
    }
    if(modelNode||kind==='output') {
      const format=control(output,'输出格式','select',cfg.format,{text:'文本',json:'结构化 JSON'});
      const update=()=>{format.disabled=Boolean(named?.checked || compose?.checked);};
      named?.addEventListener('input',update);compose?.addEventListener('input',update);update();
      read('format',format,value=>named?.checked?'json':compose?.checked?'text':value);
    }
    if(modelNode) Object.assign(readers,modelSettings(sections.model,sections.modelParameters,output,cfg,models));
    if(kind==='llm')llmFeatures(sections,cfg,refs,models,readers);
    if(kind==='analysis')agentFeatures(sections,cfg,refs,models,readers);
    if(kind==='tool') {
      const select=control(host,'授权工具','select','',{'':'请选择'});
      const current=[cfg.binding].filter(Boolean);
      for(const item of current)select.append(new Option(item,item,true,true));
      read('binding',select);
      const status=text(host,'small', '工具参数使用上游 JSON 对象，留空时传入空对象。','hint');
      api('workflows/tools/mcp').then(({bindings})=>{
        for(const [id,label] of Object.entries(bindings)) {
          const option=Array.from(select.options).find(item=>item.value===id);
          if(option)option.textContent=label;
          else select.append(new Option(label,id));
        }
        const invalid=current.filter(id=>!Object.hasOwn(bindings,id));
        for(const option of select.options)if(invalid.includes(option.value))option.textContent='授权已失效 · '+option.value;
        if(invalid.length)status.textContent='已保存的工具绑定失效。请重新授权或选择可用工具。';
        else if(!Object.keys(bindings).length)status.textContent='工作区暂无授权的只读 MCP 工具。';
      }).catch(error=>{status.textContent=error.message;});
    }
    if(kind==='aggregate') {
      const mode=control(host,'汇合方式','select',cfg.mode || 'list',{list:'列表聚合',exclusive:'互斥分支 · 单值',object:'命名对象'});
      read('mode',mode,value=>value==='list'&&!cfg.mode?undefined:value);
      const valueType=control(host,'汇合输出类型','select',cfg.value_type || 'text',valueTypes);
      read('value_type',valueType,value=>mode.value==='exclusive'?value:undefined);
      const sources=[], entries=[];
      const sourceList=element('div'), namedList=element('div');
      host.append(sourceList,namedList);
      editableRows(sourceList,'聚合来源',cfg.sources || [],(row,ref)=>{
        const input=refField(row,'上游变量',refs,ref);
        return ()=>input.value;
      },()=>'',12,sources,ref=>refs.find(item=>item.ref===ref)?.label || ref || '选择来源');
      editableRows(namedList,'命名来源',cfg.entries || [],(row,item)=>{
        const name=control(row,'结果键','input',item.name);
        name.maxLength=40;name.dataset.configKey='entries';
        const source=refField(row,'上游变量',refs,item.source);
        return ()=>({name:name.value.trim(),source:source.value});
      },()=>({name:'',source:''}),12,entries,item=>item.name || '命名来源');
      readers.sources=draft=>mode.value==='object'?undefined:sources[0](draft);
      readers.entries=draft=>mode.value==='object'?entries[0](draft):undefined;
      const empty=control(host,'缺失的来源','select',cfg.empty,{omit:'省略',null:'保留 null',error:'报错'});
      read('empty',empty,value=>mode.value==='exclusive'?'omit':value);
      const hint=text(host,'p','','hint');
      const update=()=>{
        valueType.closest('label').hidden=mode.value!=='exclusive';
        empty.closest('label').hidden=mode.value==='exclusive';
        sourceList.hidden=mode.value==='object';
        namedList.hidden=mode.value!=='object';
        hint.textContent=mode.value==='exclusive'?'读取本次激活分支的一个同类型值。':
          mode.value==='object'?'按唯一键收集连接的上游结果。缺失值按所选规则处理。':'按配置或连线顺序收集本轮结果。';
      };
      update();mode.addEventListener('input',update);
    }
    if(kind==='assign') {
      read('name',control(host,'目标变量名','input',cfg.name));
      read('value_type',control(host,'目标类型','select',cfg.value_type,Object.fromEntries(Object.entries(types).slice(0,5))));
      text(host,'p','作用域为本次运行的后续节点。','hint');
    }
    if(knowledgeKinds.includes(kind)) {
      const limit=control(host,'检索条数（1–8）','input',cfg.limit);
      limit.type='number';limit.min=1;limit.max=8;limit.required=true;
      read('limit',limit,(value,draft)=>draft?value:Number(value));
      const multiple=kind===multiKnowledge;
      const options=new Map([['default','所选资料范围的默认知识库']]);
      const choices=[];
      const draw=(parent,value)=>{
        const field=control(parent,'知识库','select',value);
        const refresh=selected=>{
          field.replaceChildren(...(multiple?[new Option('请选择知识库','')]:[]),
            ...Array.from(options,([id,name])=>new Option(name,id)));
          if(selected&&!options.has(selected))field.append(new Option('已保存的知识库 · '+selected,selected));
          field.value=selected;
        };
        refresh(value);choices.push({field,refresh});return field;
      };
      if(multiple) {
        const readRows=[];
        editableRows(host,'知识库',cfg.libraries,(row,id)=>{
          const field=draw(row,id);field.dataset.configKey='libraries';markRequired(field);
          return ()=>field.value;
        },()=>'',10,readRows,id=>options.get(id) || id || '选择知识库');
        readers.libraries=draft=>{
          const libraries=readRows[0](draft);
          if(!draft && (!libraries.length || new Set(libraries).size!==libraries.length))
            throw Error('请选择 1 至 10 个不同的知识库。');
          return libraries;
        };
        read('retrieval',control(host,'检索方式','select',cfg.retrieval,
          {inherit:'沿用各库设置',auto:'自动检索',lexical:'词法检索'}));
        text(host,'p','各库命中按排名轮流进入结果，库顺序用于同名次排序。','hint');
      } else {
        read('library',draw(host,cfg.library || 'default'),value=>value==='default'&&!cfg.library?undefined:value);
      }
      const status=text(host,'p','正在读取当前资料范围的知识库…','hint');
      status.role='status';
      api('knowledge/libraries','GET',undefined,undefined,AnalysisMode.capture()).then(result=>{
        for(const item of result.items)if(item.id!=='default')options.set(item.id,item.name);
        const active=choices.filter(({field})=>host.contains(field));
        for(const {field,refresh} of active)refresh(field.value);
        for(const {field} of active) {
          const header=field.closest('details.workflow-config-row')?.querySelector('summary');
          if(header)header.textContent=options.get(field.value) || field.value || '选择知识库';
        }
        status.textContent=active.some(({field})=>field.value&&!options.has(field.value))?
          '当前资料范围无法访问已绑定知识库。请核对授权或重新选择。':'';
      }).catch(error=>{status.textContent=error.message;});
      for(const [key,label] of [['as_of','截止日期（默认运行日）'],['start_date','起始日期（可留空）']]) {
        const day=control(host,label,'input',cfg[key]);day.type='date';day.value=cfg[key] || '';
        read(key,day,value=>value || undefined);
      }
      for(const [key,label,max] of [['stock_code','股票代码过滤（可留空）',80],['entity','实体过滤（可留空）',200]]) {
        const filter=control(host,label,'input',cfg[key]);filter.maxLength=max;
        read(key,filter,value=>value.trim() || undefined);
      }
    }
    if(kind==='document') text(host,'p','从所选资料范围读取已处理的文件，输出提取文本与来源版本。','hint');
    const integer=(key,label,min,max)=>{
      const field=control(host,label,'input',cfg[key]);
      field.type='number';field.min=min;field.max=max;markRequired(field);
      read(key,field,(value,draft)=>draft?value:Number(value));
    };
    const expression=(key,label)=>{
      const field=control(host,label,'textarea',cfg[key]);
      field.maxLength=1000;markRequired(field);read(key,field,value=>value.trim());
    };
    if(kind==='human') {
      const prompt=control(host,'处理说明','textarea',cfg.prompt);prompt.maxLength=400;markRequired(prompt);
      read('prompt',prompt,value=>value.trim());
      integer('wait_seconds','等待时限（秒）',5,900);
      text(host,'p','未定义字段时仅要求确认。等待期间可取消运行。','hint');
    }
    if(['iteration','loop','code'].includes(kind)) {
      expression('expression',{iteration:'逐项计算',loop:'更新状态',code:'计算表达式'}[kind]);
      text(host,'p',{
        code:'value 为上游值。示例：value["price"] * 2。支持字面量、索引、算术、比较和条件。',
        iteration:'item 为当前项，index 从 0 开始。空列表返回空列表。示例：item * 2。',
        loop:'state 为当前状态，round 为已执行轮数。每轮更新前检查停止条件，初始轮数为 0。'
      }[kind],'hint');
    }
    if(kind==='iteration') {
      integer('limit','最大项数',1,50);
      read('on_error',control(host,'单项失败时','select',cfg.on_error,{stop:'停止执行',skip:'跳过该项'}));
    }
    if(kind==='loop') {
      expression('until','停止条件（布尔值）');
      integer('limit','最大轮数',1,50);
    }
    if(kind==='code') read('value_type',control(host,'输出类型','select',cfg.value_type,Object.fromEntries(Object.entries(types).slice(0,5))));
    if(kind==='http') {
      const targets=Object.fromEntries(Object.entries(options).map(([id,target])=>[id,`${target.method} · ${id}`]));
      if(cfg.target && !Object.hasOwn(targets,cfg.target))targets[cfg.target]='目标授权已失效 · '+cfg.target;
      const target=control(host,'授权目标','select',cfg.target,{'':'选择 HTTP 目标',...targets});
      markRequired(target);read('target',target);
      if(!Object.keys(options).length)text(host,'p','还没有授权目标。请在控制台服务端配置 STOCK_PREDICT_MAILER_WORKFLOW_HTTP_TARGETS。','hint');
      integer('timeout','请求超时（秒）',1,30);
    }
    if(kind==='list') {
      const operation=control(host,'操作','select',cfg.operation,{filter:'等值筛选',sort:'升序',slice:'切片',item:'取值'});
      read('operation',operation);
      const start=control(host,'起始或取值索引','input',cfg.start), end=control(host,'切片结束索引','input',cfg.end);
      for(const field of [start,end]) {field.type='number';field.min=-200;field.max=200;}
      read('start',start,(value,draft)=>draft?value:Number(value));
      read('end',end,(value,draft)=>draft?value:Number(value));
      const filter=control(host,'筛选值（JSON）','input',cfg.valueRaw ?? (cfg.value===undefined?'':JSON.stringify(cfg.value)));
      filter.dataset.configKey='value';
      const relevant=()=>{
        start.disabled=start.closest('label').hidden=!['item','slice'].includes(operation.value);
        end.disabled=end.closest('label').hidden=operation.value!=='slice';
        filter.closest('label').hidden=operation.value!=='filter';
      };
      operation.oninput=relevant;relevant();
      readers.value=draft=>draft?undefined:operation.value==='filter'?jsonField(filter):cfg.value;
      readers.valueRaw=draft=>draft?filter.value:undefined;
      text(host,'p','筛选、排序和切片对空列表返回空列表，越界取值返回 null。','hint');
    }
    return draft=>Object.fromEntries(Object.entries(readers).map(([name,get])=>[name,get(draft)]).filter(([,value])=>value!==undefined));
  }
  function references(config) {
    const templates=[config?.template,config?.system,config?.assistant,config?.instruction,...configRows(config?.messages).map(item=>item.content)];
    const jinja=[...configRows(config?.messages),{mode:config?.instruction_mode,content:config?.instruction}].filter(item=>item.mode==='jinja2').flatMap(item=>
      Array.from(String(item.content || '').matchAll(/\bvars\s*\[\s*['"]([\w-]+\.[\w-]+)['"]\s*\]/g),match=>match[1]));
    return [config?.source,config?.context,config?.allowed_tools,config?.vision?.source,...configRows(config?.sources),...configRows(config?.entries).map(entry=>entry.source),...templates.flatMap(value=>
      Array.from(String(value || '').matchAll(/\{\{\s*([\w-]+\.[\w-]+)\s*\}\}/g),match=>match[1])),...jinja].filter(Boolean);
  }
  function acceptsReference(node, config, ref, type) {
    if (!type) return false;
    if (config?.vision?.source===ref) return files(type);
    const expected=[config?.context,config?.allowed_tools].includes(ref)?'list':config?.source===ref?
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
  function humanAction(host, task, events, submit) {
    if(task?.status.state!=='working')return;
    const request=events.findLast(event=>event.kind==='step' && event.status==='needs_input');
    if(!request || events.some(event=>event.seq>request.seq && event.kind==='step' && event.step===request.step))return;
    const form=element('form','workflow-human-action');
    text(form,'strong',request.label+' · 等待用户处理');
    text(form,'p',request.prompt);
    if(Number.isFinite(request.expires_at)) {
      const deadline=new Date(request.expires_at*1000);
      text(form,'small','提交截止 '+deadline.toLocaleString('zh-CN',{hour12:false}),'hint');
    }
    const fields=request.fields.map(spec=>{
      const json=['object','list'].includes(spec.type);
      const field=control(form,spec.label || spec.name,json?'textarea':spec.type==='boolean'?'select':'input','',
        spec.type==='boolean'?{'':'请选择',true:'是',false:'否'}:null);
      if(spec.type==='number'){field.type='number';field.step='any';}
      if(spec.default!==undefined && field.tagName!=='SELECT')field.placeholder=json?JSON.stringify(spec.default):String(spec.default);
      if(spec.type==='boolean' && spec.default!==undefined)field.value=String(spec.default);
      if(spec.required && spec.default===undefined)markRequired(field);
      if(json)text(field.parentElement,'small',spec.type==='list'?'JSON 列表':'JSON 对象','hint');
      return {spec,field,json};
    });
    const action=text(form,'button',fields.length?'提交并继续':'确认并继续','btn tiny');
    action.type='submit';
    const feedback=text(form,'p','','warn');feedback.setAttribute('role','status');
    form.onsubmit=async event=>{
      event.preventDefault();
      if(action.disabled)return;
      feedback.textContent='';
      const values={};
      for(const {spec,field,json} of fields) {
        if(field.value==='')continue;
        try {values[spec.name]=json?JSON.parse(field.value):spec.type==='number'?field.valueAsNumber:
          spec.type==='boolean'?field.value==='true':field.value;}
        catch (_) {feedback.textContent=`${spec.label || spec.name} 的 JSON 格式无效`;field.focus();return;}
      }
      action.disabled=true;
      try {await submit({node:request.step,request_id:request.request_id,values});feedback.textContent='已提交，等待流程继续。';}
      catch (error) {feedback.textContent=error.message;action.disabled=false;}
    };
    host.append(form);
  }
  return {groups, icon, modelChip, llmOutputList, agentStrategies, toolBadge, label, appearance, isVariable, flowName, needsLibrary, variableTypes, sourceTypes, branched, ports, inputPorts, outputs,
    defaults, summary, settings, types, typeMatches, references, acceptsReference, upstream, edgeField, toolEvent, humanAction, runFields, scheduleDefaults, triggerLabel,
    entryKind, entryNames, githubEvents, startConfig};
})();
