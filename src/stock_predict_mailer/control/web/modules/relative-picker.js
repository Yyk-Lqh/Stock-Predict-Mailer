/* Pick a weekly relative-strength subject without leaving the request form. */
window.RelativePicker = (() => {
  const anchor = $('prediction-template-label')?.closest('details');
  if (!anchor) return null;
  const box = document.createElement('details'), summary = document.createElement('summary');
  box.id = 'relative-picker'; box.className = 'advanced'; summary.textContent = '从相对强弱名单选择标的';
  const status = document.createElement('p'); status.className = 'hint'; status.setAttribute('role', 'status');
  const lists = document.createElement('div'); lists.className = 'grid-2 mt-10';
  const buy = document.createElement('div'), avoid = document.createElement('div');
  lists.append(buy, avoid); box.append(summary, status, lists); anchor.before(box);
  const percent = value => (value * 100).toFixed(1) + '%';
  function fire(id) {
    const field = $(id); field.dispatchEvent(new Event('input', {bubbles: true})); field.dispatchEvent(new Event('change', {bubbles: true}));
  }
  function pick(item, direction) {
    if (numericPrediction) {
      notice('当前资料含已导入的数值预测。请新建分析后再从名单选择标的。', true);
      return;
    }
    $('p-subject').value = item.code;
    const radio = document.querySelector(`#p-direction input[value="${direction}"]`); if (radio) radio.checked = true;
    if (!$('p-model-version').value.trim()) $('p-model-version').value = 'relative-weekly@' + (box.dataset.asOf || 'latest');
    if (!(Number($('p-horizon-value').value) > 0)) $('p-horizon-value').value = 5;
    $('p-horizon-unit').value = 'trading_days';
    if (!(Date.parse($('p-valid-until').value) > Date.now())) $('p-valid-until').value = localInput(new Date(Date.now() + 7 * 86400000));
    for (let i = facts.length - 1; i >= 0; i--) if (String(facts[i].id).startsWith('F-RS-')) facts.splice(i, 1);
    const asOf = box.dataset.asOf || '';
    const readAt = new Date().toISOString();
    facts.push({
      id: 'F-RS-01', name: '相对强弱名单',
      value: `名单日期 ${asOf || '未知'}：截面前30%概率 ${percent(item.probability)}，全池第 ${item.rank} 名，本周涨跌 ${percent(item.weekly_return)}`,
      unit: '概率', source: '相对市场跌涨/' + (box.dataset.source || '最新名单'),
      observed_at: readAt, available_at: readAt
    });
    renderFacts();
    for (const id of ['p-subject', 'p-direction-up', 'p-model-version', 'p-horizon-value', 'p-horizon-unit', 'p-valid-until']) fire(id);
    window.AnalysisInput?.update();
    notice(`已选择 ${item.code}${item.name ? ' ' + item.name : ''}，方向按名单填入；请核对有效期。`);
  }
  function column(host, label, items, direction) {
    host.replaceChildren(); const head = document.createElement('p'); head.className = 'hint'; head.textContent = label; host.append(head);
    for (const item of items) {
      const line = document.createElement('p'), button = document.createElement('button');
      button.type = 'button'; button.className = 'btn tiny'; button.textContent = `${item.code} ${item.name || ''}`.trim();
      button.onclick = () => pick(item, direction);
      const meta = document.createElement('span'); meta.className = 'hint';
      meta.textContent = ` #${item.rank} · 强度 ${percent(item.probability)} · 本周 ${percent(item.weekly_return)}`;
      line.append(button, meta); host.append(line);
    }
  }
  async function load() {
    status.textContent = '正在读取最近一期名单…';
    try {
      const response = await fetch('/api/relative?side=both&top=35', {
        headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(8000)
      });
      const data = await response.json();
      if (data.error?.code === 'ARTIFACT_MISSING') {
        started = false;
        status.textContent = '缺少名单文件或预测缓存。请先在数据面运行 周频跌涨模型.py，再运行 出名单.py。';
        return;
      }
      if (!response.ok || data.ok === false) {
        throw new Error(data.error?.message || (response.status === 403 ? '会话已失效，请刷新页面后重试' : '名单接口返回 ' + response.status));
      }
      box.dataset.asOf = data.as_of || '';
      box.dataset.source = data.source || '';
      column(buy, `买入候选 · 概率最高的 ${data.buy?.items?.length || 0} 只`, data.buy?.items || [], 'up');
      column(avoid, `回避候选 · 概率最低的 ${data.avoid?.items?.length || 0} 只`, data.avoid?.items || [], 'down');
      status.textContent = `名单 ${data.as_of}，共 ${data.total} 只。相对强弱口径（下周跑赢截面前 30% 的概率），不是绝对涨跌预测。`;
    } catch (error) {
      started = false;
      status.textContent = '读取名单失败：' + error.message;
    }
  }
  let started = false;
  box.addEventListener('toggle', () => { if (box.open && !started) { started = true; load(); } });
  return {open: () => { box.open = true; }, reload: load};
})();
