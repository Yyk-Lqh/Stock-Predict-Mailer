/* Fixture only: browser_console_fixture.py --port 8768 --mock-delay 2.
   Add --workflow-knowledge-fixtures and &knowledge=1 to verify scoped citations.
   Open http://127.0.0.1:8768/?standard-report-qa and run with gstack browse eval. */
(async () => {
  const $ = id => document.getElementById(id);
  const checks = [];
  const withKnowledge = new URLSearchParams(location.search).has('knowledge');
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const wait = async (read, label) => {
    for (let attempt = 0; attempt < 180; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`等待超时：${label}`);
  };
  const visible = element => element?.checkVisibility() && !element.closest('[inert]');
  const button = (host, label) => [...host.querySelectorAll('button')]
    .find(item => item.textContent.trim() === label && visible(item) && !item.disabled);
  function click(element, label) {
    assert(visible(element) && !element.disabled, `入口不可操作：${label}`);
    element.focus({preventScroll: true});
    element.click();
  }
  function rail(selector, label) {
    const drawer = $('sidebar-toggle');
    if (visible(drawer) && drawer.getAttribute('aria-expanded') === 'false') click(drawer, '打开导航');
    click(document.querySelector(`#sidebar ${selector}`), label);
  }
  function input(id, value) {
    const field = $(id);
    assert(visible(field) && !field.readOnly, `输入不可操作：${id}`);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event('input', {bubbles: true}));
  }

  const createUrl = URL.createObjectURL;
  const anchorClick = HTMLAnchorElement.prototype.click;
  const fetchNormally = window.fetch;
  const blobs = new Map();
  const downloads = [];
  const responses = [];
  let taskId;
  delete document.body.dataset.standardReportJourney;
  delete window.standardReportJourneyHtml;
  try {
    assert(location.hostname === '127.0.0.1' && location.port === '8768' &&
      new URLSearchParams(location.search).has('standard-report-qa'), '请使用指定的隔离报告夹具');
    await wait(() => typeof consoleConfigState === 'string' && consoleConfigState === 'ready' &&
      history.state?.analysisMode && window.Workbench, '控制台完成初始化');
    assert(profiles.every(profile => profile.provider === 'mock') && !settings.agents.main.endpoint_id &&
      settings.mail.transport === 'file', '夹具只允许本地 Mock 配置');

    if (AnalysisMode.active() !== 'standard') rail('[data-desktop-mode="hall"]', '普通模式');
    await wait(() => AnalysisMode.active() === 'standard' && document.body.dataset.view === 'analysis', '普通工作台');
    const previousConversation = $('conversation-id').value;
    rail('#new-analysis', '新建分析');
    const conversation = await wait(() => {
      const id = $('conversation-id').value;
      return id && id !== previousConversation && !$('task-form').inert && !$('new-analysis').disabled && id;
    }, '新分析会话');

    click($('desktop-sample'), '准备离线示例');
    await wait(() => $('task-data').value.includes('console-mock') && !$('desktop-sample').disabled, '合成资料');
    let library;
    if (withKnowledge) {
      AnalysisInput.open('input');
      $('task-knowledge-query').closest('details').open = true;
      library = await wait(() => [...$('task-knowledge-library').options]
        .find(item => item.textContent === '技术知识问答与文档解读')?.value, '加载本轮知识库');
      input('task-knowledge-library', library);
      input('task-knowledge-query', 'market inventory 000001.SZ');
      click($('task-knowledge-consent'), '确认本轮入模');
    }
    const subject = JSON.parse($('task-data').value).prediction.subject;
    const question = '普通模式验收：核对预测依据和风险。';
    input('conversation-message', question);
    assert(!$('task-notify').checked, '新会话意外授权邮件');
    click($('analysis-send'), '发送');
    taskId = await wait(() => {
      const task = Workbench.result();
      return ['submitted', 'working'].includes(task?.status.state) && task.id;
    }, '接受任务并显示运行状态');
    click($('desktop-feedback-action'), '查看进度');
    assert(visible($('analysis-pane-progress')) && /已提交|运行中/.test($('office-task-state').textContent),
      '工作进度面板未显示在执行状态');
    const analysis = await wait(() => {
      const task = Workbench.result();
      assert(task?.status.state !== 'failed', task?.metadata?.error?.message || '分析失败');
      if (task?.id === taskId && task.status.state === 'completed') return task.artifacts?.[0]?.parts?.[0]?.data?.analysis;
    }, 'Mock 报告生成');
    assert(analysis.prediction.synthetic && analysis.prediction.subject === subject, '报告资料与提交资料不一致');
    assert($('conversation-id').value === conversation && $('conversation-turns').textContent.includes(question), '问题未保存在发起会话');
    checks.push('从左栏新建会话后，使用合成资料发送问题并看到实际进度');

    const reportPath = `/api/tasks/${taskId}/report`;
    window.fetch = async (path, options) => {
      const response = await fetchNormally(path, options);
      if (typeof path === 'string' && /^\/api\/tasks\/[^/]+\/report$/.test(path)) {
        responses.push({path, status: response.status, type: response.headers.get('content-type')});
      }
      return response;
    };
    URL.createObjectURL = function (blob) {
      const url = createUrl.call(this, blob);
      blobs.set(url, blob);
      return url;
    };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && blobs.has(this.href)) downloads.push({name: this.download, blob: blobs.get(this.href)});
      return anchorClick.call(this);
    };

    click($('desktop-feedback-action'), '查看报告');
    await wait(() => visible($('analysis-pane-report')) &&
      $('report').querySelector('.report-head h2')?.textContent.includes(subject), '工作台显示本次报告');
    const download = await wait(() => button($('inspector-actions'), '下载 HTML 报告'), '报告下载按钮');
    let citation;
    if (withKnowledge) {
      const task = Workbench.result();
      const lookup = task.artifacts[0].parts[0].data.knowledge;
      citation = lookup.results[0];
      assert(task.metadata.request.knowledge_library === library && lookup.status === 'matched' &&
        lookup.results.every(item => item.library_id === library && item.filename === 'runtime-guide.txt') &&
        analysis.knowledge_evidence.results.some(item => item.citation_id === citation.citation_id), '报告命中未按所选库生成');
      assert($('result-summary').textContent.includes('知识库命中'), '缺少检索状态');
      click(button($('inspector-actions'), '查看知识证据'), '打开本轮知识证据');
      click($('knowledge-report-evidence').querySelector('[data-knowledge-citation]'), '打开来源定位');
      await wait(() => $('knowledge-report-evidence').textContent.includes('版本 ' + citation.source_version), '打开本轮引用的准确版本');
      checks.push('普通模式按指定知识库生成报告，并可打开引用版本');
    }
    click(download, '下载 HTML 报告');
    const first = await wait(() => downloads[0], '工作台生成下载链接');
    assert(first.name === `analysis-${taskId}.html` && first.blob.type.startsWith('text/html'), '工作台下载类型或任务标识不符');
    const html = await first.blob.text();
    const page = new DOMParser().parseFromString(html, 'text/html');
    assert(/^<!doctype html>/i.test(html) && page.title.includes('预测分析报告') &&
      page.body.textContent.includes(subject) && page.body.textContent.includes('MOCK 合成演示'), '下载内容与本次 Mock 报告不符');
    const bytes = await first.blob.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const sha256 = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
    window.standardReportJourneyHtml = html;
    checks.push('工作台的下载按钮交给浏览器本任务的 HTML 文件，内容标记为 Mock');

    click($('report-close'), '关闭报告');
    rail('[data-view="records"]', '任务记录');
    await wait(() => document.body.dataset.view === 'records' && visible($('record-query')), '任务列表');
    input('record-query', taskId);
    const completed = document.querySelector('#record-chips [data-filter="completed"]');
    click(completed, '筛选已完成');
    const findRow = () => $('record-list').querySelector(`[data-task-id="${CSS.escape(taskId)}"]`);
    const row = await wait(() => visible(findRow()) && completed.classList.contains('active') && findRow(), '同一任务的筛选结果');
    click(row, '打开任务详情');
    const details = $('record-detail');
    await wait(() => button(details, '查看报告与证据'), '历史报告按钮');
    assert(details.textContent.includes(taskId) && details.textContent.includes('普通模式'), '历史详情任务标识不符');
    if (withKnowledge) {
      click(button(details, '查看知识证据'), '打开历史知识证据');
      click(details.querySelector('[data-knowledge-citation]'), '打开历史来源定位');
      await wait(() => details.textContent.includes('版本 ' + citation.source_version), '历史报告引用相同版本');
      checks.push('任务记录可打开同一个历史来源版本');
    }
    click(button(details, '查看报告与证据'), '查看历史报告');
    const historicalDownload = await wait(() => Workbench.result()?.id === taskId &&
      visible($('analysis-pane-report')) && $('report').querySelector('.report-head h2')?.textContent.includes(subject) &&
      button($('inspector-actions'), '下载 HTML 报告'), '历史报告阅读面板');
    click(historicalDownload, '下载历史原报告');
    const second = await wait(() => downloads[1], '历史入口生成下载链接');
    assert(second.name === first.name && second.blob.type.startsWith('text/html') && await second.blob.text() === html,
      '历史入口的下载和工作台的原报告不同');
    assert(responses.length === 2 && responses.every(receipt => receipt.path === reportPath && receipt.status === 200 &&
      receipt.type?.startsWith('text/html')), '报告下载或预览请求未正确关联同一任务');
    const back = await wait(() => {
      const control = document.querySelector('.desktop-report-back');
      return Workbench.result()?.id === taskId && visible($('analysis-pane-report')) && visible(control) && control;
    }, '历史报告返回入口');
    click(back, '返回任务记录');
    await wait(() => document.body.dataset.view === 'records' && visible(findRow()) && document.activeElement === findRow(), '返回同一任务记录并恢复焦点');
    assert($('record-query').value === taskId && completed.classList.contains('active'), '返回任务记录时丢失筛选');
    assert(document.documentElement.scrollWidth <= innerWidth, '任务页产生横向溢出');
    checks.push('历史预览和原始下载指向同一任务，返回后恢复筛选和焦点');
    click(findRow(), '再次打开任务详情');
    click(await wait(() => button(details, '打开分析会话'), '分析会话入口'), '从任务记录打开分析会话');
    await wait(() => Workbench.result()?.id === taskId && visible($('analysis-pane-report')) &&
      $('conversation-id').value === conversation, '恢复同一分析会话');
    checks.push('从任务记录恢复原分析会话及报告');
    document.body.dataset.standardReportJourney = JSON.stringify({checks, taskId, conversation, viewport: innerWidth,
      download: {filename: first.name, bytes: bytes.byteLength, mime: first.blob.type, sha256}});
  } catch (error) {
    document.body.dataset.standardReportJourney = JSON.stringify({checks, taskId, error: error.stack});
  } finally {
    URL.createObjectURL = createUrl;
    HTMLAnchorElement.prototype.click = anchorClick;
    window.fetch = fetchNormally;
  }
})();
