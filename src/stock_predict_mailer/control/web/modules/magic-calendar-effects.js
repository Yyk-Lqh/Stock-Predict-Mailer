/* The profile calendar paints short, decorative effects over its existing layout. */
window.MagicCalendarEffects = (() => {
  const playing = new WeakMap();
  const duration = 4.2;
  const circle = Math.PI * 2;
  const bright = ['#ffd073', '#ff779b', '#7edffb', '#9eeab7', '#b7a3ff'];
  const warm = ['#ffc35c', '#ff855e', '#ffe4ab'];
  const pink = ['#ff6d9d', '#ffa8c3', '#ffc7d6'];
  const cool = ['#8bdcff', '#b1f2ff', '#d8eeff'];
  const rand = (from, to) => from + Math.random() * (to - from);
  const pick = values => values[Math.floor(Math.random() * values.length)];

  function dot(g, x, y, r, color) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, circle);
    g.fill();
  }

  function gleam(g, size) {
    g.beginPath();
    g.moveTo(0, -size);
    g.quadraticCurveTo(size * 0.18, -size * 0.18, size, 0);
    g.quadraticCurveTo(size * 0.18, size * 0.18, 0, size);
    g.quadraticCurveTo(-size * 0.18, size * 0.18, -size, 0);
    g.quadraticCurveTo(-size * 0.18, -size * 0.18, 0, -size);
    g.fill();
  }

  const shapes = {
    snow(g, s, phase) {
      g.lineWidth = Math.max(0.7, s * 0.16);
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = phase + i * circle / 6;
        const x = Math.cos(a), y = Math.sin(a);
        g.moveTo(0, 0);
        g.lineTo(x * s, y * s);
        g.moveTo(x * s * 0.56, y * s * 0.56);
        g.lineTo((x * 0.82 - y * 0.23) * s, (y * 0.82 + x * 0.23) * s);
      }
      g.stroke();
    },
    paper(g, s, phase) {
      g.rotate(phase);
      const width = s * (0.28 + Math.abs(Math.sin(phase * 2)) * 0.72);
      g.fillRect(-width / 2, -s * 0.6, width, s * 1.2);
    },
    heart(g, s, phase) {
      g.rotate(Math.sin(phase) * 0.24);
      g.beginPath();
      g.moveTo(0, s * 0.78);
      g.bezierCurveTo(-s * 2.2, -s * 0.65, -s * 0.46, -s * 1.46, 0, -s * 0.55);
      g.bezierCurveTo(s * 0.46, -s * 1.46, s * 2.2, -s * 0.65, 0, s * 0.78);
      g.fill();
    },
    bat(g, s, phase) {
      g.scale(1, 0.54 + Math.abs(Math.sin(phase * 4)) * 0.63);
      g.beginPath();
      g.moveTo(-s * 1.5, -s * 0.68);
      g.quadraticCurveTo(-s * 0.92, -s * 0.4, -s * 0.32, -s * 0.17);
      g.lineTo(-s * 0.28, -s * 0.6);
      g.lineTo(0, -s * 0.36);
      g.lineTo(s * 0.28, -s * 0.6);
      g.lineTo(s * 0.32, -s * 0.17);
      g.quadraticCurveTo(s * 0.92, -s * 0.4, s * 1.5, -s * 0.68);
      g.quadraticCurveTo(s * 1.26, -s * 0.12, s * 1.15, s * 0.46);
      g.quadraticCurveTo(s * 0.48, s * 0.16, 0, s * 0.63);
      g.quadraticCurveTo(-s * 0.48, s * 0.16, -s * 1.15, s * 0.46);
      g.quadraticCurveTo(-s * 1.26, -s * 0.12, -s * 1.5, -s * 0.68);
      g.fill();
    },
    petal(g, s, phase) {
      g.rotate(phase * 0.8);
      g.beginPath();
      g.moveTo(0, -s);
      g.quadraticCurveTo(s * 1.16, s * 0.28, 0, s);
      g.quadraticCurveTo(-s, s * 0.7, 0, -s);
      g.fill();
    },
    balloon(g, s, phase) {
      g.rotate(Math.sin(phase) * 0.18);
      g.beginPath();
      g.moveTo(0, s * 1.18);
      g.quadraticCurveTo(-s * 0.7, s * 1.8, s * 0.1, s * 2.65);
      g.stroke();
      g.beginPath();
      g.ellipse(0, 0, s * 0.85, s * 1.15, 0, 0, circle);
      g.fill();
      dot(g, -s * 0.34, -s * 0.43, s * 0.17, '#fff7e6');
    },
    smile(g, s, phase) {
      g.rotate(Math.sin(phase * 3) * 0.38);
      g.beginPath();
      g.arc(0, 0, s, 0, circle);
      g.fill();
      g.strokeStyle = '#542d3e';
      g.lineWidth = s * 0.14;
      g.beginPath();
      g.moveTo(-s * 0.57, -s * 0.23);
      g.lineTo(-s * 0.22, -s * 0.29);
      g.stroke();
      g.beginPath();
      g.arc(0, s * 0.08, s * 0.47, Math.PI * 0.12, Math.PI * 0.88);
      g.stroke();
      dot(g, s * 0.34, -s * 0.26, s * 0.09, '#542d3e');
    },
    lantern(g, s, phase) {
      g.rotate(Math.sin(phase) * 0.13);
      g.shadowColor = '#ff9567';
      g.shadowBlur = s * 0.9;
      g.beginPath();
      g.ellipse(0, 0, s, s * 0.82, 0, 0, circle);
      g.fill();
      g.shadowBlur = 0;
      g.strokeStyle = '#ffe1a0';
      g.beginPath();
      g.ellipse(0, 0, s * 0.44, s * 0.78, 0, 0, circle);
      g.moveTo(0, s * 0.72);
      g.lineTo(0, s * 1.3);
      g.stroke();
      g.fillStyle = '#ffe1a0';
      g.fillRect(-s * 0.43, -s * 0.87, s * 0.86, s * 0.16);
    },
    kite(g, s, phase) {
      g.rotate(Math.sin(phase) * 0.42);
      g.beginPath();
      g.moveTo(0, -s);
      g.lineTo(s * 0.75, -s * 0.12);
      g.lineTo(0, s * 1.22);
      g.lineTo(-s * 0.75, -s * 0.12);
      g.fill();
      g.strokeStyle = '#ffe4b9';
      g.beginPath();
      g.moveTo(0, -s);
      g.lineTo(0, s * 1.22);
      g.bezierCurveTo(-s * 0.7, s * 1.85, s * 0.68, s * 2.48, -s * 0.25, s * 3.1);
      g.moveTo(-s * 0.69, -s * 0.12);
      g.lineTo(s * 0.69, -s * 0.12);
      g.stroke();
    },
    egg(g, s, phase) {
      g.rotate(Math.sin(phase) * 0.5);
      g.beginPath();
      g.moveTo(0, -s);
      g.bezierCurveTo(s * 0.82, -s, s * 1.26, s, 0, s);
      g.bezierCurveTo(-s * 1.26, s, -s * 0.82, -s, 0, -s);
      g.fill();
      g.lineWidth = s * 0.14;
      g.strokeStyle = '#fff4ce';
      g.beginPath();
      g.moveTo(-s * 0.78, s * 0.2);
      g.lineTo(-s * 0.43, -s * 0.05);
      g.lineTo(0, s * 0.2);
      g.lineTo(s * 0.43, -s * 0.05);
      g.lineTo(s * 0.78, s * 0.2);
      g.stroke();
    },
    glint(g, s, phase) {
      gleam(g, s * (0.42 + Math.abs(Math.sin(phase * 3)) * 0.58));
    },
  };

  function drift({width, height}, {shape, colors, count, size, speed, wind = 20, rise = false, from = 0, to = 1}) {
    const particles = Array.from({length: count}, () => ({
      x: rand(0.02, 0.98) * width, phase: rand(0, circle), offset: rand(0, 1),
      frequency: rand(0.65, 1.35) * speed, size: rand(size * 0.44, size), color: pick(colors),
    }));
    return (g, time, alpha) => {
      const draw = shapes[shape];
      for (const p of particles) {
        const progress = (p.offset + time * p.frequency) % 1;
        const phase = p.phase + time * 2;
        const x = p.x + Math.sin(phase) * wind;
        const y = height * (from + (to - from) * (rise ? 1 - progress : progress));
        g.save();
        g.translate(x, y);
        g.globalAlpha = alpha * Math.min(1, progress * 7, (1 - progress) * 7) * 0.82;
        g.fillStyle = p.color;
        g.strokeStyle = p.color;
        draw(g, p.size, phase);
        g.restore();
      }
    };
  }

  function bursts({width, height}, kind, colors) {
    const water = kind === 'splash';
    const pigment = kind === 'colours';
    const reach = Math.min(width, height);
    const xPositions = [0.25, 0.69, 0.42, 0.81, 0.54];
    const showers = xPositions.map((x, index) => {
      const color = pick(colors);
      const sparks = Array.from({length: water ? 35 : 45}, () => {
        const angle = water ? rand(-Math.PI * 0.83, -Math.PI * 0.17) : rand(0, circle);
        const velocity = rand(0.08, 0.34) * reach;
        return {
          vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
          radius: rand(1.1, pigment ? 13 : water ? 3.4 : 2.5), color: pigment ? pick(colors) : color,
        };
      });
      return {x: x * width, y: height * (water ? 0.84 : 0.27 + index % 3 * 0.17), start: 0.28 + index * 0.48, sparks};
    });
    return (g, time, alpha) => {
      for (const shower of showers) {
        const age = time - shower.start;
        if (age < 0 || age > 1.55) continue;
        const gravity = reach * (water ? 0.2 : 0.09);
        for (const p of shower.sparks) {
          const x = shower.x + p.vx * age;
          const y = shower.y + (p.vy + gravity * age) * age;
          g.globalAlpha = alpha * Math.min(age * 10, 1 - age / 1.55) * (pigment ? 0.53 : 1);
          if (!water && !pigment) {
            g.beginPath();
            g.moveTo(x - p.vx * 0.1, y - (p.vy + gravity * age * 2) * 0.1);
            g.lineTo(x, y);
            g.strokeStyle = p.color;
            g.lineWidth = p.radius * 0.65;
            g.stroke();
          }
          dot(g, x, y, p.radius, p.color);
        }
      }
    };
  }

  function flame(g, s, time) {
    const lean = Math.sin(time * 9) * s * 0.24;
    g.fillStyle = '#ffaf53';
    g.shadowColor = '#ff8844';
    g.shadowBlur = s * 1.25;
    g.beginPath();
    g.moveTo(-s * 0.66, 0);
    g.quadraticCurveTo(-s, -s * 0.75, lean, -s * 1.74);
    g.quadraticCurveTo(s * 0.86, -s * 0.72, s * 0.61, 0);
    g.quadraticCurveTo(0, s * 0.48, -s * 0.66, 0);
    g.fill();
    g.shadowBlur = 0;
    dot(g, lean / 2, -s * 0.14, s * 0.32, '#fff1bb');
  }

  function lamps({width, height}, kind) {
    const fire = kind === 'bonfire';
    const candles = kind === 'candles';
    const count = fire ? 3 : candles ? 8 : 11;
    const unit = Math.min(width / 24, fire ? 27 : 11);
    return (g, time, alpha) => {
      for (let i = 0; i < count; i++) {
        const x = width * (fire ? 0.47 + i * 0.03 : (i + 1) / (count + 1));
        const size = unit * (0.68 + 0.32 * Math.abs(Math.cos(i * 2.2)));
        const y = height * 0.88 - (candles ? unit * (1 + i % 3) : 0);
        g.save();
        g.translate(x, y);
        g.globalAlpha = alpha;
        if (candles || fire) {
          g.fillStyle = candles ? '#a0bfee' : '#975639';
          g.fillRect(-size * 0.47, size * 0.2, size * 0.94, candles ? unit * (1 + i % 3) : unit * 0.24);
        } else {
          g.fillStyle = '#dd745d';
          g.beginPath();
          g.ellipse(0, size * 0.22, size, size * 0.34, 0, 0, circle);
          g.fill();
        }
        flame(g, size, time + i * 0.4);
        g.restore();
      }
    };
  }

  function moon({width, height}) {
    const radius = Math.min(width, height) * 0.095;
    const stars = Array.from({length: 20}, () => ({
      x: rand(width * 0.16, width * 0.89), y: rand(height * 0.13, height * 0.58),
      size: rand(1.1, 4.4), phase: rand(0, circle),
    }));
    return (g, time, alpha) => {
      for (const star of stars) {
        g.save();
        g.translate(star.x, star.y);
        g.globalAlpha = alpha * (0.4 + 0.6 * Math.abs(Math.sin(time * 3 + star.phase)));
        g.fillStyle = '#ffe9ad';
        gleam(g, star.size);
        g.restore();
      }
      g.save();
      g.translate(width * 0.77, height * 0.25);
      g.rotate(0.52);
      g.globalAlpha = alpha;
      g.fillStyle = '#ffe6ac';
      g.shadowColor = '#ffdb94';
      g.shadowBlur = 14;
      g.beginPath();
      g.arc(0, 0, radius, -Math.PI / 2, Math.PI / 2, true);
      g.quadraticCurveTo(-radius * 0.74, radius * 0.13, 0, -radius);
      g.fill();
      g.restore();
    };
  }

  const embers = {shape: 'glint', colors: warm, count: 36, size: 5, speed: 0.39, rise: true, from: 0.23, to: 0.92};
  const scenes = {
    snow: field => [drift(field, {shape: 'snow', colors: cool, count: 60, size: 7, speed: 0.25})],
    fireworks: field => [bursts(field, 'fireworks', bright)],
    confetti: field => [drift(field, {shape: 'paper', colors: bright, count: 84, size: 12, speed: 0.38, wind: 38})],
    hearts: field => [drift(field, {shape: 'heart', colors: pink, count: 42, size: 15, speed: 0.27, rise: true})],
    bats: field => [drift(field, {shape: 'bat', colors: ['#a785d8', '#675486', '#815fba'], count: 32, size: 17, speed: 0.24, wind: 70, rise: true})],
    lights: field => [lamps(field, 'lights'), drift(field, {...embers, speed: 0.22})],
    colours: field => [bursts(field, 'colours', ['#ff589a', '#fdad56', '#60e2cd', '#a98cff', '#f5db61'])],
    petals: field => [drift(field, {shape: 'petal', colors: pink, count: 54, size: 10, speed: 0.25, wind: 42})],
    balloons: field => [drift(field, {shape: 'balloon', colors: bright, count: 31, size: 14, speed: 0.27, rise: true})],
    prank: field => [drift(field, {shape: 'smile', colors: warm, count: 21, size: 17, speed: 0.38, wind: 46})],
    lanterns: field => [drift(field, {shape: 'lantern', colors: ['#ff615f', '#ff824d', '#f05b62'], count: 24, size: 15, speed: 0.23, rise: true})],
    crescent: field => [moon(field)],
    candles: field => [lamps(field, 'candles'), drift(field, {...embers, colors: cool, count: 24, speed: 0.15})],
    kites: field => [drift(field, {shape: 'kite', colors: bright, count: 19, size: 19, speed: 0.19, rise: true, to: 0.77})],
    eggs: field => [drift(field, {shape: 'egg', colors: bright, count: 21, size: 16, speed: 0.26, rise: true, from: 0.25})],
    bonfire: field => [lamps(field, 'bonfire'), drift(field, embers)],
    splash: field => [bursts(field, 'splash', ['#42c5ff', '#83f7fc', '#6c98fa'])],
    glitter: field => [drift(field, {shape: 'glint', colors: [...cool, ...warm], count: 74, size: 8, speed: 0.14})],
  };

  function playSound(state, effect, volume) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !Number.isFinite(volume) || volume <= 0) return;
    try {
      const audio = state.audio = new Audio();
      const notes = ['bonfire', 'bats', 'prank'].includes(effect) ? [392, 494, 587] : [523, 659, 784, 1047];
      notes.forEach((frequency, index) => {
        const tone = audio.createOscillator();
        const envelope = audio.createGain();
        const start = audio.currentTime + index * 0.132;
        tone.type = 'sine';
        tone.frequency.value = frequency;
        envelope.gain.setValueAtTime(0.001, start);
        envelope.gain.linearRampToValueAtTime(Math.min(volume, 1) * 0.09, start + 0.06);
        envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.4);
        tone.connect(envelope).connect(audio.destination);
        tone.start(start);
        tone.stop(start + 0.4);
      });
      if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch {
      // The calendar still plays visually when audio is unavailable.
    }
  }

  function stop(canvas) {
    const state = playing.get(canvas);
    if (!state) return;
    playing.delete(canvas);
    cancelAnimationFrame(state.frame);
    if (state.audio && state.audio.state !== 'closed') state.audio.close().catch(() => {});
    state.context.setTransform(1, 0, 0, 1, 0, 0);
    state.context.clearRect(0, 0, canvas.width, canvas.height);
  }

  function play(canvas, effect, {sound = false, volume = 0.55} = {}) {
    stop(canvas);
    if (!Object.hasOwn(scenes, effect) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const context = canvas.getContext('2d');
    if (!context || !width || !height) return false;
    const scale = Math.min(window.devicePixelRatio || 1, 2, 2304 / width, 1536 / height);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    const renderers = scenes[effect]({width, height});
    const state = {context, frame: 0, audio: null};
    playing.set(canvas, state);
    if (sound) playSound(state, effect, volume);
    const start = performance.now();
    function tick(now) {
      const time = (now - start) / 1000;
      if (time >= duration || canvas.clientWidth !== width || canvas.clientHeight !== height) {
        stop(canvas);
        return;
      }
      context.clearRect(0, 0, width, height);
      const alpha = Math.min(time * 4, 1, (duration - time) * 1.4);
      for (const render of renderers) render(context, time, alpha);
      state.frame = requestAnimationFrame(tick);
    }
    state.frame = requestAnimationFrame(tick);
    return true;
  }

  return {play, stop};
})();
