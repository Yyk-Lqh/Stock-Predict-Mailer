/* Run against browser_console_fixture.py with a fresh standard-mode workspace. */
(async () => {
  const element = id => document.getElementById(id);
  const assertion = (condition, message) => { if (!condition) throw Error(message); };
  const wait = async (condition, name) => {
    for (let i = 0; i < 150; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Timeout: ' + name);
  };
  const set = (id, value) => {
    const input = element(id);
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
    input.dispatchEvent(new Event('input', {bubbles:true}));
  };
  const create = async previous => {
    element('new-analysis').click();
    await wait(() => element('conversation-id').value && element('conversation-id').value !== previous &&
      !element('new-analysis').disabled, 'create conversation');
    return element('conversation-id').value;
  };
  const fetchNormally = window.fetch;
  const checks = [];
  let release;
  try {
    assertion(location.port === '8768' && AnalysisMode.active() === 'standard', 'Use the standard-mode fixture');
    await wait(() => consoleConfigState === 'ready', 'initial configuration');
    const first = await create(element('conversation-id').value);
    element('try-sample').click();
    await wait(() => element('task-data').value.includes('console-mock') && !element('try-sample').disabled, 'load sample');
    const question = '同一轮问题不因网络断线重复运行';
    set('conversation-message', question);
    set('task-recipient', 'fixture@example.invalid');
    set('task-notify', true);
    const second = await create(first);
    const open = async id => {
      const button = await (async () => {
        await wait(() => document.querySelector(`[data-conversation="${id}"]`), 'conversation row');
        return document.querySelector(`[data-conversation="${id}"]`);
      })();
      button.click();
      await wait(() => element('conversation-id').value === id && !element('task-form').inert, 'restore conversation');
    };
    await open(first);
    assertion(element('conversation-message').value === question, 'Draft question was lost');
    assertion(!element('task-notify').checked && element('task-recipient').value === 'fixture@example.invalid',
      'Draft restored mail authorization or lost the address text');
    checks.push('会话草稿恢复时关闭邮件授权');

    const requests = [], receipts = [];
    const held = new Promise(resolve => { release = resolve; });
    window.fetch = async (path, options) => {
      const response = await fetchNormally(path, options);
      if (path !== '/api/tasks' || options?.method !== 'POST') return response;
      requests.push(JSON.parse(options.body));
      if (!response.ok) return response;
      receipts.push((await response.clone().json()).id);
      if (requests.length === 1) throw new TypeError('Fixture dropped the accepted receipt');
      await held;
      return response;
    };
    element('task-form').requestSubmit();
    await wait(() => receipts.length === 1 && !pendingSubmissions.has('standard'), 'accepted request with lost receipt');
    assertion(element('conversation-message').value === question, 'Failed response discarded the draft');
    element('task-form').requestSubmit();
    await wait(() => receipts.length === 2, 'retry receipt');
    assertion(Boolean(requests[0].submission_id) && requests[0].submission_id === requests[1].submission_id &&
      receipts[0] === receipts[1], 'Retry created a second task');
    assertion(requests.every(body => body.notify === false && !body.recipient && !body.recipients),
      'Unapproved addresses were submitted');
    checks.push('回执断线后保留输入并重用同一任务');

    await open(second);
    set('conversation-message', '另一个会话的独立草稿');
    release();
    await wait(() => !pendingSubmissions.has('standard'), 'release delayed receipt');
    assertion(element('conversation-message').value === '另一个会话的独立草稿' && element('conversation-id').value === second,
      'Delayed receipt changed the selected conversation');
    await open(first);
    assertion(!element('conversation-message').value && Workbench.result()?.id === receipts[0],
      'Accepted question was not consumed from the originating draft or restored task differs');
    checks.push('迟到回执只清理发起会话的已提交问题');
    document.body.dataset.standardSubmissionTest = JSON.stringify({checks});
  } catch (error) {
    document.body.dataset.standardSubmissionTest = JSON.stringify({checks, error:error.stack});
  } finally {
    release?.();
    window.fetch = fetchNormally;
  }
})();
