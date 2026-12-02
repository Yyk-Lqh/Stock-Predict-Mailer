/* Read-only views of the hall's existing market snapshot. */
globalThis.PonyScreenMarket = (() => {
  const times = new WeakMap();
  const hint = '#aac0d0';
  const ink = '#e1edf5';
  const right = markup => markup.replace('<text ', '<text text-anchor="end" ');

  function timestamp(snapshot) {
    if (!times.has(snapshot)) {
      const date = new Date(snapshot.as_of);
      const zone = {timeZone:snapshot.timezone, hourCycle:'h23'};
      const short = new Intl.DateTimeFormat('zh-CN', {...zone, hour:'2-digit', minute:'2-digit'}).format(date);
      const full = new Intl.DateTimeFormat('zh-CN', {...zone, year:'numeric', month:'2-digit', day:'2-digit',
        hour:'2-digit', minute:'2-digit'}).format(date);
      times.set(snapshot, {short, full});
    }
    return times.get(snapshot);
  }

  function statusLabel(status, session) {
    if (status === 'stale') return '过期';
    if (!['connected', 'live', 'delayed'].includes(status)) return '离线';
    return session === 'live' || status === 'live' ? '实时' : session === 'delayed' || status === 'delayed' ? '延迟' : '快照';
  }

  function movement(value, palette) {
    if (value === 0) return ink;
    return (value > 0) === (palette !== 'international') ? '#ffc0ad' : '#a6e3be';
  }

  function percentage(value) {
    const change = Math.abs(value) < 1000 ? value.toFixed(2) : value.toExponential(1);
    return `${value > 0 ? '+' : ''}${change}%`;
  }

  const price = value => Math.abs(value) < 1e6 ? value.toFixed(2) : value.toExponential(1);

  function watchlist({snapshot, time, seed, palette, text}) {
    const quotes = snapshot.quotes || [];
    if (!quotes.length) return text(5, 30, '暂无标的报价', hint, 7);
    const first = (seed + Math.floor(time / 7) * 3) % quotes.length;
    return Array.from({length:Math.min(3, quotes.length)}, (_, index) => {
      const quote = quotes[(first + index) % quotes.length];
      const y = 20 + index * 11;
      const name = (quote.name || quote.symbol).slice(0, 5);
      return text(4, y, name, ink, 5.6) + right(text(57, y, price(quote.last), ink, 5.6)) +
        right(text(92, y, percentage(quote.change_pct), movement(quote.change_pct, palette), 5.6));
    }).join('');
  }

  function chart({snapshot, palette, rect, text}) {
    const candles = (snapshot.candles || []).slice(-14);
    const history = (snapshot.history || []).slice(-24);
    const bars = candles.length >= 2;
    const rows = bars ? candles : history;
    if (rows.length < 2) return text(5, 30, '暂无历史数据', hint, 7);
    const low = Math.min(...rows.map(row => bars ? row.low : row.value));
    const high = Math.max(...rows.map(row => bars ? row.high : row.value));
    const x = index => +(7 + 82 * index / (rows.length - 1)).toFixed(1);
    const y = value => +(high === low ? 30 : 44 - (value - low) / (high - low) * 29).toFixed(1);
    let markup = rect(5, 46, 86, 0.7, '#577083');
    if (bars) {
      markup += rows.map((row, index) => {
        const color = movement(row.close - row.open, palette);
        const bodyY = Math.min(y(row.open), y(row.close));
        return rect(x(index) - 0.4, y(row.high), 0.8, Math.max(0.8, y(row.low) - y(row.high)), color) +
          rect(x(index) - 1.8, bodyY, 3.6, Math.max(1, Math.abs(y(row.open) - y(row.close))), color);
      }).join('');
    } else {
      const points = rows.map((row, index) => `${x(index)},${y(row.value)}`).join(' ');
      markup += `<polyline points="${points}" fill="none" stroke="#a7d8f3" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    return markup + right(text(92, 8, bars ? 'K 线' : '历史序列', hint, 5));
  }

  const views = new Map([
    ['行情速览', watchlist],
    ['历史走势', chart],
  ]);

  function render(mode, time, seed, market, helpers) {
    const {snapshot, status, palette} = market || {};
    const {text} = helpers;
    if (!snapshot?.as_of || snapshot.demo) {
      return {markup:text(5, 29, '暂无行情快照', ink, 7) + text(5, 42, '等待行情更新', hint, 5.6), title:mode + ' · 暂无行情快照'};
    }
    const label = statusLabel(status, snapshot.session);
    const timeLabel = timestamp(snapshot);
    const markup = views.get(mode)({snapshot, time, seed, palette, ...helpers});
    return {
      markup:markup + text(4, 55, label, ['过期','离线'].includes(label) ? '#ffd397' : hint, 5.4) +
        right(text(92, 55, timeLabel.short, hint, 5.4)),
      title:`${mode} · ${label} · ${snapshot.source} · ${timeLabel.full} ${snapshot.timezone || ''}`.trim(),
    };
  }

  return {names:[...views.keys()], render};
})();
