/* One projected calendar for both the heat map and the task skyline. */
window.RecordsActivity = (() => {
  const dayMs = 86400000;
  const dateKey = time => new Date(time).toISOString().slice(0, 10);
  const formatCount = new Intl.NumberFormat('zh-CN');
  const elapsed = (timestamp, start) => Math.max(0, timestamp - start);

  function makeDays(activity) {
    const start = Date.parse(activity.start), end = Date.parse(activity.end);
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    const counts = new Map(activity.days.map(day => [day.date, day.count]));
    return Array.from({length: (end - start) / dayMs + 1}, (_, index) => {
      const date = dateKey(start + index * dayMs), slot = offset + index;
      return {date, count: counts.get(date) ?? 0, x: Math.floor(slot / 7), y: slot % 7, index};
    });
  }

  function polygonContains(points, x, y) {
    let sign = 0;
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
      const side = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
      if (!side) continue;
      if (sign && sign !== side) return false;
      sign = side;
    }
    return true;
  }

  function mount(onSelect) {
    const root = $('record-activity'), scroller = $('record-activity-scroll'), canvas = $('record-activity-canvas');
    const picker = $('record-day'), clear = $('record-day-clear'), caption = $('record-activity-cursor');
    const ctx = canvas.getContext('2d'), reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const buttons = [...root.querySelectorAll('[data-activity-view]')];
    const swatches = [...root.querySelectorAll('.record-activity-legend i')];
    const monthFormat = new Intl.DateTimeFormat('zh-CN', {month: 'short', timeZone: 'UTC'});
    let days = [], cells = [], drawn = [], peak = 1, scaleCount = 1, selected = '', cursor = -1, hovered = -1;
    let view = 'flat', value = 0, transition = null, frame = 0, drag = null;
    let yawOffset = 0, pitchOffset = 0, colors = [], labelColor, markColor;

    const focused = () => document.activeElement === canvas;
    const shownDay = () => days[hovered] || (focused() && days[cursor]) || days.find(day => day.date === selected);

    function updateCaption() {
      const day = shownDay();
      const next = day ? `${day.date} · ${formatCount.format(day.count)} 次任务` :
        '点选日期查看下方任务；立体视图可拖动。';
      if (caption.textContent !== next) caption.textContent = next;
    }

    function palette() {
      colors = swatches.map(node => getComputedStyle(node).backgroundColor);
      labelColor = getComputedStyle(caption).color;
      markColor = getComputedStyle(root).getPropertyValue('--accent-on').trim();
      schedule();
    }

    function schedule() {
      if (ctx && days.length && !frame) frame = requestAnimationFrame(draw);
    }

    function shape(points, color, shade = 0) {
      ctx.beginPath();
      for (const [x, y] of points) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      if (shade) {
        ctx.fillStyle = `rgba(0, 0, 0, ${shade})`;
        ctx.fill();
      }
    }

    function draw(now) {
      frame = 0;
      const width = canvas.clientWidth;
      if (width < 48 || !days.length) return;
      if (transition) {
        const t = Math.min(1, elapsed(now, transition.start) / 500);
        value = transition.from + (transition.to - transition.from) * (1 - (1 - t) ** 3);
        if (t === 1) transition = null;
      }
      const weeks = days.at(-1).x + 1, inset = 40;
      const bands = Math.ceil(weeks / Math.max(1, Math.floor((width - inset) / 10.5)));
      const columns = Math.ceil(weeks / bands);
      const flatUnit = Math.min(23, (width - inset) / columns);
      const flatHeight = Math.ceil(27 + 7 * flatUnit);
      const bandHeight = view === 'flat' ? flatHeight : Math.max(132, Math.round(flatHeight * (bands > 1 ? 1.45 : 1.6)));
      const height = bandHeight * bands, cssHeight = height + 'px';
      if (canvas.style.height !== cssHeight) canvas.style.height = cssHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
      if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const yaw = (.45 + yawOffset) * value, elev = Math.PI / 2 + (.63 + pitchOffset - Math.PI / 2) * value;
      const cs = Math.cos(yaw), sn = Math.sin(yaw), se = Math.sin(elev), ce = Math.cos(elev);
      const unitX = Math.min(23, (width - inset) / (columns * cs + 7 * sn));
      const unitY = Math.min(unitX, (bandHeight - 27) / ((columns * sn + 7 * cs) * se + 8 * ce));
      const keyboardDay = focused() && !drag ? cursor : -1;
      drawn = [];
      for (let start = 0; start < weeks; start += columns) {
        const span = Math.min(columns, weeks - start);
        const originX = (width - (span * cs + 7 * sn) * unitX) / 2 + 7 * sn * unitX;
        const originY = (start / columns) * bandHeight + 19 + 8 * ce * unitY;
        const project = (x, y, z = 0) => [originX + ((x - start) * cs - y * sn) * unitX,
          originY + (((x - start) * sn + y * cs) * se - z * ce) * unitY];
        const face = (x, y, z) => [project(x, y, z), project(x + .8, y, z), project(x + .8, y + .8, z), project(x, y + .8, z)];
        const strip = cells.slice(start * 7, (start + span) * 7);
        const order = [...strip].sort((a, b) => (a.x - b.x) * sn + (a.y - b.y) * cs);
        for (const day of order) {
          const delay = .28 * day.x / Math.max(1, weeks - 1);
          const rise = Math.max(0, Math.min(1, (value - delay) / (1 - delay)));
          const ratio = day.count / peak, z = day.count ? (.3 + 7.2 * ratio ** .83) * rise : 0;
          const level = day.count ? 1 + Math.min(3, Math.floor(day.count * 4 / scaleCount)) : 0;
          const top = face(day.x, day.y, z);
          const marked = day.date && (day.date === selected || day.index === keyboardDay);
          const fill = colors[marked ? 4 : day.index === hovered ? Math.max(2, level) : level];
          const faces = [];
          if (z > .02) {
            const base = face(day.x, day.y, 0);
            faces.push([top[1], top[2], base[2], base[1]], [top[2], top[3], base[3], base[2]]);
            shape(faces[0], fill, .24);
            shape(faces[1], fill, .12);
          }
          shape(top, fill);
          if (day.date) {
            const centerY = (top[0][1] + top[2][1]) / 2;
            if (marked) {
              ctx.beginPath();
              ctx.arc((top[0][0] + top[2][0]) / 2, centerY, Math.min(2.5, unitY * .18), 0, 2 * Math.PI);
              ctx.fillStyle = markColor;
              ctx.fill();
            }
            faces.push(top);
            drawn.push({index: day.index, faces, centerY});
          }
        }
        ctx.fillStyle = labelColor;
        ctx.font = '11px sans-serif';
        let lastMonth = '', nextLabel = 0;
        for (const day of strip) {
          if (!day.date || day.date.slice(0, 7) === lastMonth) continue;
          lastMonth = day.date.slice(0, 7);
          const [x, y] = project(day.x, 0);
          if (x < nextLabel) continue;
          const label = monthFormat.format(Date.parse(day.date));
          ctx.fillText(label, x, y - 6);
          nextLabel = x + ctx.measureText(label).width + 6;
        }
        if (value < .1) {
          for (const [weekday, label] of [[0, '一'], [2, '三'], [4, '五'], [6, '日']]) {
            ctx.fillText(label, originX - 16, originY + (weekday + .7) * unitY);
          }
        }
      }
      if (transition) schedule();
    }

    function find(event) {
      const {left, top} = canvas.getBoundingClientRect();
      const x = event.clientX - left, y = event.clientY - top;
      return drawn.findLast(box => box.faces.some(points => polygonContains(points, x, y)))?.index ?? -1;
    }

    function useView(next) {
      if (view === next) return;
      view = next;
      root.classList.toggle('is-skyline', next === 'skyline');
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.activityView === view));
      const target = view === 'skyline' ? 1 : 0;
      if (reducedMotion.matches) { value = target; transition = null; }
      else transition = {start: performance.now(), from: value, to: target};
      schedule();
    }

    for (const button of buttons) button.onclick = () => useView(button.dataset.activityView);
    clear.onclick = () => { onSelect(''); picker.focus(); };
    picker.onchange = () => {
      if (picker.reportValidity()) onSelect(picker.value);
      else picker.value = selected;
    };
    canvas.onpointerdown = event => {
      if (event.button !== 0) return;
      drag = {id: event.pointerId, x: event.clientX, y: event.clientY, yaw: yawOffset, pitch: pitchOffset,
        orbit: view === 'skyline' && event.pointerType === 'mouse', moved: false};
      if (drag.orbit) canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointermove = event => {
      if (drag?.orbit && drag.id === event.pointerId) {
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (Math.hypot(dx, dy) > 5) drag.moved = true;
        if (drag.moved) {
          yawOffset = Math.max(-.3, Math.min(.35, drag.yaw + dx * .003));
          pitchOffset = Math.max(-.26, Math.min(.33, drag.pitch - dy * .004));
          hovered = -1;
          schedule();
          return;
        }
      }
      if (event.pointerType === 'touch') return;
      const index = find(event);
      if (hovered !== index) { hovered = index; updateCaption(); schedule(); }
    };
    canvas.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 5) {
        const index = find(event);
        if (index >= 0) { cursor = index; onSelect(days[index].date); }
      }
      drag = null;
    };
    canvas.onpointercancel = () => { drag = null; };
    canvas.onpointerleave = () => { hovered = -1; updateCaption(); schedule(); };
    canvas.ondblclick = () => { if (view === 'skyline') { yawOffset = pitchOffset = 0; schedule(); } };
    canvas.onfocus = () => { updateCaption(); schedule(); };
    canvas.onblur = () => { updateCaption(); schedule(); };
    canvas.onkeydown = event => {
      const key = event.key, shift = {ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1}[key];
      if (!days.length || shift === undefined && !['Home', 'End', 'Escape', 'Enter', ' '].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      hovered = -1;
      if (key === 'Escape') onSelect('');
      else if (key === 'Enter' || key === ' ') onSelect(days[cursor].date);
      else {
        cursor = key === 'Home' ? 0 : key === 'End' ? days.length - 1 : Math.max(0, Math.min(days.length - 1, cursor + shift));
        const cell = drawn.find(item => item.index === cursor);
        if (cell) {
          const y = canvas.getBoundingClientRect().top + cell.centerY;
          if (y < 54 || y > innerHeight - 14) window.scrollBy(0, y - innerHeight / 2);
        }
      }
      updateCaption();
      $('record-activity-key-status').textContent = caption.textContent;
      schedule();
    };
    new ResizeObserver(schedule).observe(canvas);
    new MutationObserver(palette).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-theme-mode']});
    palette();

    return {
      select(day) {
        selected = day;
        picker.value = day;
        clear.hidden = !day;
        $('record-day-status').textContent = day ? `下方显示 ${day}（UTC）的任务` : '';
        const index = days.findIndex(value => value.date === day);
        if (index >= 0) cursor = index;
        if (days.length) updateCaption();
        schedule();
      },
      load(activity) {
        const prior = days[cursor]?.date;
        days = makeDays(activity);
        cells = Array.from({length: (days.at(-1).x + 1) * 7}, (_, slot) =>
          days[slot - days[0].y] ?? {x: Math.floor(slot / 7), y: slot % 7, count: 0});
        const ranked = days.map(day => day.count).filter(Boolean).sort((a, b) => a - b);
        peak = ranked.at(-1) || 1;
        scaleCount = ranked[Math.floor(.95 * (ranked.length - 1))] || 1;
        cursor = days.findIndex(day => day.date === (selected || prior));
        if (cursor < 0) cursor = days.length - 1;
        hovered = -1;
        picker.min = activity.start;
        picker.max = activity.end;
        picker.disabled = false;
        $('record-activity-period').textContent = `近 365 天 · ${formatCount.format(ranked.reduce((total, count) => total + count, 0))} 次任务 · 按更新时间（UTC）`;
        scroller.hidden = !ctx;
        updateCaption();
        schedule();
      },
      reset(message = '正在读取任务数量…') {
        days = cells = drawn = [];
        cursor = hovered = -1;
        picker.disabled = true;
        scroller.hidden = true;
        $('record-activity-period').textContent = '最近 365 天 · 按任务更新时间（UTC）';
        caption.textContent = message;
      },
      redraw: schedule
    };
  }

  return {mount};
})();
