/* Installation lives with the authenticated workspace identity. */
window.ExpertSettings = (() => {
  const search = $('expert-search'), host = $('expert-catalog');
  const status = $('expert-settings-status'), retry = $('expert-settings-retry');
  const installation = $('expert-install-filter'), categories = $('expert-category-filter');
  const symbols = {
    '股票与市场': 'M4 17h16M5 13l4-4 4 3 6-7m-4 0h4v4',
    '公司与财务': 'M5 19V5h14v14H5zm3-9h8m-8 4h3m2 0h3',
    '量化与复盘': 'M4 19h16M6 15V9m4 6v-3m4 3V6m4 9V9',
    '投研与交易项目': 'M4 7h6l2 2h8v10H4V7zm4 6h8m-8 3h5',
    '宏观与资产配置': 'M12 4a8 8 0 1 0 8 8h-8V4zm3 0v5h5a7 7 0 0 0-5-5z',
  };
  let catalog = [], installed = new Set(), controller, pending, starting, epoch = 0;
  let category = '', installedOnly = false, loaded = false, directoryError = '', categoryKey = '';
  const saving = new Map(), errors = new Map();
  const publish = () => window.ComposerControls.setExperts(catalog.filter(expert => expert.id === 'general' || installed.has(expert.id)));

  function renderCategories() {
    const groups = Object.keys(symbols).filter(group => catalog.some(expert => expert.group === group));
    const key = groups.join('|');
    if (key !== categoryKey) {
      categoryKey = key;
      categories.replaceChildren();
      for (const group of ['', ...groups]) {
        const button = text(categories, 'button', group || '全部分类', 'btn');
        button.type = 'button'; button.dataset.category = group;
        button.onclick = () => { category = group; updateFilters(); render(); };
      }
    }
    categories.hidden = !groups.length;
    updateFilters();
  }

  function updateFilters() {
    [...installation.children].forEach((button, index) => button.setAttribute('aria-pressed', Boolean(index) === installedOnly));
    for (const button of categories.children) button.setAttribute('aria-pressed', button.dataset.category === category);
  }

  function cardIcon(title, group) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(icon.namespaceURI, 'path');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', symbols[group] || symbols['投研与交易项目']);
    icon.append(path); title.append(icon);
  }

  async function startAnalysis(expert, useExample = false) {
    if (starting || saving.has(expert.id) || !installed.has(expert.id)) return;
    const scope = AnalysisMode.capture();
    const ticket = {id: expert.id};
    starting = ticket; render();
    const sameOwner = () => starting === ticket && AnalysisMode.sameOwner(scope);
    const inSettings = () => sameOwner() && document.body.dataset.view === 'settings' && !$('experts').hidden;
    const current = () => inSettings() && AnalysisMode.active() === 'standard' && installed.has(expert.id);
    try {
      if (AnalysisMode.active() !== 'standard') await window.DesktopWorkbench.setMode('hall', {read: false});
      if (current()) await window.Workbench.newAnalysis({expertId: expert.id, useExample, current, signal: AbortSignal.timeout(8000)});
    } catch (error) {
      if (sameOwner()) notice('无法新建分析。' + error.message, true);
    } finally {
      if (starting === ticket) {
        const restoreFocus = inSettings() && document.activeElement === document.body;
        starting = null; render();
        if (restoreFocus) {
          const action = useExample ? 'example' : 'blank';
          host.querySelector(`[data-expert-card="${expert.id}"] [data-expert-start="${action}"]`)?.focus();
        }
      }
    }
  }

  function render() {
    const focused = document.activeElement;
    const focusedId = focused?.closest('[data-expert-card]')?.dataset.expertCard;
    const expanded = new Set([...host.querySelectorAll('details[open]')].map(detail => detail.closest('article').dataset.expertCard));
    const available = catalog.filter(expert => expert.id !== 'general');
    const visible = available.filter(expert => (!category || expert.group === category) &&
      (!installedOnly || installed.has(expert.id)) && matchesExpert(expert, search.value));
    if (loaded && !directoryError && !host.hasAttribute('aria-busy')) {
      status.textContent = `显示 ${visible.length} / ${available.length} 位专家 · 已安装 ${installed.size} 位`;
    }
    host.replaceChildren();
    for (const expert of visible) {
      const card = text(host, 'article', '', 'expert-card');
      card.dataset.expertCard = expert.id;
      const title = text(card, 'div', '', 'expert-card-title');
      cardIcon(title, expert.group);
      text(title, 'h3', expert.name);
      text(card, 'p', expert.description);
      renderExpertTags(card, expert.tags);
      const footer = text(card, 'div', '', 'expert-card-footer');
      const info = text(footer, 'p', '', 'expert-card-status'); info.role = 'status';
      const actions = text(footer, 'div', '', 'expert-card-actions');
      const control = text(actions, 'button', '', 'btn');
      control.type = 'button';
      const start = text(actions, 'button', starting?.id === expert.id ? '正在新建…' : '新建分析', 'btn primary');
      start.type = 'button'; start.dataset.expertStart = 'blank';
      start.setAttribute('aria-label', `用${expert.name}新建分析`);
      start.onclick = () => startAnalysis(expert);
      const startActions = [start];
      const detail = text(card, 'details', '', 'expert-card-details');
      detail.open = expanded.has(expert.id);
      const summary = text(detail, 'summary', '查看详情');
      summary.setAttribute('aria-label', `查看${expert.name}详情`);
      const fields = text(detail, 'dl', '');
      for (const [label, value] of [
        ['适用问题', expert.description], ['需要的输入', expert.required], ['可选资料', expert.optional],
        ['分析方法', expert.method], ['交付结果', expert.output], ['示例问题', expert.sample_question || expert.example],
        ['提示词版本', 'v' + expert.version], ['工具前提', '模型支持工具调用且本轮有只读授权。' +
          (expert.market ? '沪深日线还需在普通模式中单独允许。' : '') + expert.tool_method + '。'],
      ]) {
        if (!value) continue;
        text(fields, 'dt', label); text(fields, 'dd', value);
      }
      if (expert.sample_question) {
        const example = text(detail, 'button', '用示例新建分析', 'btn tiny');
        example.type = 'button'; example.dataset.expertStart = 'example';
        example.setAttribute('aria-label', `用${expert.name}的示例新建分析`);
        example.onclick = () => startAnalysis(expert, true);
        startActions.push(example);
      }
      const update = () => {
        const verb = installed.has(expert.id) ? '卸载' : '安装';
        card.dataset.installed = String(installed.has(expert.id));
        card.dataset.failed = String(errors.has(expert.id));
        for (const action of startActions) {
          action.hidden = !installed.has(expert.id);
          action.disabled = Boolean(starting) || saving.has(expert.id);
        }
        control.disabled = saving.has(expert.id) || starting?.id === expert.id;
        control.classList.toggle('primary', !installed.has(expert.id));
        info.textContent = saving.has(expert.id) ? `${verb}中…` :
          errors.get(expert.id) || (installed.has(expert.id) ? '已安装' : '未安装');
        control.textContent = errors.has(expert.id) ? '重试' + verb : verb;
        control.setAttribute('aria-label', control.textContent + expert.name);
      };
      update();
      if (focusedId === expert.id) {
        const action = startActions.find(button => button.dataset.expertStart === focused.dataset.expertStart);
        (focused.tagName === 'SUMMARY' ? summary : action || control).focus({preventScroll: true});
      }
      control.onclick = async () => {
        if (control.disabled || saving.has(expert.id)) return;
        const scope = AnalysisMode.capture();
        const add = !installed.has(expert.id);
        const focused = document.activeElement === control;
        const ticket = {};
        saving.set(expert.id,ticket); errors.delete(expert.id); update();
        const current = () => saving.get(expert.id) === ticket && AnalysisMode.sameOwner(scope);
        if (pending) controller.abort();
        host.removeAttribute('aria-busy');
        ++epoch;
        try {
          const response = await api('memory/experts/' + encodeURIComponent(expert.id), add ? 'PUT' : 'DELETE', undefined,
            AbortSignal.timeout(8000), scope);
          if (!current()) return;
          if (response.installed.includes(expert.id)) installed.add(expert.id); else installed.delete(expert.id);
          publish();
        } catch (error) {
          if (current()) errors.set(expert.id,(add ? '安装失败。' : '卸载失败。') + error.message);
        } finally {
          if (current()) {
            saving.delete(expert.id);
            render();
            if (focused && document.activeElement === document.body) {
              const next = host.querySelector(`[data-expert-card="${expert.id}"] button`);
              (next || installation.children[1]).focus();
            }
          }
        }
      };
    }
    if (loaded && !visible.length) text(host, 'p', !available.length ? '专家目录暂无可安装角色。' :
      installedOnly && !installed.size ? '尚未安装专家。可切换到「全部」查看目录。' : '没有匹配的专家。', 'hint');
  }
  function refresh() {
    if (saving.size) return;
    if (pending && !controller.signal.aborted) return pending;
    const scope = AnalysisMode.capture();
    if (!scope.key) { status.textContent = '工作区身份尚未就绪。'; return; }
    const revision = ++epoch;
    const current = () => revision === epoch && AnalysisMode.sameOwner(scope);
    const fromRetry = document.activeElement === retry;
    controller = new AbortController();
    host.setAttribute('aria-busy', 'true');
    status.textContent = '正在读取专家目录…'; retry.hidden = true;
    const request = api('memory/experts', 'GET', undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), scope)
      .then(value => {
        if (!current()) return;
        catalog = value.catalog; installed = new Set(value.installed); loaded = true; directoryError = '';
        host.removeAttribute('aria-busy'); renderCategories();
        publish(); render();
        if (fromRetry && document.activeElement === document.body) search.focus();
      }).catch(error => {
        if (!current()) return;
        const needsRestart = error.status === 404;
        directoryError = needsRestart
          ? '当前控制台尚未加载专家安装接口。请用原启动方式重启控制台，再刷新页面。'
          : '专家目录读取失败。' + error.message;
        host.removeAttribute('aria-busy'); status.textContent = directoryError;
        retry.textContent = needsRestart ? '刷新页面' : '重新读取';
        retry.onclick = needsRestart ? () => window.location.reload() : refresh;
        retry.hidden = false;
      }).finally(() => { if (pending === request) pending = null; });
    return pending = request;
  }
  function identityChanged() {
    ++epoch; controller?.abort(); pending = null;
    saving.clear(); errors.clear(); starting = null;
    catalog = []; installed.clear(); search.value = ''; category = ''; installedOnly = false; loaded = false; directoryError = '';
    host.removeAttribute('aria-busy'); renderCategories();
    publish(); render(); return refresh();
  }
  search.oninput = render;
  [...installation.children].forEach((button, index) => {
    button.onclick = () => { installedOnly = Boolean(index); updateFilters(); render(); };
  });
  window.addEventListener('focus', refresh);
  return {refresh, identityChanged};
})();
