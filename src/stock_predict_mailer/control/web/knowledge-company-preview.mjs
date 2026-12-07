const STATES = {candidate:'单一候选', ambiguous:'多家公司或名称重叠', partial:'部分分段待核对',
  unmatched:'未匹配', no_candidates:'缺少候选公司', no_segments:'无可核对的发布分段'};
const VERSION = {pending:'补标任务已提交，进度见版本详情', processing:'正在处理补标版本', ready:'补标版本已发布', failed:'补标版本处理失败'};

export function mount(host, {identity, capture, kbApi, openDocuments, text, action, companyLabels, invalidLabels}) {
  host.innerHTML = `
    <form>
      <label class="field"><span>本轮要核对的公司（可选）</span><textarea rows="2" maxlength="4100" placeholder="一行一个，也可用顿号分隔"></textarea></label>
      <p class="hint">留空时从本库已发布资料读取公司名称。预检逐页显示证据，供人工核对。</p>
      <button type="submit" class="btn tiny">运行预检</button>
    </form>`;
  const form = host.querySelector('form');
  const names = form.querySelector('textarea');
  const submit = form.querySelector('[type="submit"]');
  const status = text(host,'p','','hint');
  status.setAttribute('role','status');
  const results = text(host,'div','');
  let sequence = 0;
  function clear() {
    ++sequence;
    submit.disabled = false;
    status.textContent = '';
    results.replaceChildren();
  }
  function versionReceipt(host, version) {
    host.replaceChildren();
    text(host,'p',VERSION[version.status] || version.status,'hint');
    host.append(action('查看补标版本', () => openDocuments(version.id)));
  }
  function labelEditor(card, item, context, current) {
    const receipt = text(card,'div','');
    if (item.label_version) {
      versionReceipt(receipt, item.label_version);
      if (['pending','processing'].includes(item.label_version.status)) return;
    }
    const editor = text(card,'details','');
    text(editor,'summary','确认公司标签');
    const confirmForm = text(editor,'form','');
    const labels = text(confirmForm,'label','','field');
    text(labels,'span','已核对的公司名称');
    const input = text(labels,'textarea','');
    input.rows = 2;
    input.maxLength = 4100;
    input.placeholder = '一行一个，也可用顿号分隔';
    if (item.status === 'candidate') input.value = item.matches[0].company;
    text(confirmForm,'p','确认后创建补标版本，处理完成后生效。','hint');
    const button = text(confirmForm,'button','确认标签并排队','btn tiny');
    button.type = 'submit';
    const feedback = text(confirmForm,'p','','hint');
    feedback.setAttribute('role','status');
    confirmForm.onsubmit = async event => {
      event.preventDefault();
      const companies = companyLabels(input.value);
      if (!companies.length || invalidLabels(companies)) {
        feedback.textContent = '请确认 1–40 个公司名称，每个不超过 100 个字符。';
        return;
      }
      button.disabled = true;
      feedback.textContent = '正在提交补标版本…';
      try {
        const path = `knowledge/documents/${item.document_id}/company-labels`;
        const version = await kbApi(path,'POST',{companies},AbortSignal.timeout(30000),context);
        if (!current()) return;
        versionReceipt(receipt, version);
        editor.remove();
        receipt.querySelector('button').focus();
      } catch (error) {
        if (current()) feedback.textContent = error.message;
      } finally {
        if (current()) button.disabled = false;
      }
    };
  }
  async function preview(companies, offset = 0) {
    const request = ++sequence, key = identity(), context = capture();
    submit.disabled = true;
    status.textContent = '正在核对已发布的分段…';
    results.replaceChildren();
    const current = () => request === sequence && key === identity();
    try {
      const value = await kbApi('knowledge/companies/preview', 'POST', {companies, offset}, AbortSignal.timeout(15000), context);
      if (!current()) return;
      if (!value.total) status.textContent = '当前库没有待核对的已发布资料。';
      else if (!value.candidate_count) status.textContent = `有 ${value.total} 份待核对资料。请先填写本轮的候选公司名称。`;
      else status.textContent = `待核对 ${value.total} 份 · 候选公司 ${value.candidate_count} 家`;
      for (const item of value.items) {
        const card = text(results,'article','','kb-setting-card');
        card.dataset.companyPreviewStatus = item.status;
        text(card,'strong',item.filename);
        text(card,'p',STATES[item.status],'hint');
        for (const match of item.matches) {
          const ordinal = Number(match.citation_id.split(':').at(-1)) + 1;
          text(card,'p',`${match.company} · 第 ${ordinal} 段 · ${match.excerpt}`,'source-text');
        }
        if (item.partial) text(card,'p','已核对前 64 段，其余可在文档详情查看。','hint');
        card.append(action('查看文档', () => openDocuments(item.document_id)));
        labelEditor(card, item, context, current);
      }
      const more = offset + value.items.length < value.total;
      if (offset || more) {
        const pages = text(results,'div','','kb-history-pages');
        if (offset) pages.append(action('上一页', () => preview(companies, Math.max(0, offset - value.limit))));
        if (more) pages.append(action('下一页', () => preview(companies, offset + value.limit)));
      }
    } catch (error) {
      if (current()) status.textContent = error.message;
    } finally {
      if (current()) submit.disabled = false;
    }
  }
  names.oninput = clear;
  form.onsubmit = event => {
    event.preventDefault();
    const values = companyLabels(names.value);
    if (invalidLabels(values)) {
      status.textContent = '最多填写 40 个公司名称，每个不超过 100 个字符。';
      return;
    }
    preview(values);
  };
  return () => { clear(); form.reset(); };
}
