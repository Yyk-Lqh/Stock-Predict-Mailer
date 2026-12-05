(() => {
  const scene = $('globe-scene');
  if (!scene) return;
  const canvas = $('globe-canvas'), labelHost = $('globe-labels');
  const spin = $('globe-spin'), reset = $('globe-reset'), status = $('globe-status');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const radians = Math.PI / 180;
  const defaultView = {lon: -29 * radians, lat: 27 * radians};
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const wrap = n => Math.atan2(Math.sin(n), Math.cos(n));
  const cities = [
    {id: 'sf', name: '旧金山', location: [37.7595, -122.4367]},
    {id: 'nyc', name: '纽约', location: [40.7128, -74.006]},
    {id: 'tokyo', name: '东京', location: [35.6762, 139.6503]},
    {id: 'london', name: '伦敦', location: [51.5074, -0.1278]},
    {id: 'sydney', name: '悉尼', location: [-33.8688, 151.2093]},
    {id: 'capetown', name: '开普敦', location: [-33.9249, 18.4241]},
    {id: 'dubai', name: '迪拜', location: [25.2048, 55.2708]},
    {id: 'paris', name: '巴黎', location: [48.8566, 2.3522]},
    {id: 'saopaulo', name: '圣保罗', location: [-23.5505, -46.6333]},
    {id: 'beijing', name: '北京', location: [39.9042, 116.4074]},
    {id: 'macau', name: '澳门', location: [22.1987, 113.5439]},
    {id: 'hong-kong', name: '香港', location: [22.3193, 114.1694]},
    {id: 'guangzhou', name: '广州', location: [23.1291, 113.2644]},
    {id: 'shanghai', name: '上海', location: [31.2304, 121.4737]},
  ];
  const routes = [
    {id: 'sf-tokyo', from: cities[0], to: cities[2]},
    {id: 'nyc-london', from: cities[1], to: cities[3]},
  ];
  const globeRadius = .4, markerElevation = .011, arcHeight = .19;
  const coordinates = ([lat, lon]) => {
    const cos = Math.cos(lat * radians);
    return [cos * Math.cos(lon * radians), Math.sin(lat * radians), cos * Math.sin(lon * radians)];
  };
  function routePoints({from, to}) {
    const a = coordinates(from.location), b = coordinates(to.location);
    const angle = Math.acos(clamp(a.reduce((sum, n, i) => sum + n * b[i], 0), -1, 1));
    return Array.from({length: 41}, (_, i) => {
      const part = i / 40, original = Math.sin((1 - part) * angle) / Math.sin(angle);
      const destination = Math.sin(part * angle) / Math.sin(angle);
      return a.map((n, axis) => n * original + b[axis] * destination);
    });
  }
  for (const city of cities) city.point = coordinates(city.location);
  for (const route of routes) {
    route.name = `${route.from.name} → ${route.to.name}`;
    route.points = routePoints(route);
  }

  let view = {...defaultView}, width = 0, frame = 0, previous = 0;
  let drag, renderer, selected;
  let velocity = {lon: 0, lat: 0};
  spin.checked = !motion.matches;

  function updateView(lon, lat) {
    view = {lon: wrap(lon), lat: clamp(lat, -Math.PI / 2 + .02, Math.PI / 2 - .02)};
  }
  function projector() {
    const sLon = Math.sin(view.lon), cLon = Math.cos(view.lon), sLat = Math.sin(view.lat), cLat = Math.cos(view.lat);
    return ([x, y, z]) => {
      const meridian = x * cLon + z * sLon;
      return {x: z * cLon - x * sLon, y: y * cLat - meridian * sLat, depth: y * sLat + meridian * cLat};
    };
  }
  function showStatus(message) {
    status.hidden = !message;
    status.textContent = message;
  }
  function select(button) {
    selected?.setAttribute('aria-pressed', 'false');
    selected = button;
    selected?.setAttribute('aria-pressed', 'true');
  }
  function stopInertia() { velocity = {lon: 0, lat: 0}; }
  function locate(item, point) {
    const [x, y, z] = point;
    spin.checked = false;
    stopInertia();
    updateView(Math.atan2(z, x), Math.atan2(y, Math.hypot(x, z)));
    select(item.button);
    showStatus(`已定位到${item.name}。`);
    schedule();
    const bounds = scene.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > innerHeight) {
      canvas.focus({preventScroll: true});
      scene.scrollIntoView({block: 'nearest', behavior: 'instant'});
    }
  }
  function addEntry(item, list, type, point) {
    const li = document.createElement('li'), button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn quiet';
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('data-globe-' + type, item.id);
    button.textContent = item.name;
    button.onclick = () => locate(item, point);
    li.append(button);
    list.append(li);
    const label = document.createElement('span');
    label.className = 'globe-label';
    if (type === 'route') label.dataset.route = '';
    label.textContent = item.name;
    labelHost.append(label);
    item.button = button;
    item.label = label;
  }
  for (const city of cities) addEntry(city, $('globe-cities'), 'city', city.point);
  for (const route of routes) addEntry(route, $('globe-routes'), 'route', route.points[20]);
  const labelled = [
    ...cities.map(city => [city, city.point, 1 + markerElevation / .8]),
    ...routes.map(route => [route, route.points[20], 1 + arcHeight / .8]),
  ];

  function showLabels(project) {
    const occupied = [];
    const place = (item, point, position) => {
      const {x, y, depth} = project(point);
      const left = .5 + x * globeRadius * position, top = .5 - y * globeRadius * position;
      const labelWidth = (item.name.length * 11 + 16) / width;
      const row = {left: left - labelWidth / 2, right: left + labelWidth / 2, top: top - 24 / width, bottom: top};
      item.label.hidden = depth < .17 || row.left < .015 || row.right > .985 || row.top < .02 ||
        occupied.some(other => row.left < other.right && row.right > other.left && row.top < other.bottom && row.bottom > other.top);
      if (!item.label.hidden) {
        item.label.style.left = `${left * 100}%`;
        item.label.style.top = `${top * 100}%`;
        occupied.push(row);
      }
    };
    const primary = selected && labelled.find(([item]) => item.button === selected);
    if (primary) place(...primary);
    for (const entry of labelled) if (entry !== primary) place(...entry);
  }

  function sampleLand(bitmap) {
    const mask = document.createElement('canvas');
    mask.width = bitmap.width; mask.height = bitmap.height;
    const context = mask.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, mask.width, mask.height).data;
    const points = [];
    const count = 12500, golden = 180 * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      const lat = Math.asin(1 - 2 * (i + .5) / count) / radians, lon = i * golden % 360 - 180;
      const x = Math.floor((lon + 180) * mask.width / 360), y = Math.floor((90 - lat) * mask.height / 180);
      if (pixels[4 * (y * mask.width + x)] > 127) points.push(coordinates([lat, lon]));
    }
    return points;
  }
  function createCanvasRenderer() {
    let surface = canvas, context = surface.getContext('2d');
    if (!context) {
      surface = document.createElement('canvas');
      surface.className = 'globe-fallback';
      surface.setAttribute('aria-hidden', 'true');
      scene.prepend(surface);
      context = surface.getContext('2d');
    }
    if (!context) {
      showStatus('当前浏览器无法显示地球仪。');
      return null;
    }
    let land = [];
    const mask = new Image();
    mask.onload = () => { land = sampleLand(mask); schedule(); };
    mask.onerror = () => showStatus('地图纹理未能载入。');
    mask.src = window.CobeGlobe.landMap;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    scene.dataset.renderer = 'canvas';
    return {
      resize(size) { surface.width = surface.height = Math.round(size * dpr); },
      draw(_view, project) {
        const size = surface.width, center = size / 2, radius = size * globeRadius;
        const dark = root.dataset.theme === 'dark';
        const color = dark ? '#83b7ff' : '#2469cc';
        context.clearRect(0, 0, size, size);
        const shade = context.createRadialGradient(center * .73, center * .64, 0, center, center, radius * 1.2);
        shade.addColorStop(0, dark ? '#2c4d76' : '#fbfcff');
        shade.addColorStop(1, dark ? '#172a46' : '#d7e7fd');
        context.beginPath();
        context.arc(center, center, radius, 0, Math.PI * 2);
        context.fillStyle = shade;
        context.fill();
        context.fillStyle = dark ? '#84aeee' : '#6697ce';
        context.beginPath();
        for (const point of land) {
          const {x, y, depth} = project(point);
          if (depth <= 0) continue;
          const dot = Math.max(.65, radius / 170 * Math.sqrt(depth));
          context.rect(center + radius * x, center - radius * y, dot * 1.35, dot * 1.35);
        }
        context.fill();
        context.lineWidth = Math.max(1.5, radius * .008);
        context.strokeStyle = color;
        for (const route of routes) {
          let visible = false;
          context.beginPath();
          route.points.forEach((point, index) => {
            const {x, y, depth} = project(point);
            const height = 1 + (markerElevation + arcHeight * Math.sin(Math.PI * index / 40)) / .8;
            if (depth < 0 && Math.hypot(x, y) * height < 1) { visible = false; return; }
            context[visible ? 'lineTo' : 'moveTo'](center + radius * x * height, center - radius * y * height);
            visible = true;
          });
          context.stroke();
        }
        context.fillStyle = color;
        for (const city of cities) {
          const {x, y, depth} = project(city.point);
          if (depth <= 0) continue;
          const elevation = 1 + markerElevation / .8;
          context.beginPath();
          context.arc(center + radius * x * elevation, center - radius * y * elevation, radius * .022, 0, Math.PI * 2);
          context.fill();
        }
      },
    };
  }
  function createRenderer() {
    const theme = () => {
      const dark = root.dataset.theme === 'dark';
      const accent = dark ? [.34, .64, 1] : [.15, .38, .8];
      return {dark: Number(dark), baseColor: dark ? [.25, .38, .58] : [.83, .9, 1],
        glowColor: dark ? [.4, .58, .88] : [.64, .76, .92], markerColor: accent, arcColor: accent};
    };
    const globe = window.CobeGlobe.create(canvas, {
      width, height: width, devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      phi: -Math.PI / 2 - view.lon, theta: view.lat, mapSamples: 17000, mapBrightness: 5, diffuse: 1.35,
      markers: cities.map(city => ({location: city.location, size: .022})),
      arcs: routes.map(route => ({from: route.from.location, to: route.to.location})),
      markerElevation, arcHeight, arcWidth: .65, ...theme(),
    });
    if (!globe) return createCanvasRenderer();
    scene.dataset.renderer = 'webgl';
    canvas.addEventListener('webglcontextlost', () => {
      globe.destroy();
      renderer = createCanvasRenderer();
      renderer?.resize(width);
      schedule();
    }, {once: true});
    return {
      resize(size) { globe.update({width: size, height: size}); },
      draw(next) { globe.update({phi: -Math.PI / 2 - next.lon, theta: next.lat, ...theme()}); },
    };
  }

  const active = () => width > 0 && !document.hidden && scene.checkVisibility();
  const moving = () => drag || spin.checked || Math.abs(velocity.lon) + Math.abs(velocity.lat) > .001;
  function schedule() {
    if (active() && !frame) frame = requestAnimationFrame(draw);
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = previous = 0;
  }
  function draw(time) {
    frame = 0;
    if (!active() || !renderer) return stop();
    const dt = previous ? Math.min((time - previous) / 1000, .05) : 0;
    previous = time;
    if (!drag && dt) {
      updateView(view.lon + (spin.checked ? .17 * dt : 0) + velocity.lon * dt, view.lat + velocity.lat * dt);
      const damping = Math.exp(-5.5 * dt);
      velocity.lon *= damping;
      velocity.lat *= damping;
    }
    const project = projector();
    renderer.draw(view, project);
    showLabels(project);
    if (moving()) schedule();
    else previous = 0;
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp};
    select();
    stopInertia();
    showStatus('');
    schedule();
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const dx = (drag.x - event.clientX) * 3 / width, dy = (event.clientY - drag.y) * 2.4 / width;
    const dt = Math.max(event.timeStamp - drag.time, 16) / 1000;
    updateView(view.lon + dx, view.lat + dy);
    if (!motion.matches) velocity = {lon: clamp(dx / dt, -3, 3), lat: clamp(dy / dt, -2, 2)};
    Object.assign(drag, {x: event.clientX, y: event.clientY, time: event.timeStamp});
    schedule();
  });
  function release(event) {
    if (event.pointerId !== drag?.id) return;
    if (event.type !== 'pointerup' || event.timeStamp - drag.time > 100) stopInertia();
    drag = null;
    schedule();
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, release);
  canvas.addEventListener('keydown', event => {
    const offsets = {ArrowLeft: [-.16, 0], ArrowRight: [.16, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12]};
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    spin.checked = false;
    select();
    stopInertia();
    showStatus('');
    updateView(view.lon + offset[0], view.lat + offset[1]);
    schedule();
  });
  spin.onchange = () => {
    if (!spin.checked) stopInertia();
    else { select(); showStatus(''); }
    schedule();
  };
  reset.onclick = () => {
    view = {...defaultView};
    stopInertia();
    select();
    showStatus('已恢复初始视角。');
    schedule();
  };
  motion.addEventListener('change', event => {
    if (event.matches) {
      spin.checked = false;
      stopInertia();
    }
    schedule();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else schedule();
  });
  new MutationObserver(schedule).observe(root, {attributes: true, attributeFilter: ['data-theme']});

  function resize(size) {
    if (size === width) return;
    width = size;
    if (!width) { drag = null; stop(); return; }
    if (!renderer) renderer = createRenderer();
    renderer?.resize(width);
    schedule();
  }
  new ResizeObserver(([entry]) => resize(Math.round(entry.contentRect.width))).observe(canvas);
})();
