/* Idle game demonstrations for the 96 × 58 office monitor. */
globalThis.PonyScreenGames = (() => {
  const triangle = phase => 1 - Math.abs(2 * (phase % 1) - 1);
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

  function rally(time, seed) {
    const trip = time / 2.3, horizontal = triangle(trip * .5 + seed * .11);
    const ballY = 16 + 35 * triangle(time / 3.7 + seed * .23);
    return {
      ballX: 12 + 72 * horizontal, ballY,
      left: clamp(ballY + horizontal * Math.sin(trip * 3) * 12, 19, 47),
      right: clamp(ballY + (1 - horizontal) * Math.cos(trip * 3) * 12, 19, 47),
      returns: Math.floor(trip),
    };
  }

  function drawRally(scene, {rect, text}) {
    let body = rect(4, 12, 88, 44, '#132335');
    for (let y = 15; y < 55; y += 6) body += rect(47, y, 2, 3, '#39536c');
    body += rect(8, scene.left - 7, 4, 14, '#8de3c6');
    body += rect(84, scene.right - 7, 4, 14, '#eb9dbd');
    body += `<circle cx="${scene.ballX.toFixed(1)}" cy="${scene.ballY.toFixed(1)}" r="2" fill="#fff0aa"/>`;
    return body + text(61, 19, `往返 ${scene.returns}`, '#a6bed1', 5);
  }

  function race(time, seed) {
    const passed = Math.floor(time / 2.6), phase = time / 2.6 - passed;
    const opponentLane = (passed + seed) % 3;
    const laneX = lane => 26 + lane * 22;
    const start = laneX((opponentLane + 1) % 3);
    const destination = laneX((opponentLane + 2) % 3);
    const turn = Math.min(phase * 5, 1);
    const steer = turn * turn * (3 - 2 * turn);
    return {
      opponentX: laneX(opponentLane), opponentY: 13 + 36 * phase,
      playerX: start + (destination - start) * steer, marks: phase * 36, passed,
    };
  }

  function drawRace(scene, {rect, text}) {
    let body = rect(15, 11, 66, 46, '#26394b');
    for (const x of [15, 79]) body += rect(x, 11, 2, 46, '#668196');
    for (const x of [37, 59]) {
      for (let i = 0; i < 4; i++) body += rect(x, 13 + (scene.marks + i * 9) % 36, 1.5, 4, '#92a8bc');
    }
    for (const [x, y, color] of [[scene.opponentX, scene.opponentY, '#eaab80'], [scene.playerX, 44, '#81dfcc']]) {
      body += rect(x - 5, y, 10, 8, color) + rect(x - 3, y + 2, 6, 2, '#274155');
    }
    return body + text(82, 53, `${scene.passed}`, '#d9edf6', 5);
  }

  function targets(time, seed) {
    const clock = time * 1.3, round = Math.floor(clock), hit = clock - round > .73;
    return {active: (round * 5 + seed) % 6, hits: round + Number(hit), hit};
  }

  function drawTargets(scene, {rect, text}) {
    let body = rect(8, 12, 80, 42, '#14283d');
    for (let i = 0; i < 6; i++) {
      const x = 14 + (i % 3) * 24, y = 16 + Math.floor(i / 3) * 17;
      const color = i !== scene.active ? '#324b65' : scene.hit ? '#77dcbc' : '#f5cf82';
      body += rect(x, y, 19, 12, color);
      if (i === scene.active) body += text(x + 6, y + 9, scene.hit ? '✓' : '+', '#1a3347', 8);
    }
    return body + text(58, 52, `命中 ${scene.hits}`, '#b5cad8', 5);
  }

  const demos = new Map([
    ['双拍接球', [rally, drawRally]],
    ['轨道赛车', [race, drawRace]],
    ['点亮目标', [targets, drawTargets]],
  ]);
  function simulate(mode, time, seed = 0) {
    const demo = demos.get(mode);
    if (!demo) return null;
    const elapsed = Number.isFinite(time) ? Math.max(0, time) % 60 : 0;
    const variation = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) % 2048 : 0;
    return demo[0](elapsed, variation);
  }
  function render(mode, scene, helpers) {
    return demos.get(mode)?.[1](scene, helpers) ?? '';
  }
  return {names: Array.from(demos.keys()), simulate, render};
})();
