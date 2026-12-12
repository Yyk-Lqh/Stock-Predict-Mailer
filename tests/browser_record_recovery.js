/* Run with browser_console_fixture.py --record-fixtures. */
(async () => {
  const fixture = 'browser-record-001';
  const path = '/api/tasks/' + fixture;
  const detail = document.getElementById('record-detail');
  const fetchOriginal = window.fetch;
  const observations = {};
  const wait = async (check, description) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('等待超时 · ' + description);
  };
  const button = label => [...detail.querySelectorAll('button')].find(el => el.textContent === label);
  let taskReads = 0;
  let eventReads = 0;
  window.recordRecoveryQA = {stage: 'starting'};
  try {
    await wait(() => document.body.dataset.view === 'records' && memoryKey, '任务列表');
    document.querySelector('#rail-modes [data-desktop-mode="hall"]').click();
    await wait(() => AnalysisMode.active() === 'standard', '普通模式');
    window.fetch = (url, options) => {
      if (url === path && ++taskReads === 1) {
        return Promise.resolve(new Response('<p>unavailable</p>', {status: 502}));
      }
      if (String(url).startsWith(path + '/events?')) ++eventReads;
      return fetchOriginal(url, options);
    };
    location.hash = '#records/task/' + fixture;
    await wait(() => button('重新读取'), '读取失败可以重试');
    observations.failure = detail.querySelector('[role="status"]').textContent;
    button('重新读取').click();
    await wait(() => eventReads === 1 && detail.querySelector('.record-events') && detail.textContent.includes('PAGE-001') &&
      !detail.textContent.includes('正在读取任务详情'),
      '任务与执行事件');
    observations.initialReads = taskReads - 1;
    observations.eventReads = eventReads;

    const back = detail.querySelector('button');
    back.focus();
    back.click();
    observations.focus = document.activeElement.id || document.activeElement.tagName;
    const passed = observations.failure.includes('502') && observations.failure.includes('无法读取控制台响应') &&
      observations.initialReads === 1 && observations.focus === 'records-heading' && location.hash === '#records';
    window.recordRecoveryQA = {stage: passed ? 'passed' : 'failed', ...observations};
  } catch (error) {
    window.recordRecoveryQA = {stage: 'failed', error: error.stack, ...observations};
  } finally {
    window.fetch = fetchOriginal;
  }
})();
