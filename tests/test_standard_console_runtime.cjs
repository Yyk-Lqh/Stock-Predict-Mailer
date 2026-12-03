const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness(module, globals) {
  const visibility = new Map();
  const document = {hidden: false, body: {dataset: {view: 'records'}},
    addEventListener: (name, fn) => visibility.set(name, fn),
    createElement: () => ({append() {}, setAttribute() {}})};
  const context = vm.createContext({document, AbortController, window: {addEventListener() {}},
    setTimeout: () => 1, clearTimeout() {}, ...globals});
  vm.runInContext(fs.readFileSync(`src/stock_predict_mailer/control/web/modules/${module}.js`, 'utf8'), context);
  return {context, document, visibility};
}

async function checkMarket() {
  const snapshot = {source: '测试行情', as_of: '2026-12-03T01:00:00Z'};
  const calls = [];
  let mode = 'standard';
  const {context, document, visibility} = harness('market-feed', {
    AnalysisMode: {active: () => mode},
    fetch: (_url, {signal}) => new Promise(resolve => calls.push({signal, resolve})),
  });
  const feed = context.PonyMarketFeed;
  const finish = index => calls[index].resolve({ok: true, json: async () => ({status: 'stale', snapshot})});
  const stale = [];
  feed.attach({stale: value => stale.push(value)});
  assert.equal(calls.length, 0, 'Task records do not poll market data');
  document.body.dataset.view = 'analysis';
  feed.view();
  assert.equal(calls.length, 1);
  mode = 'professional';
  feed.view();
  assert.equal(calls[0].signal.aborted, true);
  finish(0);
  await new Promise(setImmediate);
  assert.equal(stale.length, 0, 'Ignore a response from the previous view');
  mode = 'standard';
  feed.view();
  finish(1);
  await new Promise(setImmediate);
  assert.equal(stale[0], snapshot, 'Show stale cached data with its original source and time');
  feed.attach({stale: value => stale.push(value)});
  assert.equal(stale[1], snapshot);
  document.hidden = true;
  visibility.get('visibilitychange')();
  await feed.pull();
  assert.equal(calls.length, 2, 'Hidden tabs do not fetch quotes');
}

async function checkPoller() {
  const task = {id: 'standard-run', status: {state: 'completed'}};
  const calls = [], shown = [];
  const {context, document} = harness('desktop-poll', {
    $: () => ({prepend() {}}), currentTask: task.id, eventCursor: 0, memoryKey: '',
    AnalysisMode: {capture: () => ({mode: 'standard'}), current: () => true},
    taskMode: () => 'standard', displayedTaskMode: () => 'standard',
    PonyOffice: {sync() {}}, runvizSample() {}, showTask: value => shown.push(value),
    api: async (path, _method, _data, signal) => {
      calls.push({path, signal});
      return calls.length === 1 ? await new Promise(resolve => { calls[0].resolve = resolve; })
        : path.includes('/events') ? {events: []} : task;
    },
  });
  const poller = context.window.DesktopPoll;
  await poller.request(task.id);
  assert.equal(calls.length, 0, 'Poller starts outside analysis without reading');
  document.body.dataset.view = 'analysis';
  const first = poller.resume();
  assert.equal(calls.length, 1);
  document.body.dataset.view = 'records';
  poller.view('records');
  assert.equal(calls[0].signal.aborted, true);
  calls[0].resolve(task);
  await first;
  assert.equal(shown.length, 0, 'Late result is ignored after leaving');
  document.body.dataset.view = 'analysis';
  await poller.resume();
  assert.deepEqual(calls.slice(1).map(call => call.path), ['tasks/standard-run', 'tasks/standard-run/events?after=0']);
  assert.deepEqual(shown, [task]);
  const cancel = poller.beginCancel();
  assert.ok(cancel);
  assert.equal(poller.beginCancel(), null, 'Repeated clicks share the cancel guard');
  poller.endCancel(cancel);
}

async function checkWorkbenchSample() {
  const model = {id: 'mock-profile', enabled: true, provider: 'mock'};
  const elements = new Map();
  const received = [];
  let revision = 0;
  const {context, document} = harness('console-guide', {
    $: id => {
      if (!elements.has(id)) elements.set(id, {focus() {}});
      return elements.get(id);
    },
    profiles: [model],
    AnalysisMode: {model: () => model.id, capture: () => ({mode: 'standard'}), current: () => true,
      write: (_name, id) => received.push(id)},
    applySample: () => received.push('sample'), draftSchedule() {}, notice() {},
    window: {Workbench: {revision: () => revision, newAnalysis: () => { throw Error('Sample must retain its session'); }},
      AnalysisInput: {currentPrediction: () => null, update() {}}},
  });
  document.body.dataset.view = 'analysis';
  await elements.get('try-sample').onclick();
  assert.deepEqual(received, [model.id, 'sample']);
  context.profiles = [];
  context.api = async () => { revision++; return model; };
  context.refresh = async () => {};
  await elements.get('try-sample').onclick();
  assert.deepEqual(received, [model.id, 'sample'], 'A late sample cannot replace another session\'s input');
}

(async () => {
  await checkMarket();
  await checkPoller();
  await checkWorkbenchSample();
  console.log('Standard console runtime checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
