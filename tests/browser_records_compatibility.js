/* Serve the current web assets from a console backend without activity support. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8977') throw Error('Use the disposable mixed-version fixture');
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  async function wait(read, label) {
    for (let i = 0; i < 160; i++) {
      if (read()) return;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw Error(`Timeout: ${label}`);
  }
  const loaded = () => recordLoaded && !recordBusy;
  (async () => {
    const session = await api('session');
    assert(!Object.hasOwn(session, 'task_records_activity'), 'The fixture already supports task activity');
    try {
      await api('tasks/records?activity=1');
      throw Error('The fixture must reject the new activity parameter');
    } catch (error) {
      if (error.status !== 400) throw error;
    }
    const prefs = AnalysisMode.read('records-view');
    AnalysisMode.write('records-view', {...prefs, day: '2024-03-05'});
    DesktopRecords.identityChanged();
    await wait(() => loaded() && records.length === 30, 'Task list on the old backend');
    assert($('record-count').textContent.includes('70 条匹配'), 'Stored date changed the unfiltered count');
    assert($('record-activity-cursor').textContent.includes('重启控制台') && $('record-activity-scroll').hidden,
      'Missing a specific outdated-service message');
    assert($('record-day').disabled && !$('record-day').value, 'Unavailable date filter looked active');
    await loadRecords();
    assert(records.length === 60 && recordCursor, 'Pagination failed on the old backend');
    DesktopRecords.useRange('legacy');
    await wait(() => loaded() && $('record-count').textContent.includes('0 条匹配'), 'Empty legacy list');
    assert($('desktop-record-feedback').dataset.state === 'ready', 'Empty legacy scope was marked as a failure');
    window.recordsCompatibilityQA = {state: 'passed'};
  })().catch(error => { window.recordsCompatibilityQA = {state: 'failed', error: error.stack}; });
})();
