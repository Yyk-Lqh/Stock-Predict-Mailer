/* Run with gstack against a disposable browser_console_fixture.py. */
window.verifyKnowledgeSegmentation = async (publish = false, expectVectors = false) => {
  const wizard = () => document.querySelector('.knowledge-create-main');
  const find = (root, title) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === title);
  const input = title => [...wizard().querySelectorAll('label')].find(label => label.textContent === title)
    ?.querySelector('input,select');
  const fill = (control, value) => {
    control.value = value;
    control.dispatchEvent(new Event('input', {bubbles:true}));
  };
  async function wait(read, title) {
    for (let i = 0; i < 150; i++) {
      const result = read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw Error(title);
  }
  const result = () => wizard().querySelector('.knowledge-segment-results');
  if (publish) {
    const expected = result().querySelector('article > p').textContent;
    find(wizard(), '开始导入').click();
    await wait(() => [...wizard().querySelectorAll('.knowledge-import-row .tag')].filter(tag => tag.textContent === '可检索').length === 2,
      '两份文档未发布');
    const articles = [...wizard().querySelectorAll('.knowledge-import-row')];
    find(articles.find(row => row.textContent.includes('父子试跑.txt')), '查看文档').click();
    await wait(() => document.querySelector('#knowledge-detail .source-excerpt p.source-text')?.textContent === expected,
      '已发布分段与预览不同');
    if (!document.querySelector('#knowledge-detail').textContent.includes('主题：合成验证'))
      throw Error('主题标签未进入发布版本');
    const coverage = document.querySelector('#knowledge-detail').textContent.match(/当前向量索引已收录 (\d+) \/ (\d+) 段 · (\d+) 维/);
    if (expectVectors && (!coverage || coverage[1] !== coverage[2] || !Number(coverage[1])))
      throw Error('已发布文档的向量索引覆盖不完整');
    return {published:2, previewMatches:true, topicPersisted:true,
      ...(coverage ? {indexed:Number(coverage[1]), dimension:Number(coverage[3])} : {})};
  }
  await wait(() => window.KnowledgeUI && history.state?.analysisMode, '控制台尚未初始化');
  ConsoleNavigation.navigate('knowledge');
  document.querySelector('#knowledge-open-card').click();
  const add = await wait(() => document.querySelector('#knowledge-documents-add')?.checkVisibility() &&
    document.querySelector('#knowledge-documents-add'), '找不到添加资料');
  add.click();
  await wait(() => document.querySelector('#knowledge-create-file'), '文件选择器不可用');
  const files = new DataTransfer();
  files.items.add(new File(['预览甲段落   连续空格。访问 https://example.invalid/test\n' + '甲'.repeat(260) + '||' +
    '甲'.repeat(160) + '\nChildMarker 次段上下文。'],
    '父子试跑.txt'));
  files.items.add(new File(['<h1>HTML 试跑</h1><p>SecondSource 独立文档</p>'], '另一份合成文档.html'));
  const picker = document.querySelector('#knowledge-create-file');
  picker.files = files.files; picker.dispatchEvent(new Event('change'));
  await wait(result, '分段与标签步骤未打开');
  if (expectVectors) await wait(() => wizard().textContent.includes('每个分段完成向量化后才发布。'),
    '导入向导未显示向量化发布条件');
  const options = wizard().querySelector('.knowledge-segment-preview select');
  options.selectedIndex = 1; options.dispatchEvent(new Event('change'));
  find(wizard(), '查看分段预览').click();
  await wait(() => result().textContent.includes('SecondSource'), 'HTML 文件预览失败');
  options.selectedIndex = 0; options.dispatchEvent(new Event('change'));
  if (result().textContent.includes('SecondSource')) throw Error('来源切换仍显示旧内容');
  wizard().querySelector('[value="parent_child"]').click();
  fill(input('分段最大长度（字符）'), '400');
  fill(input('分段分隔符'), '||');
  fill(input('父块最大长度（字符）'), '1000');
  fill(input('相邻分段重叠（字符）'), '0');
  [...wizard().querySelectorAll('label')].find(label => label.textContent.includes('移除网址')).querySelector('input').click();
  [...wizard().querySelectorAll('label')].find(label => label.textContent.includes('连续空白')).querySelector('input').click();
  fill(input('主题标签（可选，逗号分隔）'), '合成验证、合成验证');
  find(wizard(), '查看分段预览').click();
  await wait(() => result().querySelector('details')?.textContent.includes('ChildMarker'), '父块上下文没有返回');
  if (result().textContent.includes('example.invalid') || !result().textContent.includes('预览甲段落 连续空格'))
    throw Error('清洗规则未应用');
  if (!result().querySelector('article > p').textContent.endsWith('||')) throw Error('自定义分隔符未应用');
  result().querySelector('details').open = true;
  return {twoSources:true, parentContext:true, textCleanup:true, customBoundary:true};
};
