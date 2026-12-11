/* Configuration guidance and effective values over the existing settings form. */
window.DesktopSettings = (() => {
  const tests = new Map();
  const testing = new Set();
  const pending = new Set();
  const make = (tag, value, cls) => { const node=document.createElement(tag); if(value!=null)node.textContent=value; if(cls)node.className=cls; return node; };
  const status = (id,message,error=false) => { $(id).textContent=message; $(id).classList.toggle('error-text',error); };
  const label = id => $(id).closest('label');
  const signature = p => p.config_revision || JSON.stringify(p);
  const overview=make('section',null,'desktop-settings-overview'); overview.setAttribute('aria-label','已保存配置');
  overview.append(make('h2','已保存配置'));
  const summary=make('dl',null,'desktop-config-summary');
  for(const [id,title] of [['model','默认模型'],['mail','邮件通道']]) { const row=make('div'); row.append(make('dt',title)); const value=make('dd'); value.id='desktop-saved-'+id; row.append(value); summary.append(row); }
  overview.append(summary); $('settings').prepend(overview);

  const form = $('model-form');
  const remote = form.querySelector('.desktop-model-remote');
  const advanced = form.querySelector('.desktop-model-advanced');
  const modelSearch = $('model-search');
  const modelFilter = $('model-filter');
  const modelCards = () => $('model-list').querySelectorAll('[data-model-id]');
  const priorityInputs=[$('model-priority-in'),$('model-priority-out')];

  function reveal(field,message) {
    window.SettingsNavigation.reveal(field);
    for(let parent=field.parentElement;parent;parent=parent.parentElement) { if(parent.tagName==='DETAILS')parent.open=true; if(parent.dataset.desktopConditional)parent.hidden=false; }
    field.setAttribute('aria-invalid','true'); field.focus(); field.scrollIntoView({block:'center'});
    if(message)status('desktop-model-feedback',message,true);
  }
  function validateObject(field, empty=false) {
    if(empty&&!field.value.trim())return;
    try { const value=JSON.parse(field.value); if(!value||typeof value!=='object'||Array.isArray(value))throw Error(); }
    catch(_) { throw {field,message:'请填写有效的 JSON 对象，当前输入已保留。'}; }
  }
  form.addEventListener('submit',event=>{
    try {
      validateObject($('model-params'));validateObject($('model-effort-map'));
      if($('model-temperature').checked&&Number($('model-temp-min').value)>Number($('model-temp-max').value))throw {field:$('model-temp-min'),message:'温度最小值不能大于最大值。'};
      if(priorityInputs.some(field=>!field.disabled&&field.value!=='')){
        for(const [index,field] of priorityInputs.entries()){
          if(field.value===''||Number(field.value)<Number($(index?'model-price-out':'model-price-in').value))
            throw {field,message:'请填写两项优先档价格，且分别不低于常规价格。'};
        }
      }
    }
    catch(error) { event.preventDefault();event.stopImmediatePropagation();reveal(error.field,error.message); }
  },true);
  form.addEventListener('invalid',event=>reveal(event.target,'请修正标记字段后保存。'),true);
  form.addEventListener('input', event => {
    event.target.removeAttribute('aria-invalid');
    status('desktop-model-feedback', '表单有未保存的修改。');
  });
  $('model-provider').addEventListener('change', () => {
    const local = $('model-provider').value === 'ollama', endpoint = $('model-url');
    if (local && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/.test(endpoint.value)) endpoint.value = 'http://127.0.0.1:11434';
    if (!local && endpoint.value === 'http://127.0.0.1:11434') endpoint.value = 'https://api.openai.com/v1';
    modelFields();
  });
  function modelFields(profile) {
    const mock = $('model-provider').value === 'mock';
    const local = $('model-provider').value === 'ollama';
    remote.hidden = mock;
    $('model-endpoint-note').textContent = local ? '填写本机 Ollama 服务根地址。' : '包含 /v1，不含 /chat/completions。';
    for (const id of ['model-url', 'model-key', 'model-price-in', 'model-price-out', 'model-workflow-capabilities']) {
      $(id).disabled = mock;
    }
    label('model-workflow-capabilities').hidden = mock;
    $('model-key').disabled = mock || local;
    label('model-key').hidden = local;
    $('model-price-in').required = $('model-price-out').required = !mock && !local;
    const priorityUnavailable = mock || local || !window.ComposerControls.prioritySupported();
    $('model-priority-note').hidden = priorityUnavailable;
    for (const field of priorityInputs) {
      field.disabled = label(field.id).hidden = priorityUnavailable;
    }
    const saved = profile || profiles.find(item => item.id === $('model-id').value);
    $('model-key').placeholder = saved?.has_secret ? '•••••••• 已保存，留空保留' : '尚未配置';
    window.ModelDirectory?.modelProvider();
  }

  function markEditing() {
    for (const card of modelCards()) {
      const active = card.dataset.modelId === $('model-id').value;
      card.toggleAttribute('data-editing', active);
      card.querySelector('[data-model-edit]').setAttribute('aria-current', String(active));
    }
  }

  function openModelEditor(profile, focus) {
    advanced.open = false;
    const name = $('model-editor-name');
    name.textContent = profile?.name || '';
    name.hidden = !profile;
    for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
    modelFields(profile);
    markEditing();
    status('desktop-model-feedback', profile ? '' : '保存后可在列表中测试连接或设为默认模型。');
    if (focus) {
      form.scrollIntoView({block: 'nearest'});
      $('model-name').focus({preventScroll: true});
    }
  }

  function modelListState() {
    const query = modelSearch.value.trim().toLowerCase(), filter = modelFilter.value;
    for (const card of modelCards()) {
      card.hidden = !card.dataset.search.includes(query) || filter !== 'all' && (filter === 'enabled') !== (card.dataset.enabled === 'true');
    }
    const trained = window.ModelDirectory?.filter(query, filter) || 0;
    const count = [...modelCards()].filter(card => !card.hidden).length + trained;
    $('model-list-retry').hidden = consoleConfigState !== 'failed';
    $('model-filter-clear').hidden = !query && filter === 'all' && !window.ModelDirectory?.activeFilters();
    let message;
    if (consoleConfigState === 'loading') message = '正在读取模型…';
    else if (consoleConfigState === 'failed') message = profiles.length ? '读取失败，正在显示上次加载的模型。' : '读取失败，请重试。';
    else if (!profiles.length && !window.ModelDirectory?.count()) message = '尚未配置模型。可先添加 Mock 进行离线测试。';
    else message = count ? '显示 ' + count + ' 个模型' : '没有匹配的模型。';
    status('model-list-feedback', message, consoleConfigState === 'failed');
  }
  modelSearch.addEventListener('input', modelListState);
  modelFilter.addEventListener('change', modelListState);
  $('model-filter-clear').onclick = () => {
    modelSearch.value = '';
    modelFilter.value = 'all';
    window.ModelDirectory?.clearFilters();
    modelListState();
    modelSearch.focus();
  };
  $('model-list-retry').onclick = async () => {
    await globalThis.refreshConsole().catch(() => {});
    const target = consoleConfigState === 'ready' ? modelSearch : $('model-list-retry');
    target.focus();
  };
  $('model-back').onclick = () => $('model-library-heading').focus();

  function paintTests() {
    const models = new Map(profiles.map(profile => [profile.id, profile]));
    for (const card of modelCards()) {
      const profile = models.get(card.dataset.modelId);
      if (!profile) continue;
      const busy = testing.has(profile.id);
      const saved = window.ModelDirectory?.entry(profile.id)?.test;
      const current = tests.get(profile.id);
      const cached = current?.signature === signature(profile) ? current :
        saved?.config_revision === profile.config_revision && saved ? {
          signature: signature(profile), error: saved.status === 'failed', partial: saved.status === 'partial',
          message: saved.message, at: fmt(new Date(saved.tested_at)), persisted: true
        } : null;
      const valid = Boolean(cached);
      const receipt = card.querySelector('.desktop-model-test-state');
      card.querySelector('[data-model-test]').disabled = busy;
      receipt.dataset.state = busy ? 'testing' : valid ? (cached.error ? 'failed' : 'passed') : 'unverified';
      receipt.textContent = busy ? '正在测试连接…' : valid
        ? (cached.persisted ? '最近测试' : '本页测试') + (cached.error ? '失败' : cached.partial ? '部分通过' : '通过')
          + ' · ' + cached.at + ' · ' + cached.message
        : '本页尚未测试当前配置。';
    }
  }

  async function testModel(profile) {
    if (testing.has(profile.id)) return;
    testing.add(profile.id);
    paintTests();
    try {
      const value = await api('models/' + profile.id + '/test', 'POST', {config_revision: profile.config_revision});
      if (value.config_revision == null || value.config_revision === profile.config_revision) {
        tests.set(profile.id, {signature: signature(profile), partial: value.status === 'partial',
          message: value.message || '测试完成', at: fmt(new Date())});
      }
      notice(value.message);
    } catch (error) {
      tests.set(profile.id, {signature: signature(profile), error: true, message: error.message, at: fmt(new Date())});
      throw error;
    } finally {
      testing.delete(profile.id);
      paintTests();
      window.ModelDirectory?.refresh();
    }
  }

  function refreshModels() {
    const active = profiles.find(profile => profile.id === settings?.default_model_id);
    $('model-overview-default').textContent = active ? active.name + (active.enabled ? '' : ' · 已停用') : '未选择默认模型';
    $('model-overview-total').textContent = profiles.length + (window.ModelDirectory?.count() || 0);
    $('model-overview-enabled').textContent = profiles.filter(profile => profile.enabled).length + (window.ModelDirectory?.enabledCount() || 0);
    markEditing();
    modelListState();
    paintTests();
  }

  function modelSaved(profile) {
    tests.delete(profile.id);
    editModel(profile, true);
    status('desktop-model-feedback', '模型已保存。可在列表中测试连接或设为默认。');
  }

  const edits=make('p',null,'hint'); edits.id='desktop-settings-edits'; edits.setAttribute('role','status');
  const draft=make('div',null,'desktop-settings-draft'); draft.append(make('h3','当前表单预览'),edits);
  const draftText=make('p'); draftText.id='desktop-settings-draft-values'; draft.append(draftText);
  $('settings-form').querySelector('.submit-bar').before(draft);
  const mailFields=[['smtp',['mail-host','mail-port','mail-tls']],['mcp',['mail-mcp-server','mail-mcp-tool']]];
  for(const [type,ids]of mailFields)for(const id of ids)label(id).dataset.desktopConditional=type;
  function edited(event){
    event.target.removeAttribute('aria-invalid');
    event.target.closest('label')?.querySelector('.settings-field-error')?.remove();preview();
  }
  $('settings-form').addEventListener('input',edited); $('settings-form').addEventListener('change',edited);
  let reporting = false;
  $('settings-form').addEventListener('invalid',event=>{
    event.preventDefault();
    if(reporting)return;
    reporting=true;
    queueMicrotask(()=>{
      reporting=false;
      reveal(event.target);
      status('settings-receipt',event.target.validationMessage,true);
    });
  },true);
  function preview() {
    if(!settings)return;
    status('desktop-settings-edits',settingsDirty?`未保存修改 · ${settingsEdits.size} 项字段`:'当前协作设置已保存。');
    const defaultId=$('default-model').value, model=profiles.find(p=>p.id===defaultId);
    $('desktop-settings-draft-values').textContent=`默认模型：${model?.name||'未选择'}；最多 ${$('limit-max_calls').value} 次调用 / ${$('limit-timeout_seconds').value} 秒 / $${$('limit-budget_usd').value} 费用预算；邮件：${{file:'本地文件模拟',smtp:'SMTP',mcp:'MCP 工具'}[$('mail-transport').value]}。`;
    for(const row of $('role-settings').querySelectorAll('.role-row')) {
      row.querySelector('.desktop-role-effective')?.remove();
      const select=row.querySelector('select'), role=select.id.replace(/^role-/,'').replace(/-model_id$/,'');
      const chosen=profiles.find(p=>p.id===(select.value||defaultId)), temp=$(`role-${role}-temperature`), endpoint=$(`role-${role}-endpoint_id`);
      temp.disabled=Boolean(chosen&&!chosen.supported_parameters.includes('temperature'));
      temp.title=temp.disabled?'当前表单所选模型不支持温度；保存时不提交角色温度覆盖。':'留空继承模型或全局温度';
      if(chosen){temp.min=chosen.temperature_min;temp.max=chosen.temperature_max;}
      const temperature=chosen&&!chosen.supported_parameters.includes('temperature')?'模型不支持温度':temp.value!==''?'角色温度 '+temp.value:chosen?.parameters.temperature!=null?'模型温度 '+chosen.parameters.temperature:'全局温度 '+$('global-temperature').value;
      const remote=endpoints.find(item=>item.id===endpoint.value);
      row.append(make('p',`${select.value?'角色指定':'继承默认'} · ${chosen?.name||'未选择模型'}${chosen&&!chosen.enabled?'（已停用）':''} · ${temperature} · ${remote?remote.name+(remote.enabled?'':'（已停用）'):'本机运行'}`,'hint desktop-role-effective'));
    }
    for(const[type,ids]of mailFields)for(const id of ids) {
      const inactive=$('mail-transport').value!==type;
      label(id).hidden=$(id).disabled=inactive;
    }
    $('mail-smtp-note').hidden=$('mail-transport').value!=='smtp';
    $('mail-channel-note').textContent={file:'本地文件模拟会生成投递回执。',smtp:'使用服务端配置的 SMTP 凭据。',mcp:'请选择已授权为邮件投递的 MCP 工具。'}[$('mail-transport').value];
  }
  function refresh() {
    if(!settings)return;
    const model=profiles.find(p=>p.id===settings.default_model_id);
    $('desktop-saved-model').textContent=model?`${model.name} · ${model.enabled?'已启用':'已停用'}${model.provider==='mock'?' · 离线模拟':''}`:'尚未选择默认模型';
    $('desktop-saved-mail').textContent=`${{file:'本地文件模拟，不代表邮箱收到',smtp:'SMTP，尚需按投递回执核对',mcp:'MCP 邮件工具，仍须逐轮授权'}[settings.mail.transport]} · ${settings.mail.recipient_allowlist.length} 个清单地址`;
    preview();
  }

  function saveState(kind,active) {
    const editor=$(kind+'-form');editor.inert=active;editor.setAttribute('aria-busy',String(active));
    editor.querySelector('button[type="submit"]').disabled=active;$(kind+'-new').disabled=active;
    if(active)pending.add(kind);else pending.delete(kind);
  }
  openModelEditor(null, false);
  refresh();
  return {refresh,modelFields,openModelEditor,modelListState,refreshModels,testModel,modelSaved,mockMode:()=>$('model-provider').value==='mock',modelError:message=>status('desktop-model-feedback','保存失败：'+message+'。当前输入已保留。',true),
    fillPriorityPricing(value){
      priorityInputs[0].value=value?.input_usd_per_million??'';
      priorityInputs[1].value=value?.output_usd_per_million??'';
    },
    priorityPricing(){
      if(!window.ComposerControls.prioritySupported())return {};
      const [input,output]=priorityInputs;
      return {priority_pricing:input.disabled||input.value===''?null:{input_usd_per_million:Number(input.value),output_usd_per_million:Number(output.value)}};
    },
    settingsIssue(field,message){
      if(!field){status('settings-receipt',message,true);return;}
      const container=field.closest('label');
      container?.querySelector('.settings-field-error')?.remove();
      container?.append(make('small',message,'settings-field-error error-text'));
      reveal(field);status('settings-receipt',message,true);
    },
    settingsSaved(message,error=false){status('settings-receipt',message,error);},
    saving:kind=>pending.has(kind),beginSave(kind){if(pending.has(kind))return false;saveState(kind,true);return true;},endSave(kind){saveState(kind,false);}
  };
})();
