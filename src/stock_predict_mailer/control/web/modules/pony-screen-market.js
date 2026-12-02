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

  function movers({snapshot, palette, rect, text}) {
    const sorted = snapshot.quotes.slice().sort((a, b) => b.change_pct - a.change_pct);
    const rising = sorted.filter(quote => quote.change_pct > 0).slice(0, 2);
    const falling = sorted.filter(quote => quote.change_pct < 0).slice(-2).reverse();
    let markup = rect(47.5, 13, 1, 34, '#36536a');
    for (const [label, direction, quotes, x] of [['上涨', 1, rising, 4], ['下跌', -1, falling, 52]]) {
      const color = movement(direction, palette);
      markup += text(x, 17, label, color, 5.6);
      if (!quotes.length) markup += text(x, 31, `暂无${label}`, hint, 5.6);
      quotes.forEach((quote, index) => {
        const y = 26 + index * 13;
        markup += text(x, y, (quote.name || quote.symbol).slice(0, 6), ink, 6);
        markup += right(text(x + 40, y + 6, percentage(quote.change_pct), color, 5.6));
      });
    }
    return `<g class="office-market-movers">${markup}</g>`;
  }

  function breadth({snapshot, palette, rect, text}) {
    const quotes = snapshot.quotes;
    const rising = quotes.filter(quote => quote.change_pct > 0).length;
    const falling = quotes.filter(quote => quote.change_pct < 0).length;
    const groups = [
      {label:'上涨', count:rising, color:movement(1, palette)},
      {label:'持平', count:quotes.length - rising - falling, color:hint},
      {label:'下跌', count:falling, color:movement(-1, palette)},
    ];
    let markup = text(4, 19, `已报价 ${quotes.length} 项`, hint, 5.6);
    let x = 4;
    groups.forEach(({label, count, color}, index) => {
      const width = 88 * count / quotes.length;
      if (count) markup += rect(x, 24, width, 7, color);
      markup += text(4 + index * 30, 43, `${label} ${count}`, color, 5.6);
      x += width;
    });
    return `<g class="office-market-breadth">${markup}</g>`;
  }

  function volume({snapshot, palette, rect, text}) {
    const candles = snapshot.candles.slice(-14);
    const measured = candles.filter(row => Number.isFinite(row.volume));
    if (!measured.length) return text(5, 30, '暂无成交量数据', hint, 7);

    const max = Math.max(...measured.map(row => row.volume));
    const step = 84 / candles.length;
    const width = Math.min(step - 2, 8);
    let markup = rect(5, 45, 86, 0.8, '#577083');
    candles.forEach((row, index) => {
      if (!Number.isFinite(row.volume)) return;
      const height = row.volume === 0 ? 0.8 : Math.max(1, 29 * row.volume / max);
      const color = row.volume === 0 ? hint : movement(row.close - row.open, palette);
      const x = 6 + index * step + (step - width) / 2;
      markup += rect(x, 45 - height, width, height, color)
        .replace('<rect ', '<rect class="office-market-volume-bar" ');
    });
    markup += right(text(92, 8, `覆盖 ${measured.length}/${candles.length}`, hint, 5));
    return `<g class="office-market-volume">${markup}</g>`;
  }

  function seriesCaption(snapshot, text) {
    const quote = snapshot.quotes[0];
    return right(text(92, 8, (quote.name || quote.symbol).slice(0, 6), hint, 5));
  }

  function recentCloses(snapshot, limit) {
    return snapshot.history.length
      ? snapshot.history.slice(-limit).map(row => row.value)
      : snapshot.candles.slice(-limit).map(row => row.close);
  }

  function priceRange({snapshot, rect, text}) {
    const candles = snapshot.candles.slice(-20);
    if (!candles.length) return text(5, 30, '暂无日线区间', hint, 7);
    const low = Math.min(...candles.map(row => row.low));
    const high = Math.max(...candles.map(row => row.high));
    const close = candles.at(-1).close;
    const marker = high === low ? 48 : 6 + 84 * (close - low) / (high - low);
    const mark = rect(marker - 1, 24, 2, 11, '#f9d28b')
      .replace('<rect ', '<rect class="office-market-range-marker" ');
    return `<g class="office-market-range">` +
      seriesCaption(snapshot, text) +
      text(5, 20, `收 ${price(close)}`, '#f9d28b', 6) +
      right(text(92, 20, `近${candles.length}日`, hint, 5.6)) +
      rect(5, 27, 86, 5, '#5d829a') + mark +
      text(5, 44, `低 ${price(low)}`, ink, 5.6) +
      right(text(92, 44, `高 ${price(high)}`, ink, 5.6)) + '</g>';
  }

  function periodReturns({snapshot, palette, text}) {
    const closes = recentCloses(snapshot, 21);
    if (!closes.length) return text(5, 30, '暂无收盘数据', hint, 7);
    const rows = [5, 10, 20].map((period, index) => {
      const reference = closes.at(-period - 1);
      const change = reference > 0 ? (closes.at(-1) / reference - 1) * 100 : null;
      const available = Number.isFinite(change);
      const y = 20 + index * 11;
      return text(5, y, `${period}日`, ink, 6) +
        right(text(91, y, available ? percentage(change) : '—', available ? movement(change, palette) : hint, 6));
    });
    return `<g class="office-market-returns">${seriesCaption(snapshot, text)}${rows.join('')}</g>`;
  }

  function movingAverages({snapshot, rect, text}) {
    // Include up to nine earlier closes so averages can start at the first plotted day.
    const closes = recentCloses(snapshot, 29);
    if (closes.length < 5) return text(5, 30, '收盘样本不足5日', hint, 7);
    const start = Math.max(0, closes.length - 20);
    const close = closes.slice(start);
    const average = period => close.map((_, index) => {
      const end = start + index + 1;
      if (end < period) return null;
      return closes.slice(end - period, end).reduce((sum, value) => sum + value, 0) / period;
    });
    const series = [
      {id:'close', label:'收盘', values:close, color:'#9ec7e1'},
      {id:'ma5', label:'5日', values:average(5), color:'#ffc780'},
      {id:'ma10', label:'10日', values:average(10), color:'#d3b4f1'},
    ];
    const values = series.flatMap(line => line.values).filter(Number.isFinite);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const x = index => +(6 + 84 * index / (close.length - 1)).toFixed(1);
    const y = value => +(high === low ? 27 : 40 - 26 * (value - low) / (high - low)).toFixed(1);
    let markup = seriesCaption(snapshot, text) + rect(5, 41, 86, 0.7, '#577083');
    series.forEach(({id, label, values:points, color}, index) => {
      const coordinates = points.flatMap((value, i) => Number.isFinite(value) ? [[x(i), y(value)]] : []);
      if (coordinates.length) {
        const [firstX, firstY] = coordinates[0];
        const line = coordinates.length === 1 ? rect(firstX - 0.8, firstY - 0.8, 1.6, 1.6, color) :
          `<polyline points="${coordinates.join(' ')}" fill="none" stroke="${color}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>`;
        markup += `<g data-series="${id}">${line}</g>`;
      }
      markup += text(5 + 29 * index, 49, coordinates.length ? label : `${label} —`, coordinates.length ? color : hint, 5.3);
    });
    return `<g class="office-market-averages">${markup}</g>`;
  }

  const views = new Map([
    ['行情速览', watchlist],
    ['历史走势', chart],
    ['涨跌排行', movers],
    ['价格区间', priceRange],
    ['涨跌分布', breadth],
    ['区间表现', periodReturns],
    ['成交量走势', volume],
    ['收盘均线', movingAverages],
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
