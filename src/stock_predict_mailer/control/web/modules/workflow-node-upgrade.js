/* Convert editable workflows to current node configuration without changing recorded runs. */
window.WorkflowNodeUpgrade = (() => {
  const reference=/^[\w-]+\.[A-Za-z_]\w*$/;
  const placeholder=/\{\{\s*([\w-]+\.[A-Za-z_]\w*)\s*\}\}/g;
  const rows=value=>Array.isArray(value)?value:[];
  const nodeUI=()=>window.WorkflowNodeUI;

  function jinja(template) {
    if(typeof template!=='string')return '';
    return template.replace(placeholder,(_,ref)=>'{{ vars['+JSON.stringify(ref)+'] | workflow_json }}')
      .replace(/\{%|\{#/g,part=>'{{ '+JSON.stringify(part)+' }}');
  }

  function edgeSources(graph) {
    const nodes=new Map(graph.nodes.map(node=>[node.id,node]));
    const inputs=new Map();
    for(const edge of graph.edges){
      if(!edge.input || edge.input==='value' || !nodes.has(edge.source))continue;
      const ref=edge.source+'.'+nodeUI().edgeField(nodes.get(edge.source),edge);
      const key=edge.target+'.'+edge.input;
      if(!inputs.has(key))inputs.set(key,[]);
      inputs.get(key).push(ref);
    }
    return (id,port)=>{const refs=inputs.get(id+'.'+port);return refs?refs.length===1?refs[0]:null:undefined;};
  }

  function convert(node, inputs) {
    const kind=node.data.type, cfg=node.data.config || {};
    if(kind==='llm' && !Array.isArray(cfg.messages)){
      const {system,assistant,template,...rest}=cfg;
      const messages=[['system',system],['assistant',assistant],['user',template]]
        .filter(([role,content])=>role==='user' || typeof content==='string' && content.trim())
        .map(([role,content])=>({role,mode:'plain',content:content || ''}));
      return {...rest,messages};
    }
    if(kind==='analysis' && !cfg.strategy)return {...cfg,strategy:'fixed'};
    if(kind==='classifier' && cfg.strategy!=='model'){
      return {...cfg,strategy:'model',cases:rows(cfg.cases).map(item=>{
        if(!item || typeof item!=='object')return item;
        const {match,...data}=item;
        return {...data,description:[data.description || data.label,match && '参考关键词：'+match].filter(Boolean).join('\n').slice(0,200)};
      })};
    }
    if(kind==='branch' && Array.isArray(cfg.cases) && cfg.cases.some(item=>item && !Array.isArray(item.conditions))){
      return {...cfg,cases:cfg.cases.map(item=>{
        if(!item || Array.isArray(item.conditions))return item;
        const {id,label,operation,match}=item;
        return {id,label,logic:'and',conditions:[{operation,...(operation!=='exists' && match!==undefined?{match}:{})}]};
      })};
    }
    if(kind==='knowledge' && !Array.isArray(cfg.libraries)){
      const {library,...rest}=cfg;
      return {...rest,libraries:[library || 'default']};
    }
    if(kind==='human' && !Array.isArray(cfg.actions)){
      let id='confirm';
      while(rows(cfg.fields).some(item=>item?.name===id))id+='1';
      return {...cfg,channel:'webapp',actions:[{id,label:rows(cfg.fields).length?'提交并继续':'确认并继续',style:'primary'}]};
    }
    if(kind==='template' && cfg.mode!=='jinja2')return {...cfg,mode:'jinja2',bindings:[],template:jinja(cfg.template)};
    if(kind==='code' && typeof cfg.program!=='string'){
      const linked=inputs(node.id,'source'), source=(linked===undefined?cfg.source:linked) || '';
      const expression=typeof cfg.expression==='string'?cfg.expression.trim():'';
      return {bindings:[{name:'value',source}],fields:[{name:'result',type:cfg.value_type || 'text',required:true}],
        program:'def main(value):\n    return {"result": (\n        '+expression.replaceAll('\n','\n        ')+'\n    )}'};
    }
    if(kind==='output' && !Array.isArray(cfg.fields)){
      const linked=inputs(node.id,'source'), source=linked===undefined?cfg.source:linked;
      const template=cfg.template ?? (cfg.format==='text' && source?'{{'+source+'}}':undefined);
      return {format:'json',fields:[{name:'result',type:template===undefined?'any':'text',required:true,
        ...(template===undefined?{source:source || ''}:{template})}]};
    }
    return cfg;
  }

  function rewriteReferences(config, aliases) {
    if(!aliases.size)return config;
    const ref=value=>aliases.get(value) || value;
    const template=value=>typeof value==='string'?value
      .replace(placeholder,(whole,key)=>aliases.has(key)?'{{'+aliases.get(key)+'}}':whole)
      .replace(/(\bvars\s*\[\s*['"])([\w-]+\.[A-Za-z_]\w*)(['"]\s*\])/g,(_,start,key,end)=>start+ref(key)+end):value;
    for(const key of ['source','context','allowed_tools'])if(reference.test(config[key] || ''))config[key]=ref(config[key]);
    for(const key of ['template','instruction','system','assistant','prompt'])if(typeof config[key]==='string')config[key]=template(config[key]);
    if(config.vision?.source)config.vision.source=ref(config.vision.source);
    if(config.body?.source)config.body.source=ref(config.body.source);
    if(config.pipeline?.filter?.ref)config.pipeline.filter.ref=ref(config.pipeline.filter.ref);
    if(typeof config.body?.content==='string')config.body.content=template(config.body.content);
    for(const key of ['headers','query'])for(const row of rows(config[key]))if(typeof row?.value==='string')row.value=template(row.value);
    if(Array.isArray(config.sources))config.sources=config.sources.map(ref);
    for(const group of rows(config.groups))if(Array.isArray(group?.sources))group.sources=group.sources.map(ref);
    for(const rule of rows(config.conditions)){
      if(typeof rule?.source==='string' && !rule.source.startsWith('local.'))rule.source=ref(rule.source);
      if(typeof rule?.compare_ref==='string' && !rule.compare_ref.startsWith('local.'))rule.compare_ref=ref(rule.compare_ref);
    }
    for(const key of ['entries','bindings','fields','assignments','variables'])for(const item of rows(config[key])){
      if(item?.source)item.source=ref(item.source);
      if(item?.template)item.template=template(item.template);
    }
    for(const item of rows(config.messages))if(item?.content)item.content=template(item.content);
    for(const item of rows(config.cases)){
      if(config.prompt_variables && item?.description)item.description=template(item.description);
      for(const test of rows(item?.conditions)){
        if(test?.source)test.source=ref(test.source);
        if(test?.compare_ref)test.compare_ref=ref(test.compare_ref);
      }
    }
    return config;
  }

  function graph(value) {
    if(!Array.isArray(value?.nodes) || !Array.isArray(value?.edges) || !nodeUI().isVariable(value))return value;
    const inputs=edgeSources(value), scalar=new Set(), explicit=new Set(), aliases=new Map();
    const nodes=value.nodes.map(node=>{
      const cfg=node.data.config, updated=convert(node,inputs), kind=node.data.type;
      if(kind==='code' && updated!==cfg){scalar.add(node.id);aliases.set(node.id+'.value',node.id+'.result');}
      if((kind==='code' || kind==='output') && updated!==cfg)explicit.add(node.id);
      if(updated.body?.nodes?.length && updated.body?.edges)return {...node,data:{...node.data,config:upgradeBody(updated)}};
      return updated===cfg?node:{...node,data:{...node.data,config:updated}};
    });
    const edges=value.edges.map(edge=>{
      const next={...edge};
      if(explicit.has(edge.target) && edge.input==='source')next.input='value';
      if(scalar.has(edge.source) && (edge.output || 'value')==='value' && (!edge.field || edge.field==='value') &&
        (edge.field || next.input && next.input!=='value')){
        next.output='result';if(next.field)next.field='result';
      }
      return next;
    });
    return {...value,nodes:nodes.map(node=>({...node,data:{...node.data,
      config:rewriteReferences(structuredClone(node.data.config),aliases)}})),edges};
  }

  function upgradeBody(config) {
    const body=config.body, output=body.nodes.find(node=>node.data.type==='output');
    const upgraded=graph(body);
    return {...config,body:upgraded,...(output && !Array.isArray(output.data.config?.fields) && upgraded!==body?{result_field:'result'}:{})};
  }

  return {graph, upgradeBody, needsUpgrade:value=>JSON.stringify(graph(value))!==JSON.stringify(value)};
})();
