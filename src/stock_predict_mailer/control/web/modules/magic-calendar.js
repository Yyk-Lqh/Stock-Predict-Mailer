window.MagicCalendar = (() => {
  const root = $('magic-calendar');
  const days = $('magic-calendar-days'), month = $('magic-calendar-month');
  const first = $('magic-calendar-prev'), last = $('magic-calendar-next');
  const scene = $('magic-calendar-scene'), canvas = $('magic-calendar-effects');
  const dateLabel = $('magic-calendar-date'), numeral = $('magic-calendar-date-number');
  const title = $('magic-calendar-title'), hint = $('magic-calendar-hint'), symbol = $('magic-calendar-symbol');
  const replay = $('magic-calendar-replay'), upcoming = $('magic-calendar-upcoming');
  const sound = $('magic-calendar-sound'), birthday = $('magic-calendar-birthday');
  const dialog = $('magic-calendar-birthday-dialog'), form = $('magic-calendar-birthday-form');
  const birthMonth = $('magic-calendar-birth-month'), birthDay = $('magic-calendar-birth-day');
  const clear = $('magic-calendar-birth-clear');
  const manageMoments = $('magic-calendar-moments'), momentDialog = $('magic-calendar-moment-dialog');
  const momentForm = $('magic-calendar-moment-form'), savedMoments = $('magic-calendar-moment-saved');
  const momentTitle = $('magic-calendar-moment-title'), momentDate = $('magic-calendar-moment-date');
  const momentAnnual = $('magic-calendar-moment-annual'), momentEffect = $('magic-calendar-moment-effect');
  const momentDelete = $('magic-calendar-moment-delete'), removal = $('magic-calendar-moment-removal');
  const momentActions = $('magic-calendar-moment-actions'), momentStatus = $('magic-calendar-moment-status');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'});
  const {moments, effects} = window.MagicCalendarDates;
  const minYear = 1900, maxYear = 2100;
  const preferenceKey = 'magic-calendar', momentsKey = 'magic-calendar-moments';
  const durationOfMonth = (year, index) => new Date(year, index + 1, 0, 12).getDate();
  const stamp = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, i) => String(part).padStart(i ? 2 : 4, '0')).join('-');
  const civil = (year, index, day) => new Date(year, index, day, 12);
  const validYear = year => year >= minYear && year <= maxYear;
  function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split('-').map(Number);
    const date = civil(year, month - 1, day);
    return validYear(year) && stamp(date) === value ? date : null;
  }
  const withinMonth = (date, count) => {
    const next = civil(date.getFullYear(), date.getMonth() + count, 1);
    next.setDate(Math.min(date.getDate(), durationOfMonth(next.getFullYear(), next.getMonth())));
    return next;
  };
  const validBirthday = value => Number.isInteger(value?.month) && value.month >= 1 && value.month <= 12 &&
    Number.isInteger(value.day) && value.day >= 1 && value.day <= durationOfMonth(2000, value.month - 1);
  let selected, renderedMonth, monthMoments = new Map(), celebrationIndex = 0, nextDate;
  let scope, preferences = {}, customMoments = [], visible = false;

  function readMoments() {
    const saved = AnalysisMode.read(momentsKey, 'shared');
    if (!Array.isArray(saved)) return [];
    return saved.filter(item => item && typeof item.id === 'string' && item.id &&
      typeof item.title === 'string' && item.title.trim() && item.title.length <= momentTitle.maxLength &&
      typeof item.annual === 'boolean' && parseDate(item.date) && Object.hasOwn(effects, item.effect));
  }

  function annualMoments(year) {
    const birth = preferences.birthday;
    const entries = moments(year);
    if (birth && birth.day <= durationOfMonth(year, birth.month - 1)) entries.push({...birth, title: '我的生日', effect: 'balloons'});
    for (const item of customMoments) {
      const [originalYear, month, day] = item.date.split('-').map(Number);
      if ((item.annual || originalYear === year) && day <= durationOfMonth(year, month - 1)) entries.push({...item, month, day});
    }
    return entries;
  }

  function findNext() {
    const year = selected.getFullYear();
    for (const nextYear of [year, year + 1]) {
      if (!validYear(nextYear)) return null;
      const entries = annualMoments(nextYear).sort((a, b) => a.month - b.month || a.day - b.day);
      const entry = entries.find(item => civil(nextYear, item.month - 1, item.day) > selected);
      if (entry) return {entry, date: civil(nextYear, entry.month - 1, entry.day)};
    }
    return null;
  }

  function buildGrid() {
    const year = selected.getFullYear(), index = selected.getMonth();
    renderedMonth = stamp(selected).slice(0, 7);
    const length = durationOfMonth(year, index), offset = (civil(year, index, 1).getDay() + 6) % 7;
    const today = stamp(new Date());
    month.textContent = `${year} 年 ${index + 1} 月`;
    first.disabled = year === minYear && index === 0;
    last.disabled = year === maxYear && index === 11;
    monthMoments = new Map();
    for (const event of annualMoments(year)) {
      if (event.month !== index + 1) continue;
      const list = monthMoments.get(event.day) || [];
      list.push(event);
      monthMoments.set(event.day, list);
    }
    const rows = document.createDocumentFragment();
    for (let week = 0; week < 6; week++) {
      const row = document.createElement('tr');
      rows.append(row);
      for (let weekday = 0; weekday < 7; weekday++) {
        const day = week * 7 + weekday - offset + 1;
        const cell = document.createElement('td');
        row.append(cell);
        if (day < 1 || day > length) continue;
        const date = civil(year, index, day), isToday = stamp(date) === today;
        const events = monthMoments.get(day) || [];
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.day = day;
        button.tabIndex = -1;
        button.textContent = day;
        button.setAttribute('aria-label', [dateFormat.format(date), ...(isToday ? ['今天'] : []), ...events.map(event => event.title)].join('，'));
        if (isToday) button.setAttribute('aria-current', 'date');
        if (events.length) {
          const dots = document.createElement('span');
          dots.className = 'magic-calendar-dots';
          dots.setAttribute('aria-hidden', 'true');
          for (const event of events.slice(0, 3)) {
            const dot = document.createElement('span');
            dot.style.setProperty('--magic-dot', event.color || effects[event.effect].color);
            dots.append(dot);
          }
          button.append(dots);
        }
        cell.append(button);
      }
    }
    days.replaceChildren(rows);
  }

  function refreshDetails() {
    const events = monthMoments.get(selected.getDate()) || [];
    const event = events[celebrationIndex];
    const effect = event && effects[event.effect];
    scene.dataset.effect = event?.effect || '';
    if (effect) scene.style.setProperty('--magic-color', event.color || effect.color);
    else scene.style.removeProperty('--magic-color');
    dateLabel.dateTime = stamp(selected);
    dateLabel.textContent = dateFormat.format(selected);
    numeral.textContent = String(selected.getDate()).padStart(2, '0');
    title.textContent = event?.title || '';
    title.hidden = !event;
    hint.hidden = Boolean(event);
    symbol.textContent = event?.icon || effect?.icon || '';
    symbol.hidden = !effect;
    replay.hidden = !event;
    replay.textContent = events.length > 1 ? `下一个庆祝（${celebrationIndex + 1}/${events.length}）` : '重播庆祝';
    const next = findNext();
    nextDate = next?.date;
    upcoming.hidden = !next;
    if (next) {
      const remaining = Math.round((nextDate - selected) / 86_400_000);
      const label = next.entry.id ? '下个纪念日' : '下个节日';
      upcoming.textContent = `${label} · ${next.entry.title} · ${remaining === 1 ? '次日' : `${remaining} 天后`}`;
    }
  }

  function stop() { window.MagicCalendarEffects.stop(canvas); }

  function celebrate() {
    const event = monthMoments.get(selected.getDate())?.[celebrationIndex];
    if (event && !reduced.matches)
      window.MagicCalendarEffects.play(canvas, event.effect, {sound: Boolean(preferences.sound), volume: 0.65});
  }

  function select(date, {focus = false, play = false, rebuild = false, momentId = ''} = {}) {
    if (!validYear(date.getFullYear())) return;
    stop();
    selected = date;
    if (rebuild || renderedMonth !== stamp(date).slice(0, 7)) buildGrid();
    const index = momentId ? monthMoments.get(date.getDate())?.findIndex(item => item.id === momentId) : 0;
    celebrationIndex = Math.max(0, index ?? 0);
    for (const button of days.querySelectorAll('button')) {
      const active = Number(button.dataset.day) === date.getDate();
      button.tabIndex = active ? 0 : -1;
      button.parentElement.setAttribute('aria-selected', String(active));
      if (active && focus) button.focus({preventScroll: true});
    }
    refreshDetails();
    if (play) celebrate();
  }

  const save = () => AnalysisMode.write(preferenceKey, preferences, 'shared');
  const sameAccount = () => scope?.owner && AnalysisMode.sameOwner(scope);
  const today = () => {
    const now = new Date();
    return civil(now.getFullYear(), now.getMonth(), now.getDate());
  };
  function view(show) {
    if (!show) {
      if (visible) stop();
      if (dialog.open) dialog.close();
      if (momentDialog.open) momentDialog.close();
      visible = false;
      return;
    }
    const accountChanged = !AnalysisMode.sameOwner(scope);
    if (accountChanged && dialog.open) dialog.close();
    if (accountChanged && momentDialog.open) momentDialog.close();
    scope = AnalysisMode.capture();
    const stored = AnalysisMode.read(preferenceKey, 'shared');
    preferences = {sound: stored?.sound === true, birthday: validBirthday(stored?.birthday) ? stored.birthday : null};
    customMoments = readMoments();
    manageMoments.disabled = birthday.disabled = !scope.owner;
    birthday.textContent = preferences.birthday ? '编辑生日' : '设置生日';
    sound.setAttribute('aria-pressed', String(preferences.sound));
    visible = true;
    select(!selected || accountChanged ? today() : selected, {rebuild: true});
  }

  first.onclick = () => select(withinMonth(selected, -1));
  last.onclick = () => select(withinMonth(selected, 1));
  $('magic-calendar-today').onclick = () => select(today(), {rebuild: true});
  upcoming.onclick = () => { if (nextDate) select(nextDate); };
  replay.onclick = () => {
    const entries = monthMoments.get(selected.getDate());
    if (!entries?.length) return;
    celebrationIndex = (celebrationIndex + 1) % entries.length;
    refreshDetails();
    celebrate();
  };
  days.onclick = event => {
    const button = event.target.closest('button[data-day]');
    if (button) select(civil(selected.getFullYear(), selected.getMonth(), Number(button.dataset.day)), {play: true});
  };
  days.onkeydown = event => {
    if (!event.target.matches('button[data-day]') || event.altKey || event.ctrlKey || event.metaKey) return;
    const offset = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};
    if (Object.hasOwn(offset, event.key)) {
      event.preventDefault();
      select(civil(selected.getFullYear(), selected.getMonth(), selected.getDate() + offset[event.key]), {focus: true});
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      select(withinMonth(selected, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1)), {focus: true});
    }
  };
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || root.querySelector('dialog[open]')) return;
    stop();
    event.stopPropagation();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  reduced.addEventListener('change', () => { if (reduced.matches) stop(); });
  new IntersectionObserver(([entry]) => { if (!entry.isIntersecting && visible) stop(); }).observe(canvas);

  sound.onclick = () => {
    preferences.sound = !preferences.sound;
    sound.setAttribute('aria-pressed', String(preferences.sound));
    if (!preferences.sound) stop();
    if (sameAccount()) save();
  };
  const updateDayMax = () => {
    const value = birthMonth.valueAsNumber;
    birthDay.max = value >= 1 && value <= 12 ? durationOfMonth(2000, value - 1) : 31;
  };
  birthMonth.oninput = updateDayMax;
  birthday.onclick = () => {
    if (!sameAccount()) return;
    birthMonth.value = preferences.birthday?.month ?? '';
    birthDay.value = preferences.birthday?.day ?? '';
    updateDayMax();
    clear.hidden = !preferences.birthday;
    dialog.showModal();
  };
  function setBirthday(value) {
    if (!sameAccount()) return;
    preferences.birthday = value;
    save();
    const year = selected.getFullYear();
    const date = value && value.day <= durationOfMonth(year, value.month - 1) ? civil(year, value.month - 1, value.day) : selected;
    birthday.textContent = value ? '编辑生日' : '设置生日';
    dialog.close();
    select(date, {rebuild: true});
  }
  form.onsubmit = event => {
    event.preventDefault();
    const value = {month: birthMonth.valueAsNumber, day: birthDay.valueAsNumber};
    if (validBirthday(value)) setBirthday(value);
  };
  clear.onclick = () => setBirthday(null);
  $('magic-calendar-birth-close').onclick = () => dialog.close();

  for (const [effect, {label}] of Object.entries(effects)) momentEffect.add(new Option(label, effect));

  function showMomentStatus(message = '') {
    momentStatus.hidden = !message;
    momentStatus.textContent = message;
  }

  function editMoment() {
    const item = readMoments().find(entry => entry.id === savedMoments.value);
    momentTitle.value = item?.title || '';
    momentTitle.setCustomValidity('');
    momentDate.value = item?.date || stamp(selected);
    momentAnnual.checked = item?.annual ?? false;
    momentEffect.value = item?.effect || 'confetti';
    momentDelete.hidden = !item;
    removal.hidden = true;
    momentActions.hidden = false;
    showMomentStatus();
  }

  manageMoments.onclick = () => {
    if (!sameAccount()) return;
    stop();
    const ordered = readMoments().sort((a, b) => a.date.localeCompare(b.date));
    savedMoments.replaceChildren(new Option('新建纪念日', ''), ...ordered.map(item => {
      const label = item.annual ? `每年 ${item.date.slice(5)}` : item.date;
      return new Option(`${label} · ${item.title}`, item.id);
    }));
    editMoment();
    momentDialog.showModal();
  };
  savedMoments.onchange = editMoment;
  momentTitle.oninput = () => momentTitle.setCustomValidity('');

  function updateMoments(item) {
    if (!sameAccount()) return;
    const id = savedMoments.value;
    const updated = readMoments();
    const index = updated.findIndex(entry => entry.id === id);
    if (id && index < 0) {
      showMomentStatus('这条纪念日已删除，请关闭窗口后重新打开。');
      return;
    }
    const next = item && {...item, id: id || crypto.randomUUID()};
    if (index < 0) updated.push(next);
    else if (next) updated[index] = next;
    else updated.splice(index, 1);
    AnalysisMode.write(momentsKey, updated, 'shared');
    if (JSON.stringify(AnalysisMode.read(momentsKey, 'shared')) !== JSON.stringify(updated)) {
      showMomentStatus('浏览器未能保存纪念日。请检查浏览器存储后重试。');
      return;
    }
    customMoments = updated;
    momentDialog.close();
    select(next ? parseDate(next.date) : selected, {rebuild: true, momentId: next?.id});
  }

  momentForm.onsubmit = event => {
    event.preventDefault();
    if (!removal.hidden) return;
    const name = momentTitle.value.trim();
    if (!name) {
      momentTitle.setCustomValidity('请输入纪念日名称。');
      momentTitle.reportValidity();
      return;
    }
    if (!parseDate(momentDate.value) || !Object.hasOwn(effects, momentEffect.value)) return;
    updateMoments({title: name, date: momentDate.value, annual: momentAnnual.checked, effect: momentEffect.value});
  };
  momentDelete.onclick = () => {
    removal.hidden = false;
    momentActions.hidden = true;
    $('magic-calendar-moment-keep').focus();
  };
  $('magic-calendar-moment-keep').onclick = () => {
    removal.hidden = true;
    momentActions.hidden = false;
    momentDelete.focus();
  };
  $('magic-calendar-moment-confirm').onclick = () => { if (!removal.hidden && savedMoments.value) updateMoments(null); };
  $('magic-calendar-moment-close').onclick = () => momentDialog.close();
  return {view};
})();
