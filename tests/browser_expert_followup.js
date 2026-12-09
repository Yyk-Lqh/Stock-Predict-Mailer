/* gstack /browse against the disposable expert fixture, after browser_expert_handoff.js. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18783' || window.expertHandoffQA?.stage !== 'passed') throw Error('Run the expert handoff fixture first');
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const wait = async (condition, message) => {
    for (let count = 0; count < 200; count++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(message);
  };
  const field = $('conversation-message');
  const setDraft = value => { field.value = value; field.dispatchEvent(new Event('input', {bubbles:true})); };
  const report = () => $('report').querySelector('.expert-report');
  const openFollowup = () => {
    AnalysisInput.open('report');
    const button = [...report().querySelectorAll('button')].find(item => item.textContent === '继续核对');
    assert(button && button.checkVisibility(), 'No follow-up action in report');
    return button;
  };
  const checks = [];
  const originalFetch = window.fetch;
  let submitted;
  window.expertFollowupQA = {stage:'starting',checks};
  (async () => {
    const first = Workbench.result();
    const cid = taskBrief(first).conversation_id;
    const readUrl = '/api/conversations/' + encodeURIComponent(cid) + '?limit=1';
    const data = first.artifacts[0].parts[0].data.analysis;
    const existing = '先核对合并报表与母公司报表。';
    setDraft(existing);
    let resumeRead;
    let reads = 0;
    window.fetch = (url, options) => {
      if (url === '/api/tasks' && options.method === 'POST') submitted = JSON.parse(options.body);
      if (url === readUrl) {
        reads++;
        if (reads === 1) return new Promise(resolve => { resumeRead = () => resolve(originalFetch(url, options)); });
      }
      return originalFetch(url, options);
    };
    const request = openFollowup();
    request.click(); request.click();
    await wait(() => resumeRead, 'No conversation verification request');
    showTask(first);
    const refreshed = openFollowup();
    assert(refreshed !== request && refreshed.getAttribute('aria-disabled') === 'true', 'Terminal report refresh lost the pending state');
    refreshed.click();
    assert(reads === 1, 'Refreshing the report allowed duplicate checks');
    resumeRead();
    await wait(() => $('report-inspector').hidden && field.value.includes('【尚缺资料】'), 'Could not generate the follow-up draft');
    const staged = field.value;
    assert(staged.startsWith(existing) && staged.includes('经营现金流明细') && staged.includes('检查原文与回执'), 'Missing original draft or research checks');
    assert(document.activeElement === field && !submitted, 'Follow-up did not focus the composer or automatically submitted');
    assert(AnalysisMode.read(draftKey(cid)).message === staged, 'Follow-up draft was not persisted');
    openFollowup().click();
    await wait(() => $('report-inspector').hidden, 'Repeated follow-up did not return to the composer');
    assert(field.value === staged, 'Repeated follow-up duplicated the checklist');
    checks.push('draft-focus-persistence-and-duplicate-click');

    const savedData = $('task-data').value;
    $('task-data').value = JSON.stringify({prediction:{...data.prediction,subject:'OTHER.SZ'}});
    openFollowup().click();
    await wait(() => report().textContent.includes('草稿已换用其他预测'), 'Different predictions were not detected');
    assert(field.value === staged && !submitted, 'Other-prediction draft was overwritten');
    $('task-data').value = savedData;
    setDraft('核'.repeat(field.maxLength));
    openFollowup().click();
    await wait(() => report().textContent.includes('接近字数上限'), 'Long draft had no feedback');
    assert(field.value.length === field.maxLength, 'Long draft was trimmed');
    setDraft(staged);
    $('report-close').click();
    checks.push('prediction-mismatch-and-length-preserve-draft');

    $('analysis-send').click();
    await wait(() => Workbench.result()?.id !== first.id && Workbench.result()?.status.state === 'completed', 'User did not complete the follow-up task');
    assert(submitted?.conversation_id === cid && submitted.message === staged && submitted.expert_id === 'research-notes', 'Wrong conversation, role or text on submission');
    assert(!submitted.expert_market && !submitted.notify && !submitted.knowledge_to_model, 'Previous permissions were carried into the follow-up');
    const completed = Workbench.result();
    await Workbench.record(first);
    const currentDraft = field.value;
    openFollowup().click();
    await wait(() => report().textContent.includes('已有后续轮次'), 'An older report was allowed to seed the latest conversation');
    assert(field.value === currentDraft, 'Older report altered a newer draft');
    await Workbench.record(completed);
    checks.push('manual-submit-and-stale-report-guard');

    window.fetch = (url, options) => url === readUrl
      ? Promise.resolve(Response.json({error:{code:'FORBIDDEN'}},{status:403})) : originalFetch(url, options);
    openFollowup().click();
    await wait(() => report().textContent.includes('当前无权访问'), 'Missing inaccessible conversation feedback');
    assert(field.value === currentDraft, 'Unavailable conversation altered the draft');
    window.fetch = originalFetch;
    openFollowup().click();
    await wait(() => $('report-inspector').hidden && field.value.includes('【验证条件】'), 'Retry did not prepare the latest report');
    checks.push('failed-read-and-retry');
    window.expertFollowupQA = {stage:'passed',checks};
  })().catch(error => { window.expertFollowupQA = {stage:'failed',checks,error:error.stack}; })
    .finally(() => { window.fetch = originalFetch; });
})();
