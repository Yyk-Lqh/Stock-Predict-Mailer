window.MagicCalendarDates = (() => {
  const effects = {
    snow: { label: '雪花', icon: '❄', color: '#34c759' },
    fireworks: { label: '烟花', icon: '🎆', color: '#bf5af2' },
    confetti: { label: '彩纸', icon: '🎊', color: '#d4a017' },
    hearts: { label: '爱心', icon: '♥', color: '#ff2d55' },
    bats: { label: '蝙蝠', icon: '🦇', color: '#ff7a1a' },
    lights: { label: '灯火', icon: '🪔', color: '#f5a623' },
    colours: { label: '彩粉', icon: '🎨', color: '#ff2d95' },
    petals: { label: '花瓣', icon: '✿', color: '#ff6b9a' },
    balloons: { label: '气球', icon: '🎈', color: '#0a84ff' },
    prank: { label: '俏皮笑脸', icon: '😉', color: '#ff9f0a' },
    lanterns: { label: '灯笼', icon: '🏮', color: '#e8352b' },
    crescent: { label: '新月', icon: '☾', color: '#1fa38a' },
    candles: { label: '烛光', icon: '🕯', color: '#3478f6' },
    kites: { label: '风筝', icon: '🪁', color: '#ff9500' },
    eggs: { label: '彩蛋', icon: '🥚', color: '#ffb340' },
    bonfire: { label: '篝火', icon: '🔥', color: '#ff6a00' },
    splash: { label: '水花', icon: '💧', color: '#0a84ff' },
    glitter: { label: '星光', icon: '✦', color: '#d4a017' },
  };

  const fixed = [
    [1, 1, '元旦', 'confetti'],
    [1, 26, '印度共和国日', 'confetti', '#ff9933'],
    [2, 14, '情人节', 'hearts'],
    [3, 8, '国际妇女节', 'petals', '#af52de'],
    [3, 17, '圣帕特里克节', 'petals', '#30a14e', '☘'],
    [3, 20, '诺鲁孜节', 'petals', '#34c759'],
    [3, 20, '北半球春季开始（参考日）', 'petals'],
    [4, 1, '愚人节', 'prank'],
    [4, 13, '宋干节', 'splash'],
    [4, 22, '世界地球日', 'petals', '#34c759', '🌍'],
    [5, 1, '劳动节', 'confetti'],
    [7, 1, '加拿大日', 'fireworks', '#ff3b30'],
    [7, 4, '美国独立日', 'fireworks', '#0a84ff'],
    [7, 14, '法国国庆日', 'fireworks', '#2156ff'],
    [8, 15, '印度独立日', 'kites', '#ff9933'],
    [10, 1, '中国国庆节', 'fireworks', '#ff3b30'],
    [10, 31, '万圣夜', 'bats'],
    [11, 2, '墨西哥亡灵节', 'petals', '#ff8a00'],
    [11, 5, '英国篝火之夜', 'fireworks', '#ff9f0a'],
    [12, 25, '圣诞节', 'snow', '#34c759', '🎄'],
    [12, 26, '宽扎节开始', 'candles', '#34a853'],
    [12, 31, '跨年夜', 'fireworks'],
  ];

  // Gregorian dates given in the component reference for 2025 through 2028.
  // Regional observances and dates based on sighting the moon may differ.
  const dated = [
    ['洛里节', 'bonfire', [[1, 13], [1, 13], [1, 14], [1, 14]]],
    ['摩羯节与丰收节', 'kites', [[1, 14], [1, 14], [1, 15], [1, 15]]],
    ['斋月开始', 'crescent', [[3, 1], [2, 18], [2, 8], [1, 28]]],
    ['洒红节', 'colours', [[3, 14], [3, 4], [3, 23], [3, 11]]],
    ['开斋节', 'crescent', [[3, 30], [3, 20], [3, 10], [2, 27]]],
    ['维萨基节', 'petals', [[4, 13], [4, 14], [4, 14], [4, 13]], '#f5a623'],
    ['逾越节', 'glitter', [[4, 13], [4, 2], [4, 22], [4, 11]], '#3478f6'],
    ['卫塞节', 'lanterns', [[5, 12], [5, 1], [5, 20], [5, 8]], '#f5b942'],
    ['古尔邦节', 'crescent', [[6, 6], [5, 27], [5, 17], [5, 5]]],
    ['兄妹节', 'hearts', [[8, 9], [8, 28], [8, 17], [8, 5]], '#ff7a1a'],
    ['克里希纳诞辰', 'glitter', [[8, 16], [9, 4], [8, 25], [8, 13]], '#2f6bff'],
    ['欧南节', 'petals', [[9, 5], [8, 27], [9, 12]], '#ffb000'],
    ['象神节', 'petals', [[8, 27], [9, 14], [9, 4], [8, 23]], '#ff7a00'],
    ['犹太新年', 'glitter', [[9, 23], [9, 12], [10, 2], [9, 21]]],
    ['九夜节开始', 'lights', [[9, 22], [10, 11], [9, 30], [9, 19]], '#e5398f'],
    ['十胜节', 'bonfire', [[10, 2], [10, 20], [10, 9], [9, 27]]],
    ['排灯节', 'lights', [[10, 20], [11, 8], [10, 29], [11, 17]]],
    ['那纳克诞辰', 'lights', [[11, 5], [11, 24], [11, 14], [11, 2]], '#ffb000'],
    ['光明节开始', 'candles', [[12, 14], [12, 4], [12, 24], [12, 12]]],
  ];

  const lunar = {
    '1-1': ['春节', 'lanterns', '#e8352b', '🧧'],
    '1-15': ['元宵节', 'lanterns', '#ff9f0a'],
    '5-5': ['端午节', 'splash', '#1fa38a', '🐉'],
    '7-7': ['七夕节', 'hearts'],
    '8-15': ['中秋节', 'lanterns', '#ff9f0a', '🌕'],
    '9-9': ['重阳节', 'petals', '#ff9f0a'],
  };

  function lunarFormatter() {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        calendar: 'chinese', numberingSystem: 'latn', month: 'numeric', day: 'numeric', timeZone: 'UTC',
      });
      if (formatter.resolvedOptions().calendar === 'chinese' && formatter.formatToParts) return formatter;
    } catch {
      // Fixed festivals and the Chinese dates supplied in the reference are still available.
    }
    return null;
  }

  const formatter = lunarFormatter();
  const cache = new Map();

  function addLunar(year, add) {
    // Prefer the supplied dates in their covered years, since ICU approximations can differ by one day.
    const rules = { ...lunar };
    const spring = [[1, 29], [2, 17], [2, 6], [1, 26]][year - 2025];
    const midAutumn = [[10, 6], [9, 25], [9, 15], [10, 3]][year - 2025];
    if (spring) {
      const lanternFestival = new Date(Date.UTC(year, spring[0] - 1, spring[1] + 14));
      add(...spring, ...rules['1-1']);
      add(lanternFestival.getUTCMonth() + 1, lanternFestival.getUTCDate(), ...rules['1-15']);
      delete rules['1-1'];
      delete rules['1-15'];
    }
    if (midAutumn) {
      add(...midAutumn, ...rules['8-15']);
      delete rules['8-15'];
    }
    if (!formatter) return;

    const date = new Date(Date.UTC(year, 0, 1, 12));
    while (date.getUTCFullYear() === year) {
      const parts = formatter.formatToParts(date);
      const month = parts.find(part => part.type === 'month')?.value;
      const day = parts.find(part => part.type === 'day')?.value;
      // Leap months carry a suffix such as "6bis" and must not duplicate observances.
      const festival = rules[`${month}-${day}`];
      if (festival) add(date.getUTCMonth() + 1, date.getUTCDate(), ...festival);
      date.setUTCDate(date.getUTCDate() + 1);
    }
  }

  function nthWeekday(year, month, weekday, occurrence) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return 1 + (weekday - first + 7) % 7 + (occurrence - 1) * 7;
  }

  // Gregorian computus (Meeus/Jones/Butcher) from the supplied calendar.
  function easter(year) {
    const goldenNumber = year % 19;
    const century = Math.floor(year / 100);
    const yearOfCentury = year % 100;
    const solarCorrection = Math.floor(century / 4);
    const lunarCorrection = Math.floor((century - Math.floor((century + 8) / 25) + 1) / 3);
    const epact = (19 * goldenNumber + century - solarCorrection - lunarCorrection + 15) % 30;
    const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(yearOfCentury / 4) - epact - yearOfCentury % 4) % 7;
    const correction = Math.floor((goldenNumber + 11 * epact + 22 * weekday) / 451);
    const date = epact + weekday - 7 * correction + 114;
    return new Date(Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1, 12));
  }

  function moments(year) {
    if (!Number.isInteger(year) || year < 1583 || year > 9999) return [];
    if (!cache.has(year)) {
      const festivals = [];
      const add = (month, day, title, effect, color = effects[effect].color, icon = effects[effect].icon) => {
        festivals.push({ month, day, title, effect, color, icon });
      };
      fixed.forEach(festival => add(...festival));
      for (const [title, effect, dates, color] of dated) {
        const date = dates[year - 2025];
        if (date) add(...date, title, effect, color);
      }
      const date = easter(year);
      add(date.getUTCMonth() + 1, date.getUTCDate(), '复活节', 'eggs');
      date.setUTCDate(date.getUTCDate() - 47);
      add(date.getUTCMonth() + 1, date.getUTCDate(), '狂欢节', 'confetti', '#a855f7');
      add(5, nthWeekday(year, 5, 0, 2), '母亲节', 'hearts');
      add(6, nthWeekday(year, 6, 0, 3), '父亲节', 'balloons');
      add(11, nthWeekday(year, 11, 4, 4), '美国感恩节', 'petals', '#d2691e');
      addLunar(year, add);
      festivals.sort((a, b) => a.month - b.month || a.day - b.day);
      cache.set(year, festivals);
    }
    return cache.get(year).map(festival => ({ ...festival }));
  }

  return { effects, moments };
})();
