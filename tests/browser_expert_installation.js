/* gstack /browse with browser_console_fixture.py --port 18780. */
(() => {
  if (location.origin !== 'http://127.0.0.1:18780') throw Error('Use the disposable fixture');
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const wait = async (fn, message) => {
    for (let count=0; count<180; count++) {
      if (fn()) return;
      await new Promise(resolve=>setTimeout(resolve, 50));
    }
    throw Error(message);
  };
  const panel = () => ConsoleNavigation.navigate('settings', {panel:'experts'});
  const card = id => document.querySelector('[data-expert-card="'+id+'"]');
  const action = id => card(id)?.querySelector('button');
  const rows = () => [...document.querySelectorAll('.composer-expert-list button')];
  const selected = () => $('composer-expert').textContent.trim();
  const goOrdinary = () => ConsoleNavigation.navigate('analysis', {analysisMode:'standard'});
  const session = 'expert-installation-browser-reload';
  const original = window.fetch;
  let checks = [];
  window.expertInstallQA = {stage:'starting'};
  (async () => {
    await wait(() => memoryKey && window.ExpertSettings, 'Console not ready');
    if (sessionStorage.getItem(session)) {
      const scope = await api('memory/experts');
      assert(scope.installed.includes('earnings'), 'Refresh lost installation');
      assert(['research-notes','due-diligence'].every(id => scope.installed.includes(id)), 'Refresh lost new experts');
      assert(location.hash==='#settings/experts' && !$('experts').hidden, 'Refresh did not restore settings panel');
      sessionStorage.removeItem(session);
      window.expertInstallQA = {stage:'passed'};
      return;
    }
    const first = memoryKey;
    // Clear results from an earlier probe on the same loopback fixture.
    for (const id of (await api('memory/experts')).installed) await api('memory/experts/'+id,'DELETE');
    await ExpertSettings.refresh();
    window.fetch = (url, options) => url === '/api/memory/experts'
      ? Promise.resolve(Response.json({catalog:[], installed:[]})) : original(url,options);
    panel();
    await wait(() => $('expert-catalog').textContent.includes('暂无可安装角色'), 'Missing empty-catalog feedback');
    window.fetch = (url, options) => url === '/api/memory/experts'
      ? Promise.resolve(Response.json({error:{code:'NOT_FOUND',message:'记忆接口不存在'}},{status:404})) : original(url,options);
    await ExpertSettings.refresh();
    await wait(() => $('expert-settings-retry').textContent === '刷新页面', 'Missing reload action for an outdated server');
    assert($('expert-settings-status').textContent.includes('重启控制台'), 'Missing restart guidance');
    checks.push('outdated-console-restart-guidance');
    window.fetch = (url, options) => url === '/api/memory/experts'
      ? Promise.resolve(Response.json({error:{message:'合成目录读取失败'}},{status:503})) : original(url,options);
    await ExpertSettings.refresh();
    await wait(() => !$('expert-settings-retry').hidden && $('expert-settings-retry').textContent === '重新读取','Missing load retry');
    window.fetch=original;
    $('expert-settings-retry').focus();
    $('expert-settings-retry').click();
    await wait(() => card('earnings') && $('expert-settings-retry').hidden,'Directory did not recover');
    const details = card('earnings').querySelector('details');
    details.querySelector('summary').click();
    const earningsVersion = (await api('memory/experts')).catalog.find(expert => expert.id === 'earnings')?.version;
    assert(earningsVersion && details.open && details.innerText.includes(`v${earningsVersion}`) &&
      ['需要的输入', '可选资料', '示例', '应收及合同资产'].every(label => details.innerText.includes(label)),
      'The earnings card did not show its updated method, version and example');
    const expanded = card('earnings').getBoundingClientRect();
    const neighbor = card('valuation').getBoundingClientRect();
    if (Math.abs(expanded.top - neighbor.top) < 2) {
      assert(neighbor.height < expanded.height, 'Expanded details stretched neighboring cards');
    }
    details.querySelector('summary').click();
    let writes=0;
    window.fetch=(url,options)=>{
      if(url==='/api/memory/experts/earnings' && options.method==='PUT') {
        writes++;
        return Promise.resolve(Response.json({error:{message:'合成安装失败'}},{status:503}));
      }
      return original(url,options);
    };
    action('earnings').click();action('earnings').click();
    await wait(()=>action('earnings').textContent==='重试安装','Failed install did not offer retry');
    assert(writes===1,'Repeated click sent a second installation');
    window.fetch=original;
    action('earnings').click();action('valuation').click();
    await wait(()=>action('earnings').textContent==='卸载'&&action('valuation').textContent==='卸载','Installation was not reflected');
    checks.push('list-error-retry-install-error-retry-and-repeat');
    const model = await api('models','POST',{name:'安装验收 Mock',provider:'mock'});
    const settings = await api('settings');
    await api('settings','PUT',{...settings,default_model_id:model.id});
    await refresh();
    goOrdinary();
    await Workbench.newAnalysis();
    $('composer-expert').click();
    assert(rows().map(row=>row.firstChild.textContent).join('|')==='通用分析|财报与盈利质量专家|估值专家','Wrong installed choices');
    rows().find(row=>row.firstChild.textContent==='财报与盈利质量专家').click();
    assert(selected()==='财报与盈利质量专家','Expert selection failed');
    $('load-mock').click();
    $('conversation-message').value='核对经营现金流。';
    $('conversation-message').dispatchEvent(new Event('input',{bubbles:true}));
    $('analysis-send').click();
    await wait(()=>Workbench.result()?.status.state==='completed','Installed expert could not run');
    const task=Workbench.result();
    panel(); await wait(()=>action('earnings')?.textContent==='卸载','Settings reopen failed');
    action('earnings').click();
    await wait(()=>action('earnings')?.textContent==='安装','Uninstall did not finish');
    goOrdinary();
    assert(selected().includes('专家不可用'),'Stale draft silently changed to general');
    $('composer-expert').click();
    assert(rows().length===2,'Removed expert remains available');
    rows()[0].click();
    assert(selected()==='通用分析','General choice did not restore');
    DesktopRecords.useRange('standard');
    DesktopRecords.openDetail(task);
    await wait(()=>$('record-detail').checkVisibility()&&$('record-detail').textContent.includes(`财报与盈利质量专家 · v${earningsVersion}`),
      'Old history lost its expert after uninstall');
    checks.push('selection-and-uninstalled-draft-feedback');
    const second=await api('memory/access','POST',{});
    await useMemoryKey(second.key);
    goOrdinary();await wait(()=>!$('task-form').inert && !$('composer-expert').hidden,'Second identity did not reach ordinary mode');
    $('composer-expert').click();
    assert(rows().length===1 && selected()==='通用分析','Another identity inherited installations');
    await useMemoryKey(first);
    panel();
    await wait(()=>action('earnings')?.textContent==='安装'&&action('valuation')?.textContent==='卸载','Original installations did not restore');
    action('earnings').click();
    await wait(()=>action('earnings')?.textContent==='卸载','Final installation failed');
    checks.push('identity-isolation');

    const search = $('expert-search');
    const find = query => {search.value=query;search.dispatchEvent(new Event('input',{bubbles:true}));};
    find('因子挖掘 分层回测');
    assert(card('factor-research') && $('expert-catalog').children.length === 1,'Alias and tag search did not narrow results');
    $('expert-category-filter').querySelector('[data-category="股票与市场"]').click();
    assert($('expert-catalog').textContent.includes('没有匹配的专家'),'Category and search did not compose');
    $('expert-category-filter').querySelector('[data-category="投研与交易项目"]').click();
    find('');
    for (const id of ['research-notes','due-diligence']) {
      assert(card(id).querySelector('.expert-tags') && card(id).textContent.includes('工具前提'),'Card details are incomplete');
      action(id).click();
      await wait(()=>action(id)?.textContent==='卸载','New expert installation did not finish');
    }
    $('expert-install-filter').children[1].click();
    assert($('expert-catalog').children.length===2,'Installed filter did not respect selected category');
    goOrdinary(); await Workbench.newAnalysis();
    $('composer-expert').click();
    rows().find(row=>row.firstChild.textContent==='企业尽职调查专家').click();
    assert(selected()==='企业尽职调查专家','New expert was not selected');
    $('composer-expert').click();
    assert(rows().filter(row=>row.getAttribute('aria-current')==='true').length===1,'Selection is not exclusive');
    rows().find(row=>row.firstChild.textContent==='投研底稿助手').click();
    assert(selected()==='投研底稿助手','Second new expert was not immediately available');
    panel();
    checks.push('directory-filters-new-experts-and-single-selection');
    sessionStorage.setItem(session,'yes');
    window.expertInstallQA={stage:'reload',checks};
  })().catch(error=>{window.expertInstallQA={stage:'failed',checks,error:error.stack};})
    .finally(()=>{window.fetch=original;});
})();
