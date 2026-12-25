// Public demo: this file answers the app's requests in the browser. There is no server, no account and no real device.
(() => {
  const now = () => Date.now();
  const device = (id, name, kind, caps, state) => ({ id, provider: 'demo', name, kind, model: 'Simulated', caps, state: { online: true, ...state }, stateAt: now(), hidden: false, pinned: false, mergedInto: null, missing: false, error: null });
  const sensor = (label, unit, value) => ({ label, unit, value });
  const devices = [
    device('air-1', 'Bedroom', 'purifier', { modes: ['Auto', 'Manual', 'Quiet'], offValue: 'PowerOff', speed: { min: 1, max: 3, step: 1 }, manualMode: 'Manual', toggles: ['SafetyLock'] },
      { power: true, mode: 'Auto', speed: 2, sensors: { PM2_5: sensor('PM2.5', 'µg/m³', 6), FilterLife_1: sensor('Filter life', '%', 82) }, toggles: { SafetyLock: false } }),
    device('air-2', 'Living room', 'purifier', { modes: ['Auto', 'Manual'], offValue: 'PowerOff', speed: { min: 1, max: 9, step: 1 }, manualMode: 'Manual', toggles: [] },
      { power: true, mode: 'Manual', speed: 4, sensors: { PM2_5: sensor('PM2.5', 'µg/m³', 11), TVOC: sensor('TVOC', 'ppb', 140) }, toggles: {} }),
    device('cam-1', 'Camera 1', 'camera', { stream: true, motion: true }, { motion: true, privacy: false }),
    device('cam-2', 'Camera 2', 'camera', { stream: true, motion: true }, { motion: false, privacy: false }),
    device('light-1', 'LED strip', 'light', { power: true, level: { min: 1, max: 100, unit: '%' }, color: { hueMax: 100, saturationMax: 100 }, colorTemp: null }, { power: true, level: 60, hue: 33, saturation: 90, colorTemp: null }),
    device('wash-1', 'Washer', 'washer', { power: true, cycle: true, remoteStatus: true }, { power: true, machineState: 'run', phase: 'rinse', completionTime: new Date(now() + 37 * 60000).toISOString(), program: null, remoteEnabled: false, doorLocked: null }),
  ];

  // What each action changes on a device. The real app sends the same actions to the server.
  const apply = {
    power: (s, a) => { s.power = a.on; },
    mode: (s, a) => { s.mode = a.value; s.power = true; },
    speed: (s, a) => { s.speed = a.value; s.mode = 'Manual'; },
    toggle: (s, a) => { s.toggles[a.key] = a.on ?? a.value; },
    brightness: (s, a) => { s.level = a.value; s.power = true; },
    color: (s, a) => { s.hue = a.hue; s.saturation = a.saturation; s.power = true; },
  };
  const me = { email: 'demo', prefs: {}, demo: true, live: false, providers: [{ id: 'demo', label: 'Demo', connected: true, status: 'ok', detail: null, syncedAt: now(), pollS: 30, oauth: false }] };

  function answer(method, path, body) {
    if (path === '/api/me') return me;
    if (path === '/api/devices' || path.startsWith('/api/sync/')) { devices.forEach((d) => { d.stateAt = now(); }); return { devices, now: now() }; }
    if (/^\/api\/cameras\/[^/]+\/session$/.test(path)) return { status: 'blocked', blocker: 'The demo has no camera video.' };
    const m = path.match(/^\/api\/devices\/([^/]+)(\/action|\/refresh)?$/), d = m && devices.find((x) => x.id === m[1]);
    if (!d) return {};
    d.stateAt = now();
    if (m[2] === '/action') {
      const change = apply[body.action.type];
      if (!change) return { status: 'rejected', reason: 'This control is not part of the demo.', device: d };
      change(d.state, body.action);
      return { status: 'confirmed', device: d };
    }
    if (method === 'PATCH') for (const k of ['pinned', 'name']) if (k in body) d[k] = body[k];
    return { device: d, matched: true };
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    if (!path.startsWith('/api/')) return realFetch(input, init);
    const method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : {};
    await new Promise((done) => setTimeout(done, path.endsWith('/action') ? 350 : 40)); // a real device needs a moment too
    return new Response(JSON.stringify(answer(method, path, body)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.reject(new Error('not used in the demo'));
})();
