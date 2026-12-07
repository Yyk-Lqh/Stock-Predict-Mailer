/* Run with gstack against a disposable browser_console_fixture.py. */
window.verifyKnowledgeCompanyLabels = async (expectVectors = false) => {
  const wizard = () => document.querySelector('.knowledge-create-main');
  const click = (root, caption) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === caption).click();
  const wait = async (condition, message) => {
    for (let attempt = 0; attempt < 160; attempt++) {
      const result = await condition();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw Error(message);
  };
  await wait(() => window.KnowledgeUI && history.state?.analysisMode, '控制台尚未初始化');
  ConsoleNavigation.navigate('knowledge');
  document.querySelector('#knowledge-open-card').click();
  const add = await wait(() => document.querySelector('#knowledge-documents-add')?.checkVisibility() &&
    document.querySelector('#knowledge-documents-add'), '找不到添加资料');
  add.click();
  const picker = await wait(() => document.querySelector('#knowledge-create-file'), '无法选择文件');
  const files = new DataTransfer();
  files.items.add(new File(['封装业务资料。'], '公司标注甲.txt'));
  files.items.add(new File(['两家公司名称说明。'], '公司标注乙.txt'));
  files.items.add(new File(['松衡电子与嘉禾纺织分别披露年报。'], '待核对资料.txt'));
  picker.files = files.files;
  picker.dispatchEvent(new Event('change', {bubbles: true}));
  const labels = await wait(() => [...wizard().querySelectorAll('fieldset')].find(group => group.querySelector('legend')?.textContent === '公司标签'),
    '没有逐份公司标签');
  const [one, two, untagged] = labels.querySelectorAll('textarea');
  if (untagged.value) throw Error('第三份资料出现了意外的公司标签');
  one.value = '松衡电子';
  two.value = '嘉禾纺织\nACME, Inc.';
  for (const input of [one, two]) input.dispatchEvent(new Event('input', {bubbles: true}));
  click(wizard(), '开始导入');
  await wait(() => [...wizard().querySelectorAll('.knowledge-import-row .tag')].filter(tag => tag.textContent === '可检索').length === 3,
    '资料未全部发布');
  click(wizard(), '查看文档列表');
  await wait(() => add.checkVisibility(), '无法回到文档');
  const index = async () => {
    const {items} = await api('knowledge/documents');
    return Object.fromEntries(items.map(item => [item.filename, item.metadata.companies]));
  };
  const before = await index();
  const expected = {'公司标注甲.txt': ['松衡电子'], '公司标注乙.txt': ['嘉禾纺织', 'ACME, Inc.'], '待核对资料.txt': []};
  for (const [name, companies] of Object.entries(expected))
    if (JSON.stringify(before[name]) !== JSON.stringify(companies)) throw Error('标签保存有误 · ' + name);
  const preview = document.querySelector('#knowledge-company-preview');
  preview.open = true;
  await wait(() => preview.querySelector('[type="submit"]'), '无法加载预检界面');
  click(preview, '运行预检');
  const card = await wait(() => preview.querySelector('[data-company-preview-status="ambiguous"]'), '预检没有识别多家公司');
  if (!['待核对资料.txt', '松衡电子', '嘉禾纺织', '第 1 段'].every(value => card.textContent.includes(value)))
    throw Error('预检缺少文档、公司或段落证据');
  const after = await index();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('预检改变了文档标签');
  const initial = (await api('knowledge/documents')).items.find(item => item.filename === '待核对资料.txt');
  const source = await api('knowledge/citations/' + initial.id + ':0');
  card.querySelector('details').open = true;
  const selected = card.querySelector('form textarea');
  if (selected.value) throw Error('歧义结果不应替用户预选标签');
  selected.value = '松衡电子';
  click(card, '确认标签并排队');
  await wait(() => [...card.querySelectorAll('button')].some(button => button.textContent === '查看补标版本'), '没有补标任务回执');
  const labelled = await wait(async () => {
    const {items} = await api('knowledge/documents');
    return items.find(item => item.active && item.metadata.company_labels_from === initial.id);
  }, '补标任务未发布');
  if (JSON.stringify(labelled.metadata.companies) !== '["松衡电子"]') throw Error('补标版本保存了未确认的公司');
  const {vector_index: coverage} = await api('knowledge/documents/' + labelled.id);
  if (expectVectors && (!coverage.total || coverage.indexed !== coverage.total || !coverage.dimension))
    throw Error('补标版本发布时向量覆盖不完整');
  const oldCitation = await api('knowledge/citations/' + initial.id + ':0');
  if (oldCitation.document.active || JSON.stringify(oldCitation.chunk) !== JSON.stringify(source.chunk)) throw Error('旧引用有变化');
  click(card, '查看补标版本');
  const detail = document.querySelector('#knowledge-detail');
  await wait(() => detail.textContent.includes('查看补标前版本') && detail.textContent.includes('主体：松衡电子'), '新旧版本入口不可用');
  click(detail, '查看补标前版本');
  await wait(() => !detail.textContent.includes('查看补标前版本'), '无法返回补标前版本');
  return {published: 3, perFileLabels: true, ambiguousWithEvidence: true, previewReadOnly: true,
    confirmedLabelsPublished: true, oldCitationPreserved: true, coverage};
};
