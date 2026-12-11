/* Shared model eligibility and the prediction-version entry points. */
window.ModelDirectory = (() => {
  const sources = {mock: 'Mock · 离线测试', ollama: '本机 Ollama', openai_compatible: '外部 API', trained: '已训练模型'};
  const host = $('model-list');
  const filters = document.querySelector('.model-library-filters');
  const source = optionField(filters, '来源', 'model-source', {'': '全部来源', ...sources});
  const purpose = optionField(filters, '用途', 'model-purpose', {'': '全部用途', chat: '聊天与分析', prediction: '预测评分'});
  const trainedHost = text(host.parentElement, 'div', '', 'model-trained-list');
  const trainedState = text(host.parentElement, 'p', '', 'hint');
  let directory, revision = 0;

  function optionField(parent, label, id, choice) {
    const field = text(parent, 'label', '', 'field');
    text(field, 'span', label);
    const select = text(field, 'select', '');
    select.id = id;
    for (const [value, caption] of Object.entries(choice)) select.add(new Option(caption, value));
    return select;
  }
  function entry(id) {
    return directory?.analysis.find(item => item.id === id);
  }
  function readiness(profile, use = 'chat') {
    const item = entry(profile.id);
    if (!profile.enabled) return '模型已停用';
    if (item?.config_revision === profile.config_revision && item) {
      return use === 'analysis' ? item.analysis_reason : item.reason;
    }
    if (profile.provider === 'ollama') return '请先测试本机模型';
    if (profile.provider === 'openai_compatible') {
      if (!profile.has_secret) return '缺少 API Key';
      if (!modelConfigured(profile)) return '缺少模型报价';
    }
    return null;
  }
  function workflowItems() {
    return profiles.map(profile => ({
      ...profile,
      directoryReason: readiness(profile),
      workflow_capabilities: profile.provider === 'ollama' ? (entry(profile.id)?.capabilities || []) : profile.workflow_capabilities
    }));
  }
  function activeFilters() { return Boolean(source.value || purpose.value); }
  function clearFilters() { source.value = ''; purpose.value = ''; }
  function filter(query, enabled) {
    for (const card of host.querySelectorAll('[data-model-id]')) {
      card.hidden ||= purpose.value === 'prediction' || Boolean(source.value && source.value !== card.dataset.source);
    }
    let found = 0;
    for (const card of trainedHost.children) {
      card.hidden = purpose.value === 'chat' || Boolean(source.value && source.value !== 'trained')
        || !card.dataset.search.includes(query)
        || (enabled !== 'all' && (enabled === 'enabled') !== (card.dataset.enabled === 'true'));
      if (!card.hidden) found++;
    }
    trainedState.hidden = purpose.value === 'chat' || Boolean(source.value && source.value !== 'trained') || !trainedState.textContent;
    return found;
  }
  source.onchange = purpose.onchange = () => DesktopSettings.modelListState();

  function paint() {
    trainedHost.replaceChildren();
    trainedState.textContent = directory?.predictions.reason || '';
    for (const profile of directory?.predictions.items || []) {
      const card = text(trainedHost, 'article', '', 'record model-card');
      card.dataset.enabled = String(profile.enabled);
      card.dataset.search = [profile.name, profile.version, '已训练模型 预测评分', profile.algorithm].join(' ').toLowerCase();
      const head = text(card, 'header', '', 'model-card-header');
      text(head, 'h3', profile.name);
      text(head, 'span', profile.enabled ? '已启用' : '未启用', 'model-pill');
      text(card, 'p', [sources.trained, profile.scope === 'personal' ? '个人版本' : '平台版本',
        profile.channel === 'demo' ? '演示渠道' : profile.channel,
        ({published:'已发布', ready:'已完成', draft:'候选', broken:'产物异常'})[profile.status] || profile.status,
        profile.synthetic ? '合成' : ''].filter(Boolean).join(' · '), 'model-identifier');
      const info = text(card, 'details', '');
      text(info, 'summary', '版本详情');
      text(info, 'p', profile.version);
      if (profile.horizon) text(info, 'p', profile.horizon + ' 个交易日 · 基准 ' + profile.benchmark + ' · 特征 ' + profile.features.join('、'));
      if (profile.reason) text(card, 'p', profile.reason, 'hint');
      const toggle = action(profile.enabled ? '停用' : '启用预测', async () => {
        await api('model-directory/predictions/' + profile.version, 'PUT', {enabled: !profile.enabled});
        await refresh();
      });
      toggle.disabled = !profile.enabled && Boolean(profile.reason);
      card.append(toggle);
    }
    for (const card of host.querySelectorAll('[data-model-id]')) {
      const item = entry(card.dataset.modelId);
      const receipt = card.querySelector('.model-directory-state') || text(card, 'p', '', 'hint model-directory-state');
      receipt.textContent = item?.reason || (item?.test?.status === 'partial' ? '连接已验证 · 部分能力未通过验证'
        : item?.available ? '可选用 · ' + (item.test?.status === 'ok' ? '连接已验证' : '尚无通过的连接测试') : '');
      receipt.hidden = !receipt.textContent;
    }
    DesktopSettings.refreshModels();
  }

  async function refresh() {
    const read = ++revision;
    const scope = AnalysisMode.capture();
    try {
      const value = await api('model-directory', 'GET', undefined, undefined, scope);
      if (read !== revision || !AnalysisMode.current(scope)) return;
      const state = () => JSON.stringify(workflowItems().map(item => [item.id, item.directoryReason, item.workflow_capabilities]));
      const previous = state();
      directory = value;
      paint();
      if (previous !== state()) window.DesktopWorkbench?.modelCatalogChanged();
    } catch (error) {
      if (read === revision && AnalysisMode.current(scope)) {
        trainedState.textContent = error.message;
        DesktopSettings.modelListState();
      }
    }
  }
  function identityChanged() {
    directory = null;
    paint();
    fillVersions();
    snapshot.replaceChildren(new Option('请选择当前身份的快照', ''));
    cutoff.value = '';
    return predictionBox.open ? readSnapshots() : refresh();
  }

  const remote = $('model-form').querySelector('.desktop-model-remote');
  const discover = text(remote, 'details', '', 'model-discover');
  text(discover, 'summary', '从 Ollama 发现并添加模型');
  const discoverStatus = text(discover, 'p', '', 'hint');
  discoverStatus.role = 'status';
  const choices = text(discover, 'div', '', 'model-discovery-choices');
  const discoverModels = action('检测服务并发现模型', async () => {
    const url = $('model-url').value;
    choices.replaceChildren();
    discoverStatus.textContent = '正在读取本机模型…';
    try {
      const value = await api('model-directory/ollama/discover', 'POST', {base_url: url});
      for (const {model, family} of value.models) {
        const label = text(choices, 'label', '', 'check');
        const input = text(label, 'input', '');
        input.type = 'checkbox'; input.value = model;
        text(label, 'span', family ? model + ' · ' + family : model);
      }
      importModels.disabled = !value.models.length;
      importModels.dataset.url = value.base_url;
      discoverStatus.textContent = value.models.length ? '选择要添加的模型。显示名称和能力可在保存的档案中修改。' : '本机 Ollama 暂无已安装模型。';
    } catch (error) { discoverStatus.textContent = error.message; importModels.disabled = true; }
  });
  const importModels = action('添加选中模型', async () => {
    const models = [...choices.querySelectorAll(':checked')].map(input => ({model: input.value}));
    if (!models.length) { discoverStatus.textContent = '请至少选择一个模型。'; return; }
    const result = await api('model-directory/ollama/import', 'POST', {base_url: importModels.dataset.url, models});
    await refreshConsole();
    discoverStatus.textContent = '已保存 ' + result.models.length + ' 份配置。请在目录逐项测试。';
  });
  importModels.disabled = true;
  discover.append(discoverModels, importModels);
  remote.prepend(discover);
  discover.hidden = true;

  const predictionBox = text($('prediction-import').closest('label').parentElement, 'details', '', 'model-prediction-source');
  predictionBox.id = 'trained-prediction-source';
  text(predictionBox, 'summary', '使用已训练模型生成预测');
  const fields = text(predictionBox, 'div', '', 'model-fields');
  const version = optionField(fields, '训练版本', 'trained-model-version', {'': '请选择已启用版本'});
  const snapshot = optionField(fields, '行情快照', 'trained-snapshot', {'': '请选择当前身份的快照'});
  const target = optionField(fields, '标的', 'trained-subject', {'': '请选择版本'});
  const cutoffLabel = text(fields, 'label', '', 'field');
  text(cutoffLabel, 'span', '数据截止日');
  const cutoff = text(cutoffLabel, 'input', '');
  cutoff.type = 'date'; cutoff.id = 'trained-cutoff';
  const status = text(predictionBox, 'p', '', 'hint');
  status.role = 'status';
  const models = () => directory?.predictions.items || [];

  function fillVersions() {
    const selected = version.value;
    version.replaceChildren(new Option('请选择已启用版本', ''));
    for (const item of models()) {
      const option = new Option(item.name + (item.available ? '' : ' · ' + (item.reason || '请先启用')), item.version);
      option.disabled = !item.available;
      version.add(option);
    }
    if ([...version.options].some(option => option.value === selected)) version.value = selected;
    version.onchange();
  }
  version.onchange = () => {
    const model = models().find(item => item.version === version.value);
    target.replaceChildren(new Option('请选择标的', ''));
    for (const name of model?.universe || []) target.add(new Option(name, name));
    status.textContent = model ? '预测周期 ' + model.horizon + ' 个交易日' : (directory?.predictions.reason || '');
  };
  snapshot.onchange = () => { cutoff.value = snapshot.selectedOptions[0]?.dataset.end || ''; };
  async function readSnapshots() {
    if (!predictionBox.open) return;
    const scope = AnalysisMode.capture();
    await refresh();
    if (!AnalysisMode.current(scope)) return;
    fillVersions();
    try {
      const value = await api('model-directory/predictions/snapshots', 'GET', undefined, undefined, scope);
      if (!AnalysisMode.current(scope)) return;
      const selected = snapshot.value;
      snapshot.replaceChildren(new Option('请选择当前身份的快照', ''));
      for (const item of value.items) {
        const option = new Option(item.start + ' 至 ' + item.end + ' · ' + item.snapshot_id.slice(0, 12), item.snapshot_id);
        option.dataset.end = item.end; snapshot.add(option);
      }
      if (value.items.some(item => item.snapshot_id === selected)) snapshot.value = selected;
      if (!value.items.length) status.textContent = '当前身份没有登记的行情快照。请先从现有数据导入入口登记。';
    } catch (error) { if (AnalysisMode.current(scope)) status.textContent = error.message; }
  }
  predictionBox.ontoggle = readSnapshots;
  predictionBox.append(action('生成并填入预测', async () => {
    const model = models().find(item => item.version === version.value);
    if (!model?.available || !snapshot.value || !target.value || !cutoff.value) {
      status.textContent = '请选择可用版本、快照、标的和截止日。'; return;
    }
    const scope = AnalysisMode.capture(), conversation = $('conversation-id').value;
    status.textContent = '正在用所选训练版本计算…';
    try {
      const result = await api('model-directory/predictions/run', 'POST', {version: model.version,
        snapshot: snapshot.value, subject: target.value, cutoff: cutoff.value, horizon: model.horizon}, undefined, scope);
      if (!AnalysisMode.current(scope) || conversation !== $('conversation-id').value) return;
      const previous = JSON.parse($('task-data').value || '{}');
      const context = previous.context?.subject === result.prediction.subject ? previous.context : null;
      $('task-data').value = JSON.stringify({prediction: result.prediction, context}, null, 2);
      syncForm(true); draftSchedule(); window.AnalysisInput?.update();
      status.textContent = '已填入排序分数 · 版本 ' + model.version.slice(0, 12) + ' · 特征日期 ' + result.source.data_date;
    } catch (error) { if (AnalysisMode.current(scope)) status.textContent = error.message; }
  }));

  return {refresh, identityChanged, entry, readiness, workflowItems, sources, filter, activeFilters, clearFilters, predictionItems: models,
    count: () => models().length, enabledCount: () => models().filter(item => item.enabled).length,
    checkSelection() {
      if (!AnalysisMode.read('model') && settings?.agents?.main?.endpoint_id) return;
      const id = AnalysisMode.model();
      if (!id) return;
      const profile = profiles.find(item => item.id === id);
      const reason = profile ? readiness(profile, 'analysis') : '绑定的模型已删除';
      if (reason) throw Error(reason + '。请选择可用的分析模型。');
    },
    modelProvider: () => { discover.hidden = $('model-provider').value !== 'ollama'; }};
})();

if (consoleConfigState === 'ready') renderModels();
