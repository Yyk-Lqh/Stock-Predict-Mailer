/* Use gstack on the disposable 390px guide fixture. */
(async () => {
  window.usageGuideNarrowQA = {stage: 'starting'};
  const assert = (value, message) => { if (!value) throw Error(message); };
  async function wait(check, message) {
    for (let i = 0; i < 120; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw Error(message);
  }
  try {
    assert(location.origin === 'http://127.0.0.1:19922' && innerWidth === 390, 'Expected the narrow guide fixture');
    await wait(() => !document.querySelector('.guide-page').hidden, 'Guide did not open');
    $('sidebar-toggle').click();
    if (document.documentElement.dataset.theme !== 'dark') $('theme-toggle').click();
    if ($('sidebar-toggle').getAttribute('aria-expanded') === 'true') $('sidebar-toggle').click();
    const query = $('guide-query'), selector = $('guide-topic'), results = $('guide-search-results');
    const search = value => {
      query.value = value;
      query.dispatchEvent(new Event('input', {bubbles:true}));
    };
    const fits = () => document.documentElement.scrollWidth === innerWidth;
    search('没有这个指引');
    assert($('guide-search-status').textContent.includes('没有匹配'), 'Missing no-results feedback');
    query.focus();
    const escape = new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true});
    query.dispatchEvent(escape);
    assert(escape.defaultPrevented && !query.value && results.hidden && document.activeElement === query, 'Escape did not clear the search in place');
    search('召回测试，汇总证据');
    assert($('guide-search-links').querySelector('a').textContent === '知识库' &&
      $('guide-search-links').querySelector('p').textContent.includes('汇总证据') && fits(), 'Search result context is missing or clipped');
    $('guide-search').requestSubmit();
    assert(location.hash === '#overview/knowledge' && document.activeElement.id === 'guide-knowledge-title' && results.hidden, 'Search did not open and focus the chapter');
    assert(selector.value === 'knowledge' && selector.checkVisibility(), 'Chapter selector did not follow search');
    history.back();
    await wait(() => location.hash === '#overview' && query.value === '召回测试，汇总证据' &&
      document.activeElement === query && !results.hidden, 'Back did not restore the search and keyboard focus');
    assert($('guide-search-links').querySelector('a').dataset.guideTopic === 'knowledge', 'Restored search result changed');
    history.forward();
    await wait(() => location.hash === '#overview/knowledge' && results.hidden, 'Forward did not restore the target chapter');
    selector.value = 'help';
    selector.dispatchEvent(new Event('change', {bubbles:true}));
    assert(location.hash === '#overview/help' && document.activeElement.id === 'guide-help-title' && fits(), 'Mobile topics did not open and focus FAQ');
    history.back();
    await wait(() => selector.value === 'knowledge' && location.hash === '#overview/knowledge', 'Back did not restore the chapter');
    history.forward();
    await wait(() => selector.value === 'help' && location.hash === '#overview/help', 'Forward did not restore the chapter');
    search('模型已删除');
    assert(fits() && !results.hidden && $('guide-search-links').querySelector('a').dataset.guideTopic === 'help' &&
      $('guide-search-links').querySelector('p').textContent.includes('使用工作区配置'), 'FAQ answer is missing or clipped');
    const shortcut = $('guide-open-help-settings-models');
    shortcut.scrollIntoView({block:'center', behavior:'instant'});
    shortcut.focus({preventScroll:true});
    const readingTop = scrollY;
    assert(readingTop > 100, 'FAQ fixture did not scroll');
    shortcut.click();
    await wait(() => location.hash === '#settings/models', 'Help shortcut did not open model settings');
    history.back();
    await wait(() => location.hash === '#overview/help' && document.activeElement === shortcut &&
      Math.abs(scrollY - readingTop) < 3 && query.value === '模型已删除', 'Back lost the shortcut focus or reading position');
    const restoredTop = scrollY;
    query.scrollIntoView({block:'center', behavior:'instant'});
    window.usageGuideNarrowQA = {stage:'passed', width:innerWidth, theme:document.documentElement.dataset.theme,
      chapter:selector.value, results:$('guide-search-links').textContent.trim(), escape:true,
      restoredTop, focus:document.activeElement.id, restoredSearch:query.value};
  } catch (error) {
    window.usageGuideNarrowQA = {stage:'failed', error:error.stack};
  }
})();
