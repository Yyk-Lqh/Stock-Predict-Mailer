/* gstack /browse on browser_console_fixture.py --port 8974 --record-fixtures. */
(() => {
  if (location.origin !== 'http://127.0.0.1:8974') throw Error('Use the disposable activity fixture');
  const checks = [], realFetch = window.fetch;
  const chart = $('record-activity-canvas'), picker = $('record-day');
  const context = chart.getContext('2d'), stroke = context.stroke;
  let outlines = 0;
  context.stroke = function(...args) { outlines++; return stroke.apply(this, args); };
  const progress = () => $('record-activity-period').textContent;
  const pointLabel = () => $('record-activity-cursor').textContent;
  const loaded = () => recordLoaded && !recordBusy;
  const assert = (ok, label) => { if (!ok) throw Error(label); };
  async function wait(test, label) {
    for (let i = 0; i < 180; i++) {
      if (test()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(label);
  }
  function search(value) {
    $('record-query').value = value;
    $('record-query').dispatchEvent(new Event('input', {bubbles: true}));
  }
  const key = name => chart.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));
  const view = name => document.querySelector(`[data-activity-view="${name}"]`).click();
  function pointer(type, clientX, clientY, pointerType = 'mouse') {
    chart.dispatchEvent(new PointerEvent(type, {clientX, clientY, pointerType, pointerId: 8, button: 0}));
  }
  function selectVisibleDay(date, count) {
    const box = chart.getBoundingClientRect();
    for (let x = box.right - 9; x >= Math.max(box.left, box.right - 190); x -= 3) {
      for (let y = box.top + 4; y < box.bottom - 3; y += 3) {
        pointer('pointermove', x, y);
        if (pointLabel() !== `${date} · ${count} 次任务`) continue;
        pointer('pointerdown', x, y, 'touch');
        pointer('pointerup', x, y, 'touch');
        return;
      }
    }
    throw Error(`Could not point to ${date} (${count}) in the rendered chart`);
  }
  function emptyGrid() {
    const start = Date.parse(picker.min), firstSlot = (new Date(start).getUTCDay() + 6) % 7;
    const count = Math.round((Date.parse(picker.max) - start) / 86400000) + 1;
    const weeks = Math.ceil((firstSlot + count) / 7), box = chart.getBoundingClientRect();
    const unitX = Math.min(23, (box.width - 40) / weeks), unitY = Math.min(unitX, (box.height - 27) / 7);
    const origin = (box.width - weeks * unitX) / 2;
    const alpha = (x, y) => chart.getContext('2d').getImageData(Math.floor(x * chart.width / box.width),
      Math.floor(y * chart.height / box.height), 1, 1).data[3];
    const empty = Array.from({length: weeks * 7}, (_, slot) => {
      const x = origin + Math.floor(slot / 7) * unitX, y = 19 + (slot % 7 + .4) * unitY;
      return alpha(x + .4 * unitX, y) > 0 && alpha(x + .9 * unitX, y) === 0;
    }).every(Boolean);
    const outside = firstSlot ? 0 : firstSlot + count;
    return {empty, x: box.left + origin + (Math.floor(outside / 7) + .4) * unitX, y: box.top + 19 + (outside % 7 + .4) * unitY};
  }

  (async () => {
    await wait(() => loaded() && !picker.disabled && chart.clientWidth && progress().includes('70 次任务'), 'Initial activity');
    const chartCard = $('record-activity').getBoundingClientRect(), content = $('task-records').getBoundingClientRect();
    assert(Math.abs((chartCard.left - content.left) - (content.right - chartCard.right)) <= 1,
      'Activity card should be centered in the records pane');
    assert(chart.clientWidth === $('record-activity-scroll').clientWidth, 'Chart should fit its card');
    assert(records.length === 30 && recordCursor !== null, 'Activity only counted the first page');
    const today = picker.max;
    selectVisibleDay(today, 70);
    await wait(() => loaded() && picker.value === today && records.length === 30, 'Flat cell drilldown');
    assert($('record-count').textContent.includes('70 条匹配'), 'Drilldown and chart totals differ');
    await loadRecords();
    assert(records.length === 60 && picker.value === today, 'Day paging lost its date');
    await loadRecords();
    assert(records.length === 70 && !recordCursor, 'Day paging duplicated or omitted records');
    const row = $('record-list').querySelector('.task-row');
    row.click();
    await wait(() => !$('record-detail').hidden, 'Task detail');
    DesktopRecords.returnToTasks();
    assert(picker.value === today && document.activeElement === row, 'Returning from details lost the day or row focus');
    checks.push('flat-cell-70-counts-with-30-60-70-pagination-and-detail-return');

    $('record-day-clear').click();
    await wait(() => loaded() && !picker.value, 'Clear day');
    view('skyline');
    await new Promise(resolve => setTimeout(resolve, 650));
    selectVisibleDay(today, 70);
    await wait(() => loaded() && picker.value === today, 'Skyline column drilldown');
    chart.focus(); key('End'); key('ArrowUp'); key('Enter');
    await wait(() => loaded() && picker.value !== today && records.length === 0, 'Zero day keyboard drilldown');
    assert($('record-list').textContent.includes('该日期没有匹配'), 'Empty date feedback missing');
    key('Escape');
    await wait(() => loaded() && !picker.value, 'Keyboard clear');
    checks.push('same-day-in-skyline-and-keyboard-selection-of-an-empty-date');

    let release, held = false;
    const pending = new Promise(resolve => {release = resolve;});
    const query = url => String(url).startsWith('/api/tasks/records?') ? new URL(url, location.href).searchParams : null;
    window.fetch = async (url, options) => {
      const response = await realFetch(url, options);
      if (query(url)?.get('q') === 'PAGE-06') { held = true; await pending; }
      return response;
    };
    try {
      search('PAGE-06');
      await wait(() => held, 'Delayed aggregate');
      assert($('record-activity-scroll').hidden, 'New search showed old counts while loading');
      search('PAGE-000');
      await wait(() => loaded() && progress().includes('1 次任务'), 'New search count');
    } finally { release(); window.fetch = realFetch; }
    await new Promise(resolve => setTimeout(resolve, 130));
    assert(progress().includes('1 次任务') && records[0].id === 'browser-record-000', 'Late search changed the chart or list');
    window.fetch = (url, options) => query(url) ? Promise.resolve(new Response(
      JSON.stringify({error: {message: '合成读取失败'}}), {status: 503, headers: {'Content-Type': 'application/json'}})) : realFetch(url, options);
    search('PAGE-00');
    await wait(() => $('desktop-record-feedback').dataset.state === 'failed', 'Activity failure');
    assert(pointLabel().includes('读取失败') && $('record-activity-scroll').hidden, 'Failure was drawn as zero activity');
    window.fetch = realFetch;
    $('desktop-record-feedback').querySelector('button').click();
    await wait(() => loaded() && progress().includes('10 次任务'), 'Failed chart retry');
    checks.push('stale-search-response-and-failed-aggregate-retry');

    search('');
    await wait(() => loaded() && progress().includes('70 次任务'), 'Reset search');
    assert(DesktopRecords.useRange('legacy'), 'History range unavailable');
    await wait(() => loaded() && progress().includes('0 次任务'), 'History must use its own activity');
    view('flat');
    await wait(() => emptyGrid().empty, 'Zero-activity dates and partial weeks must have filled cells separated by gaps');
    const outside = emptyGrid();
    pointer('pointerdown', outside.x, outside.y, 'touch');
    pointer('pointerup', outside.x, outside.y, 'touch');
    assert(!picker.value, 'An out-of-range placeholder was selectable');
    selectVisibleDay(today, 0);
    await wait(() => loaded() && picker.value === today && records.length === 0, 'Clicking a zero-task date must open its empty list');
    checks.push('all-empty-dates-and-calendar-padding-render-as-blank-cells');
    assert(DesktopRecords.useRange('standard'), 'Standard range unavailable');
    await wait(() => loaded() && progress().includes('70 次任务'), 'Mode did not restore standard activity');
    $('records-tabs').querySelector('[data-record-tab="forecasts"]').click();
    assert(!$('record-activity').checkVisibility(), 'Activity appeared in forecast archives');
    $('records-tabs').querySelector('[data-record-tab="tasks"]').click();
    await wait(() => chart.checkVisibility(), 'Return from forecast archives');
    view('flat');
    assert(outlines === 0, 'Date cells should never draw an outline in either view or when selected');
    checks.push('scope-aware-chart-and-separate-forecast-archive');
    window.recordsActivityQA = {checks, state: 'passed'};
  })().catch(error => { window.recordsActivityQA = {checks, state: 'failed', error: error.stack}; })
    .finally(() => { window.fetch = realFetch; context.stroke = stroke; });
})();
