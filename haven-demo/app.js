// Haven dashboard. Cards are created once and patched in place, so updates never redraw the page,
// move the scroll position or steal focus from a slider.
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(attrs.xmlns || 'http://www.w3.org/1999/xhtml', tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'xmlns' || v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
};
const icon = (d) => { const s = h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }); s.append(h('path', { xmlns: 'http://www.w3.org/2000/svg', d })); return s; };
const ICONS = {
  purifier: 'M4 9c3-2 5 2 8 0s5-2 8 0M4 14c3-2 5 2 8 0s5-2 8 0M4 19c3-2 5 2 8 0s5-2 8 0',
  camera: 'M3 8h12v9H3zM15 11l6-3v9l-6-3',
  light: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1 2 1 3h6c0-1 0-2 1-3a6 6 0 0 0-4-10z',
  washer: 'M5 3h14v18H5zM8 6h2M12 13a4 4 0 1 0 0 .01',
  other: 'M12 3v18M3 12h18', pin: 'M12 17v5M8 3h8l-1 7 3 3H6l3-3z', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  appliance: 'M5 4h14v16H5zM5 9h14M9 6.5h.01', all: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', play: 'M8 5l11 7-11 7z',
  sound: 'M4 10v4h4l5 4V6L8 10zM17 9a4 4 0 0 1 0 6', stop: 'M6 6h12v12H6z',
};
const FILTERS = [['all', 'All'], ['pinned', 'Pinned'], ['purifier', 'Air'], ['camera', 'Cameras'], ['light', 'Lights'], ['washer', 'Laundry'], ['appliance', 'More']];
const MAIN_KINDS = ['purifier', 'camera', 'light', 'washer', 'appliance'];
const CACHE_KEY = 'haven.cache.v2';

const S = { me: null, devices: new Map(), cards: new Map(), filter: localStorage.getItem('haven.filter') || 'all', busy: new Map(), queued: new Map(), sent: new Map(), msgs: new Map(), lastOk: 0, timings: {} };
const perf = (k, ms) => { S.timings[k] = Math.round(ms); };

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { 'x-haven': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && path !== '/api/login') { showAuth(); throw new Error('signed-out'); }
  return { ok: res.ok, status: res.status, data: data || {} };
}
function confirmDialog(title, text, okLabel = 'Confirm') {
  const d = $('#dialog');
  $('#dialog-title').textContent = title; $('#dialog-text').textContent = text; $('#dialog-ok').textContent = okLabel;
  return new Promise((resolve) => { d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }); d.returnValue = 'cancel'; d.showModal(); $('#dialog-cancel').focus(); });
}

/* ---------- colour helpers (SmartThings hue and saturation are 0 to 100) ---------- */
function hsToCss(hue, sat) { return `hsl(${Math.round((hue / 100) * 360)} ${Math.round(Math.max(sat, 8))}% ${Math.round(100 - sat * 0.5)}%)`; }
function hexToHs(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hue = 0;
  if (d) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  return { hue: Math.round((hue / 360) * 100), saturation: Math.round(max ? (d / max) * 100 : 0) };
}
const colorName = (hue, sat) => (sat < 10 ? 'White' : SWATCHES.slice(0, -1).reduce((a, b) => { const far = (x) => Math.min(Math.abs(x[1] - hue), 100 - Math.abs(x[1] - hue)); return far(b) < far(a) ? b : a; })[0]);
const SWATCHES = [['Red', 0, 100], ['Orange', 8, 100], ['Yellow', 16, 100], ['Green', 33, 100], ['Cyan', 50, 100], ['Blue', 66, 100], ['Purple', 78, 100], ['Pink', 90, 80], ['White', 0, 0]];

/* ---------- state and rendering ---------- */
function saveCache() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: S.lastOk, devices: [...S.devices.values()] })); } catch { /* storage full or blocked */ }
}
function visible(d) {
  if (d.hidden || d.mergedInto || d.missing) return false;
  if (S.filter === 'pinned') return d.pinned;
  if (S.filter === 'all') return MAIN_KINDS.includes(d.kind) || d.pinned;
  return d.kind === S.filter;
}
function setDevice(d, { fromServer = true } = {}) {
  const old = S.devices.get(d.id);
  if (old && fromServer && d.stateAt < old.stateAt) return; // ignore a reply older than what is shown
  S.devices.set(d.id, d);
  renderDevice(d);
}
function renderAll() {
  renderFilters();
  const order = [...S.devices.values()].sort((a, b) => MAIN_KINDS.indexOf(a.kind) - MAIN_KINDS.indexOf(b.kind));
  for (const d of order) renderDevice(d);
  for (const [id, card] of S.cards) if (!S.devices.has(id)) { card.el.remove(); S.cards.delete(id); }
  updateEmpty();
}
function updateEmpty() {
  renderHero();
  const any = [...S.devices.values()].some(visible);
  const e = $('#empty'); e.hidden = any;
  if (!any) e.textContent = S.devices.size ? 'No devices in this view.' : 'No devices yet. Open Connections & settings to link an account.';
}
function renderDevice(d) {
  let card = S.cards.get(d.id);
  if (!visible(d)) { if (card) { if (card.cam) card.cam.stop('hidden', true); card.el.remove(); S.cards.delete(d.id); } updateEmpty(); return; }
  if (!card) {
    card = buildCard(d); S.cards.set(d.id, card);
    // Keep a stable order: air, cameras, lights, laundry. Within a kind, discovery order.
    const rank = (k) => { const i = MAIN_KINDS.indexOf(k); return i < 0 ? 9 : i; };
    const after = [...$('#cards').children].find((c) => rank(c.dataset.kind) > rank(d.kind));
    $('#cards').insertBefore(card.el, after || null);
  }
  card.update(d);
  updateEmpty();
}
function statusText(d) {
  if (!S.busy.has(d.id) && S.sent.has(d.id)) return [S.sent.get(d.id).next ? 'Waiting' : 'Sent', 'pending'];
  if (S.busy.has(d.id)) return ['Confirming', 'pending'];
  if (d.state.online === false) return ['Offline', 'offline'];
  const age = Date.now() - d.stateAt;
  return [age > 5 * 60000 ? `Last confirmed ${fmtAge(age)} ago` : 'Up to date', ''];
}
const fmtAge = (ms) => (ms < 90000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 5400000 ? `${Math.round(ms / 60000)} min` : `${Math.round(ms / 3600000)} h`);

// Reported values, with changes on top that were sent but not reported yet.
const shown = (d) => { const a = S.sent.get(d.id)?.assume; return a ? { ...d, state: { ...d.state, ...a, toggles: { ...d.state.toggles, ...a.toggles }, extras: { ...d.state.extras, ...a.extras } } } : d; };
// Lights and purifiers accept the next tap while a change is under way. Anything riskier waits.
const quick = (d) => d.kind !== 'washer' && !d.caps.risky;
function buildCard(d) {
  const status = h('p', { class: 'status', role: 'status' });
  const msg = h('div', { class: 'msg', hidden: true, role: 'alert' });
  const pin = h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Pin ${d.name}`, 'aria-pressed': 'false', onclick: () => patchDevice(d.id, { pinned: !S.devices.get(d.id).pinned }) }, icon(ICONS.pin));
  const body = h('div', { class: 'card-body' });
  const head = h('div', { class: 'card-head' }, h('span', { class: 'kind', 'aria-hidden': 'true' }, icon(ICONS[d.kind] || ICONS.other)), h('div', { class: 'titles' }, h('h2', { text: d.name }), status), pin);
  const el = h('article', { class: 'card', 'data-kind': d.kind, 'data-id': d.id, 'aria-label': d.name }, head, body, msg);
  const parts = ({ purifier: purifierBody, light: lightBody, washer: washerBody, camera: cameraBody }[d.kind] || applianceBody)(d, body, el);
  if (parts.power) head.append(parts.power);
  const card = {
    el, cam: parts.cam,
    update(reported) {
      const dev = shown(reported);
      const [t, cls] = statusText(dev);
      status.textContent = t; status.className = 'status ' + cls;
      pin.setAttribute('aria-pressed', String(dev.pinned));
      const busy = S.busy.has(dev.id);
      el.dataset.on = String(dev.state.online !== false && (dev.state.power ?? dev.state.machineState === 'run'));
      el.dataset.msg = String(S.msgs.has(dev.id));
      el.querySelectorAll('[data-ctl]').forEach((c) => { c.disabled = (busy && !quick(dev)) || dev.state.online === false; });
      parts.update(dev, busy);
      const m = S.msgs.get(dev.id);
      msg.hidden = !m;
      if (m && msg.dataset.key !== m.key) {
        msg.dataset.key = m.key; msg.replaceChildren(h('p', { text: m.text }));
        msg.className = 'msg' + (m.info ? ' info' : '');
        if (m.retry) msg.append(h('button', { class: 'btn small ghost', type: 'button', text: 'Try again', onclick: () => { S.msgs.delete(dev.id); m.retry(); } }));
        msg.append(h('button', { class: 'btn small ghost', type: 'button', text: 'Dismiss', onclick: () => { S.msgs.delete(dev.id); renderDevice(S.devices.get(dev.id)); } }));
      }
    },
  };
  return card;
}
const pressed = (btn, on, pending) => { btn.setAttribute('aria-pressed', String(!!on)); btn.dataset.pending = String(!!pending); };
const powerSwitch = (d, onToggle) => h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': `${d.name} power`, 'data-ctl': '', onclick: (e) => onToggle(e.currentTarget.getAttribute('aria-checked') !== 'true') });

// Extra settings that a provider reports for a device: switches, choices and ranges.
function extrasPane(d) {
  const box = h('div', { class: 'extras' });
  const go = async (e, value, label) => { if (d.caps.risky && !(await confirmDialog(`Change ${label}?`, `This changes the real appliance ${d.name} now.`, 'Approve'))) return renderDevice(S.devices.get(d.id)); act(d.id, { type: 'set', key: e.key, value, ...(d.caps.risky ? { approved: true } : {}) }); };
  const items = (d.caps.extras || []).map((e) => {
    if (e.type === 'bool') { const b = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': e.label, 'data-ctl': '', onclick: () => go(e, b.getAttribute('aria-checked') !== 'true', e.label) }); box.append(h('div', { class: 'row between' }, h('span', { text: e.label }), b)); return [e, (v) => b.setAttribute('aria-checked', String(!!v))]; }
    if (e.type === 'enum') { const sel = h('select', { 'aria-label': e.label, 'data-ctl': '', onchange: () => go(e, sel.value, e.label) }, e.values.map((v) => h('option', { value: v, text: nice(v) }))); box.append(h('div', { class: 'row between' }, h('span', { text: e.label }), sel)); return [e, (v) => { sel.value = v; }]; }
    const out = h('b', {}), f = 10 ** (e.scale || 0); let val = e.min;
    const stepBy = (dir) => { const v = Math.min(e.max, Math.max(e.min, val + dir * e.step)); if (v !== val) go(e, v, e.label); };
    box.append(h('div', { class: 'row between' }, h('span', { text: e.label }), h('div', { class: 'stepper' }, h('button', { class: 'icon-btn', type: 'button', text: '−', 'aria-label': `Lower ${e.label}`, 'data-ctl': '', onclick: () => stepBy(-1) }), out, h('button', { class: 'icon-btn', type: 'button', text: '+', 'aria-label': `Raise ${e.label}`, 'data-ctl': '', onclick: () => stepBy(1) }))));
    return [e, (v) => { val = v ?? e.min; out.textContent = v == null ? '–' : `${v / f}${e.unit ? ' ' + e.unit : ''}`; }];
  });
  box.hidden = !items.length;
  return { box, update(dev, p) { for (const [e, set] of items) set(p.type === 'set' && p.key === e.key ? p.value : dev.state.extras?.[e.key]); } };
}
const nice = (v) => (/^[A-Z0-9_]+$|_/.test(v) ? (v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()).replace(/_/g, ' ') : v);
const factsRow = (list) => list.map((s) => h('div', { class: 'fact' }, h('b', { text: `${s.value}${s.unit ? ' ' + s.unit : ''}` }), h('span', { text: s.label })));
// Bands follow the US EPA daily PM2.5 breakpoints from 2024 (9 and 35 µg/m³).
const airWord = (v) => (v <= 9 ? ['Good', 'good'] : v <= 35 ? ['Moderate', 'mid'] : ['Poor', 'bad']);
const pm25 = (st) => Object.values(st.sensors || {}).find((x) => x.label === 'PM2.5')?.value ?? null;
function purifierBody(d, body) {
  const pend = () => S.busy.get(d.id)?.action || {};
  const power = d.caps.power || d.caps.offValue ? powerSwitch(d, (on) => act(d.id, { type: 'power', on })) : null;
  const modes = h('div', { class: 'seg', role: 'group', 'aria-label': 'Mode' }, d.caps.modes.map((m) => h('button', { type: 'button', text: nice(m), 'data-ctl': '', 'data-mode': m, onclick: () => act(d.id, { type: 'mode', value: m }) })));
  let speed = null;
  if (d.caps.speed) {
    const { min, max, step } = d.caps.speed, n = Math.floor((max - min) / step) + 1;
    if (n <= 5) speed = h('div', { class: 'seg', role: 'group', 'aria-label': 'Fan speed' }, Array.from({ length: n }, (_, i) => min + i * step).map((v) => h('button', { type: 'button', text: String(v), 'aria-label': `Speed ${v}`, 'data-ctl': '', 'data-speed': v, onclick: () => act(d.id, { type: 'speed', value: v }) })));
    else {
      const out = h('b', { 'data-speedout': '' });
      const stepBy = (dir) => { const cur = S.devices.get(d.id).state.speed ?? min; const v = Math.min(max, Math.max(min, cur + dir * step)); if (v !== cur) act(d.id, { type: 'speed', value: v }); };
      speed = h('div', { class: 'row', role: 'group', 'aria-label': 'Fan speed' }, h('button', { class: 'icon-btn', type: 'button', text: '−', 'aria-label': 'Lower speed', 'data-ctl': '', onclick: () => stepBy(-1) }), out, h('span', { class: 'quiet', text: `of ${max}` }), h('button', { class: 'icon-btn', type: 'button', text: '+', 'aria-label': 'Higher speed', 'data-ctl': '', onclick: () => stepBy(1) }));
    }
  }
  const speedBox = speed && h('div', {}, h('p', { class: 'label', text: 'Speed' }), speed);
  const facts = h('div', { class: 'facts' });
  const toggles = h('div', { class: 'list' });
  const TL = { SafetyLock: 'Child lock', UILight: 'Display light', Ionizer: 'Ionizer' };
  const airNum = h('b', {}), airTag = h('span', { class: 'tag' });
  const fan = h('div', { class: 'fan', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
  const air = h('div', { class: 'air' }, fan, h('div', {}, h('p', { class: 'big' }, airNum, h('small', { text: 'µg/m³' })), h('p', { class: 'quiet' }, 'PM2.5 ', airTag)));
  const ex = extrasPane(d);
  body.append(...[air, d.caps.modes.length && h('div', {}, h('p', { class: 'label', text: 'Mode' }), modes), speedBox, facts, toggles, ex.box].filter(Boolean));
  return { power, update(dev) {
    const st = dev.state, p = pend(), pm = pm25(st), asked = p.type === 'power' ? null : S.busy.get(d.id)?.mode;
    ex.update(dev, p);
    air.hidden = pm == null;
    if (pm != null) { airNum.textContent = String(pm); const [w, c] = airWord(pm); airTag.textContent = w; airTag.className = 'tag ' + c; }
    fan.style.setProperty('--spin', `${st.speed && d.caps.speed ? (6 - 4.5 * (st.speed / d.caps.speed.max)).toFixed(1) : 4}s`);
    if (power) { power.setAttribute('aria-checked', String(p.type === 'power' ? p.on : !!st.power)); power.dataset.pending = String(p.type === 'power'); }
    modes.querySelectorAll('button').forEach((b) => pressed(b, asked ? b.dataset.mode === asked : st.power !== false && st.mode === b.dataset.mode, b.dataset.mode === asked));
    if (speed) {
      // Speeds exist only in Manual, so they appear when Manual is pressed, also while it is still being confirmed.
      const manual = d.caps.manualMode, locked = !!manual && (p.type === 'power' || (asked || st.mode) !== manual);
      speedBox.hidden = locked;
      speed.querySelectorAll('[data-speed]').forEach((b) => pressed(b, p.type === 'speed' ? Number(b.dataset.speed) === p.value : st.power !== false && st.speed === Number(b.dataset.speed), p.type === 'speed' && Number(b.dataset.speed) === p.value));
      const out = speed.querySelector('[data-speedout]'); if (out) out.textContent = String(p.type === 'speed' ? p.value : st.speed ?? '–');
    }
    facts.replaceChildren(...factsRow(Object.values(st.sensors || {}).filter((x) => x.label !== 'PM2.5')));
    facts.hidden = !facts.children.length;
    const keys = Object.keys(st.toggles || {});
    if (toggles.dataset.keys !== keys.join()) {
      toggles.dataset.keys = keys.join();
      toggles.replaceChildren(...keys.map((k) => h('div', { class: 'row between' }, h('span', { text: TL[k] || k }), h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': TL[k] || k, 'data-ctl': '', 'data-toggle': k, onclick: (e) => act(d.id, { type: 'toggle', key: k, value: e.currentTarget.getAttribute('aria-checked') !== 'true' }) }))));
    }
    toggles.querySelectorAll('[data-toggle]').forEach((b) => b.setAttribute('aria-checked', String(p.type === 'toggle' && p.key === b.dataset.toggle ? p.value : !!st.toggles[b.dataset.toggle])));
  } };
}

function lightBody(d, body, el) {
  const power = d.caps.power ? powerSwitch(d, (on) => act(d.id, { type: 'power', on })) : null;
  let slider = null, pct = null, dragging = false;
  if (d.caps.level) {
    pct = h('output', { text: '' });
    slider = h('input', { type: 'range', min: d.caps.level.min, max: d.caps.level.max, step: 1, 'aria-label': 'Brightness', 'data-slider': '',
      oninput: () => { dragging = true; pct.textContent = `${slider.value}${d.caps.level.unit}`; },
      // Only the released value is sent. Changes made while a command is in flight collapse into the last one.
      onchange: () => { dragging = false; act(d.id, { type: 'brightness', value: Number(slider.value) }); } });
  }
  let sw = null, picker = null, cur = null;
  if (d.caps.color) {
    cur = h('span', { class: 'current' });
    picker = h('input', { type: 'color', 'aria-label': 'Custom color', value: '#ff8800', 'data-ctl': '', onchange: () => act(d.id, { type: 'color', ...hexToHs(picker.value) }) });
    sw = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Color' }, SWATCHES.map(([name, hue, sat]) => { const b = h('button', { class: 'swatch', type: 'button', 'aria-label': name, 'data-ctl': '', 'data-h': hue, 'data-s': sat, onclick: () => act(d.id, { type: 'color', hue, saturation: sat }) }); b.style.setProperty('--c', hsToCss(hue, sat)); return b; }), picker);
  }
  const curText = h('span', {});
  let warm = null, warmDrag = false;
  if (d.caps.colorTemp) warm = h('input', { type: 'range', class: 'warm', min: d.caps.colorTemp.min, max: d.caps.colorTemp.max, step: d.caps.colorTemp.unit === 'K' ? 50 : 1, 'aria-label': 'White tone, warm to cool', oninput: () => { warmDrag = true; }, onchange: () => { warmDrag = false; act(d.id, { type: 'colorTemp', value: Number(warm.value) }); } });
  const ex = extrasPane(d);
  const fill = () => { const r = d.caps.level; slider.style.setProperty('--fill', `${((slider.value - r.min) / (r.max - r.min)) * 100}%`); };
  if (slider) slider.addEventListener('input', fill);
  body.append(...[slider && h('div', { class: 'dimmer' }, h('div', { class: 'dimmer-top' }, h('span', { text: 'Brightness' }), pct), slider),
    warm && h('div', {}, h('p', { class: 'label', text: 'White tone' }), warm),
    sw && h('div', {}, h('p', { class: 'label' }, cur, curText), sw), ex.box].filter(Boolean));
  return { power, update(dev) {
    const st = dev.state, p = S.busy.get(d.id)?.action || {};
    if (power) { power.setAttribute('aria-checked', String(p.type === 'power' ? p.on : !!st.power)); power.dataset.pending = String(p.type === 'power'); }
    if (slider) {
      slider.disabled = dev.state.online === false; // stays usable while a change is confirming
      const q = S.queued.get(d.id)?.get('brightness');
      const shown = q ? q.value : p.type === 'brightness' ? p.value : st.level;
      if (!dragging && document.activeElement !== slider && shown != null) slider.value = shown;
      if (!dragging && shown != null) pct.textContent = `${document.activeElement === slider ? slider.value : shown}${d.caps.level.unit}`;
      fill(); slider.dataset.pending = String(p.type === 'brightness');
    }
    ex.update(dev, p);
    if (warm) { warm.disabled = dev.state.online === false; const v = p.type === 'colorTemp' ? p.value : st.colorTemp; if (!warmDrag && document.activeElement !== warm && v != null) warm.value = v; }
    const gh = p.type === 'color' ? p.hue : st.hue, gs = p.type === 'color' ? p.saturation : st.saturation;
    el.style.setProperty('--glow', gh != null ? hsToCss(gh, gs) : 'hsl(42 90% 70%)');
    if (sw) {
      const hue = p.type === 'color' ? p.hue : st.hue, sat = p.type === 'color' ? p.saturation : st.saturation;
      if (hue != null) { cur.style.background = `color-mix(in oklab, ${hsToCss(hue, sat)} 60%, #e4dbd2)`; curText.textContent = `Color: ${colorName(hue, sat)}`; } else { cur.style.background = '#fff4dc'; curText.textContent = 'White light'; }
      sw.querySelectorAll('.swatch').forEach((b) => pressed(b, hue != null && Math.abs(Number(b.dataset.h) - hue) <= 2 && Math.abs(Number(b.dataset.s) - sat) <= 5, p.type === 'color' && Number(b.dataset.h) === p.hue && Number(b.dataset.s) === p.saturation));
    }
  } };
}

const washLeft = (st) => (st.machineState !== 'run' ? null : st.minutesLeft != null ? st.minutesLeft : st.completionTime ? Math.max(0, Math.round((Date.parse(st.completionTime) - Date.now()) / 60000)) : null);
function washerBody(d, body) {
  const drumText = h('b', {}), drumSub = h('span', {});
  const drum = h('div', { class: 'drum' }, h('div', { class: 'drum-water', 'aria-hidden': 'true' }), h('div', { class: 'drum-text' }, drumText, drumSub));
  const facts = h('div', { class: 'facts' });
  const note = h('p', { class: 'quiet' });
  const approve = async (title, text, action) => { if (await confirmDialog(title, text, 'Approve')) act(d.id, { ...action, approved: true }); };
  const power = d.caps.power ? powerSwitch(d, (on) => approve(on ? 'Switch the washer on?' : 'Switch the washer off?', 'This changes the real appliance. It does not start a cycle.', { type: 'power', on })) : null;
  const mk = (label, value, text) => h('button', { class: 'btn small ghost', type: 'button', text: label, 'data-ctl': '', 'data-cycle': value, onclick: () => approve(`${label} the cycle?`, text, { type: 'cycle', value }) });
  const cycle = d.caps.cycle ? h('div', { class: 'row' }, mk('Start', 'run', 'The washer starts the selected program now.'), d.caps.pause === false ? null : mk('Pause', 'pause', 'The running program pauses.'), mk('Stop', 'stop', 'The running program is cancelled.')) : null;
  body.append(...[h('div', { class: 'wash' }, drum, facts), cycle, note].filter(Boolean));
  const L = { run: 'Running', pause: 'Paused', stop: 'Idle' };
  return { power, update(dev) {
    const st = dev.state, p = S.busy.get(d.id)?.action || {};
    if (power) { power.setAttribute('aria-checked', String(p.type === 'power' ? p.on : !!st.power)); power.dataset.pending = String(p.type === 'power'); }
    const left = washLeft(st);
    drumText.textContent = left != null ? `${left} min` : L[st.machineState] || 'Unknown'; drumSub.textContent = left != null ? 'left' : '';
    const rows = [[L[st.machineState] || st.machineState, 'Status'], [st.phase && st.phase !== 'none' && st.phase !== L[st.machineState] ? st.phase : null, 'Cycle phase'], [st.program, 'Program']].filter(([v]) => v != null);
    facts.replaceChildren(...rows.map(([v, l]) => h('div', { class: 'fact' }, h('b', { text: String(v) }), h('span', { text: l }))));
    if (cycle) {
      const remote = st.remoteEnabled === true;
      cycle.querySelectorAll('[data-cycle]').forEach((b) => { const v = b.dataset.cycle; b.hidden = (v === 'run' && st.machineState === 'run') || (v !== 'run' && st.machineState === 'stop') || (v === 'pause' && st.machineState === 'pause'); if (!remote) b.disabled = true; });
      note.textContent = remote ? 'Every action here asks for approval first.' : `Remote control is off. Turn on ${d.provider === 'smartthings' ? 'Smart Control' : 'remote start'} on the machine to use these buttons.`;
    } else note.textContent = '';
  } };
}
function applianceBody(d, body) {
  const flip = async (on) => { if (d.caps.risky && !(await confirmDialog(`Switch ${d.name} ${on ? 'on' : 'off'}?`, 'This changes the real appliance now.', 'Approve'))) return; act(d.id, { type: 'power', on, ...(d.caps.risky ? { approved: true } : {}) }); };
  const power = d.caps.power ? powerSwitch(d, flip) : null;
  const facts = h('div', { class: 'facts' }), ex = extrasPane(d);
  body.append(facts, ex.box);
  if (!power && !(d.caps.extras || []).length) body.append(h('p', { class: 'quiet', text: 'This device can only be viewed.' }));
  return { power, update(dev) {
    const p = S.busy.get(d.id)?.action || {};
    if (power) power.setAttribute('aria-checked', String(p.type === 'power' ? p.on : !!dev.state.power));
    facts.replaceChildren(...factsRow(Object.values(dev.state.sensors || {}))); facts.hidden = !facts.children.length; ex.update(dev, p);
  } };
}

/* ---------- commands ---------- */
async function act(id, action) {
  if (S.busy.has(id)) { // the newest choice of each kind is sent as soon as the running one is answered
    if (!quick(S.devices.get(id))) return;
    const q = S.queued.get(id) || new Map(); q.delete(action.type + (action.key || '')); q.set(action.type + (action.key || ''), action); S.queued.set(id, q);
    Object.assign(S.busy.get(id), { action }, action.type === 'mode' ? { mode: action.value } : {}); return renderDevice(S.devices.get(id));
  }
  const t0 = performance.now();
  S.busy.set(id, { action, mode: action.type === 'mode' ? action.value : null }); S.msgs.delete(id);
  renderDevice(S.devices.get(id)); // pending state is on screen before the request leaves
  perf('tapFeedbackMs', performance.now() - t0);
  let r;
  try { r = await api('POST', `/api/devices/${id}/action`, { action, assume: S.sent.get(id)?.assume, quick: quick(S.devices.get(id)), by: ME }); } catch { r = { data: { status: 'network', reason: 'No connection. Nothing was confirmed.' } }; }
  perf('commandRoundTripMs', performance.now() - t0);
  const res = r.data;
  S.busy.delete(id);
  if (res.status === 'sent' || res.status === 'hold') { follow(id, action, res); if (res.device) setDevice(res.device); renderDevice(S.devices.get(id)); return drain(id); }
  if (res.device) setDevice(res.device);
  const retry = () => act(id, action);
  const name = S.devices.get(id)?.name || 'device';
  const M = {
    confirmed: res.notes?.length ? { text: res.notes.join(' '), info: true } : null,
    unconfirmed: { text: res.reason, retry }, unknown: { text: res.reason }, offline: { text: res.reason },
    rate_limited: { text: `${res.reason} Try again in ${Math.ceil((res.retryAfterMs || 30000) / 1000)} s.` },
    busy: { text: res.reason }, rejected: { text: res.reason }, approval_required: { text: res.reason },
    reauth: { text: `${res.reason || 'Sign-in expired.'} Open Connections & settings to reconnect.` }, network: { text: res.reason, retry },
  };
  const m = Object.hasOwn(M, res.status) ? M[res.status] : { text: res.reason || res.error || `The ${name} did not accept the change.` };
  if (m) S.msgs.set(id, { ...m, key: String(Date.now()) }); else S.msgs.delete(id);
  if (S.devices.has(id)) renderDevice(S.devices.get(id));
  if (res.status === 'confirmed') { S.lastOk = Date.now(); touchUpdated(); saveCache(); }
  // A device that answers late is picked up by these follow-up reads. The command itself is never resent.
  if (res.status === 'unconfirmed' || res.status === 'unknown') for (const ms of [6000, 15000, 30000]) setTimeout(() => refreshOne(id), ms);
  drain(id);
}
function drain(id) {
  const q = S.queued.get(id); if (!q) return;
  const [k, next] = q.entries().next().value; q.delete(k); if (!q.size) S.queued.delete(id);
  act(id, next);
}
// Follows a change that the provider reports late. The card already shows it, marked "Sent", and stays usable.
async function follow(id, action, res, watching = false) {
  const e = S.sent.get(id) || { expect: {}, assume: {}, v: 0 }, first = !S.sent.has(id);
  const want = Object.fromEntries(Object.entries(res.expect).map(([k, v]) => [k, [v, res.tolerance]]));
  if ('Workmode' in res.expect) { delete e.assume.speed; e.expect = Object.fromEntries(Object.entries(e.expect).filter(([k]) => k !== 'Workmode' && k !== 'Fanspeed')); e.next = null; } // a new mode replaces earlier modes and speeds
  if (['level', 'hue', 'colorTemp'].some((k) => k in res.expect) && e.assume.power === false) { delete e.expect.power; delete e.assume.power; } // setting a light can switch it on
  if (e.next?.type === action.type) e.next = null;
  Object.assign(e, { v: e.v + 1, last: action, n: 0, slow: res.slow, waitMs: res.waitMs, until: Date.now() + res.waitMs, assume: { ...e.assume, ...res.assume, toggles: { ...e.assume.toggles, ...res.assume.toggles }, extras: { ...e.assume.extras, ...res.assume.extras } } });
  if (res.status === 'hold') { e.next = action; if (res.assume.mode) e.expect = { ...e.expect, ...e.lastMode }; } else { Object.assign(e.expect, want); if (res.assume.mode) e.lastMode = want; }
  e.watching = watching; S.sent.set(id, e); if (!first) return;
  let ok = false;
  for (;;) {
    await new Promise((y) => setTimeout(y, e.slow ? Math.min(8000, e.waitMs / 4) : [600, 900, 1500, 2500][e.n++] || 5000)); // fast clouds are asked soon, within Samsung's limit
    if (!S.devices.has(id)) return S.sent.delete(id);
    if (S.sent.get(id) !== e) return; // another screen saw the report
    if (document.hidden || S.busy.has(id) || (e.watching && Date.now() < e.until - 5000)) continue; // the screen that made the change does the asking
    const v = e.v;
    try { const r = await api('POST', `/api/devices/${id}/refresh`, { expect: e.expect }); if (r.ok) { setDevice(r.data.device); ok = r.data.matched && v === e.v && !S.busy.has(id); } } catch { /* tried again */ }
    if (ok || Date.now() >= e.until) break; // a phone that was locked still asks once before it gives up
  }
  if (S.sent.get(id) !== e) return;
  S.sent.delete(id);
  if (ok) { S.lastOk = Date.now(); touchUpdated(); saveCache(); if (e.next && !e.watching) return act(id, e.next); }
  else if (!e.watching) S.msgs.set(id, { text: e.next ? `The last change was not sent, because ${S.devices.get(id).name} has not reported the earlier one. The card shows the last confirmed value.` : `The command was sent, but ${S.devices.get(id).name} has not reported the change. The card shows the last confirmed value.`, retry: () => act(id, e.last), key: String(Date.now()) });
  renderDevice(S.devices.get(id));
}
/* ---------- live updates between screens ---------- */
const ME = crypto.randomUUID?.() || String(Math.random()); // marks this screen's own changes
let sock = null, sockTry = 0, sockTimer, beat, heard = 0;
function goLive() {
  if (sock || document.hidden || !S.me?.live) return;
  const ws = sock = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/live`); let opened = false;
  ws.onopen = async () => {
    opened = true; heard = Date.now(); clearInterval(beat);
    beat = setInterval(() => { if (Date.now() - heard > 50000) return ws.close(); ws.send('ping'); }, 20000);
    if (sockTry) reload(); sockTry = 0; // changes missed while away
  };
  ws.onmessage = (m) => { heard = Date.now(); if (m.data === 'pong') return; let x; try { x = JSON.parse(m.data); } catch { return; } heardChange(x); };
  ws.onclose = (e) => { if (sock !== ws) return; sock = null; clearInterval(beat); if (e.code === 4001) return location.reload(); clearTimeout(sockTimer); sockTry++; if (opened || sockTry < 6) sockTimer = setTimeout(goLive, Math.min(30000, 1000 * 2 ** Math.min(sockTry, 5))); };
}
function stopLive() { clearTimeout(sockTimer); clearInterval(beat); const ws = sock; sock = null; ws?.close(); }
async function reload() { try { const r = await api('GET', '/api/devices'); if (r.ok) for (const d of r.data.devices) setDevice(d); } catch { /* the regular check follows */ } }
function heardChange(x) {
  if (x.by === ME) return;
  if (x.type === 'reload') return reload();
  if (x.type === 'sent') { if (S.devices.has(x.id) && !S.busy.has(x.id)) { follow(x.id, x.action, x.res, true); renderDevice(S.devices.get(x.id)); } return; }
  if (!x.device) return;
  if (x.type === 'settled') { const e = S.sent.get(x.id); if (e?.watching) S.sent.delete(x.id); }
  setDevice(x.device, { fromServer: x.type !== 'owner' }); S.lastOk = Date.now(); touchUpdated(); saveCache();
}
async function refreshOne(id, maxAgeMs) {
  if (S.busy.has(id) || document.hidden || !S.devices.has(id)) return;
  try { const r = await api('POST', `/api/devices/${id}/refresh`, maxAgeMs ? { maxAgeMs } : undefined); if (r.ok && !S.busy.has(id)) { setDevice(r.data.device); S.lastOk = Date.now(); touchUpdated(); } } catch { /* shown as stale */ }
}
async function patchDevice(id, body) { const r = await api('PATCH', `/api/devices/${id}`, body); if (r.ok) { setDevice(r.data.device, { fromServer: false }); saveCache(); } return r; }

/* ---------- camera ---------- */
let activeCam = null;
function cameraBody(d, body, el) {
  const facts = h('p', { class: 'quiet' });
  const holder = h('div', {});
  const play = h('button', { class: 'watch', type: 'button', onclick: () => cam.start() }, h('span', { class: 'watch-ico' }, icon(ICONS.play)), h('span', { class: 'watch-text', text: 'Watch live' }));
  body.append(holder, play, facts);
  let video = null, hls = null, live = null, rtc = null, fresh = false, session = null, timers = [], state = 'idle', restarts = 0, waitUntil = 0, t0 = 0;
  const clear = () => { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; };
  const badge = h('span', { class: 'badge', text: 'Connecting' });
  const overlay = h('div', { class: 'overlay', hidden: true });
  const cam = {
    async start(isRestart = false) {
      if (state === 'connecting' || state === 'live') return; // no duplicate starts
      if (Date.now() < waitUntil) return;
      if (activeCam && activeCam !== cam) activeCam.stop('switch');
      activeCam = cam; if (!isRestart) restarts = 0;
      state = 'connecting'; t0 = performance.now(); S.msgs.delete(d.id);
      video = h('video', { playsinline: true, muted: true, 'aria-label': `${d.name} live video` }); video.muted = true;
      badge.textContent = 'Connecting'; badge.className = 'badge'; overlay.hidden = true;
      const full = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fullscreen', onclick: () => (video.requestFullscreen ? video.requestFullscreen() : video.webkitEnterFullscreen && video.webkitEnterFullscreen()) }, icon(ICONS.full));
      const sound = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sound', 'aria-pressed': 'false', onclick: () => { video.muted = !video.muted; sound.setAttribute('aria-pressed', String(!video.muted)); } }, icon(ICONS.sound));
      const stop = h('button', { class: 'btn small ghost', type: 'button', text: 'Close', onclick: () => cam.stop('user') });
      const player = h('div', { class: 'player' }, video, badge, overlay);
      const media = () => player.querySelector('video, canvas');
      // Zoom works on the picture itself: buttons, wheel, pinch, and dragging or arrow keys to look around.
      const view = { z: 1, x: 0, y: 0 }, fingers = new Map();
      const place = () => { const lim = (view.z - 1) * 50; view.x = Math.max(-lim, Math.min(lim, view.x)); view.y = Math.max(-lim, Math.min(lim, view.y)); const m = media(); if (m) m.style.transform = view.z === 1 ? '' : `translate(${view.x}%, ${view.y}%) scale(${view.z})`; player.style.touchAction = view.z === 1 ? 'pan-y' : 'none'; out.disabled = view.z === 1; zin.disabled = view.z === 6; };
      const zoom = (f) => { view.z = Math.max(1, Math.min(6, view.z * f)); if (view.z < 1.05) view.z = 1; place(); };
      const out = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Zoom out', onclick: () => zoom(1 / 1.5) }, icon('M5 12h14'));
      const zin = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Zoom in', onclick: () => zoom(1.5) }, icon('M5 12h14M12 5v14'));
      const move = (dx, dy) => { const b = player.getBoundingClientRect(); view.x += dx / b.width * 100; view.y += dy / b.height * 100; place(); };
      player.addEventListener('wheel', (e) => { if (e.ctrlKey || view.z > 1) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); } }, { passive: false });
      player.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; fingers.set(e.pointerId, e); if (view.z > 1) player.setPointerCapture(e.pointerId); });
      player.addEventListener('pointermove', (e) => {
        const was = fingers.get(e.pointerId); if (!was) return;
        if (fingers.size === 2) { const o = [...fingers.values()].find((f) => f.pointerId !== e.pointerId), d0 = Math.hypot(was.clientX - o.clientX, was.clientY - o.clientY), d1 = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY); if (d0 > 0) zoom(d1 / d0); } else if (view.z > 1) move(e.clientX - was.clientX, e.clientY - was.clientY);
        fingers.set(e.pointerId, e);
      });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) player.addEventListener(t, (e) => fingers.delete(e.pointerId));
      player.tabIndex = 0; player.setAttribute('role', 'group'); player.setAttribute('aria-label', `${d.name} picture. Zoom in, then use the arrow keys to look around.`);
      player.addEventListener('keydown', (e) => { const k = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key]; if (k && view.z > 1) { e.preventDefault(); move(...k); } });
      // The photo is made in this browser and saved on this device only.
      const photo = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Save photo', onclick: () => {
        const m = media(), w = m?.videoWidth || m?.width, hh = m?.videoHeight || m?.height; if (state !== 'live' || !w) return;
        const c = h('canvas', { width: w, height: hh }); c.getContext('2d').drawImage(m, 0, 0, w, hh);
        c.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: `${d.name} ${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }, 'image/jpeg', 0.92);
      } }, icon('M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'));
      const talk = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Talk through the camera', 'aria-pressed': 'false', hidden: true }, icon('M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4'));
      holder.replaceChildren(player, h('div', { class: 'row cam-tools' }, out, zin, photo, full, sound, talk, stop)); place();
      play.hidden = true; el.dataset.live = 'true'; renderDevice(S.devices.get(d.id));
      const memo = `haven.cam.${d.id}`;
      const goRtc = async (why, mic = null) => { // the browser's own video format, with sound
        if (session) { fetch(`/api/camera-sessions/${session}`, { method: 'DELETE', headers: { 'x-haven': '1' } }).catch(() => {}); session = null; }
        if (live) { live.close(); live = null; }
        clear(); state = 'connecting'; badge.textContent = 'Connecting'; badge.className = 'badge'; sound.hidden = false;
        if (!video) { video = h('video', { playsinline: true, muted: true, 'aria-label': `${d.name} live video` }); video.muted = true; player.querySelector('canvas')?.replaceWith(video); }
        full.onclick = null; const mine = rtc = { mic }; const v = video; place();
        // Watching never uses the microphone. "Talk" asks for it and reconnects with speech allowed, pressing again ends it.
        talk.onclick = async () => {
          if (mine.mic) { talk.setAttribute('aria-pressed', 'false'); cam.stop('talk', true); return cam.start(); }
          let m; try { m = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { S.msgs.set(d.id, { text: 'Talking needs permission to use the microphone.', info: true, key: String(Date.now()) }); return renderDevice(S.devices.get(d.id)); }
          if (rtc !== mine || state !== 'live') return m.getTracks().forEach((t) => t.stop());
          const old = mine; rtc = null; old.pc?.close(); await api('POST', `/api/cameras/${d.id}/webrtc/end`, { id: old.id }).catch(() => {});
          if (state === 'idle') return m.getTracks().forEach((t) => t.stop());
          goRtc('', m);
        };
        const over = (text, result) => { if (rtc !== mine) return; api('POST', `/api/cameras/${d.id}/webrtc/result`, { result }).catch(() => {}); localStorage.setItem(memo, 'rtsp'); mine.mic?.getTracks().forEach((t) => t.stop()); cam.fail([why, text].filter(Boolean).join(' '), true); };
        timers.push(setTimeout(() => { if (state === 'connecting') over('The direct video connection did not start in time.', 'timeout'); }, 30000));
        timers.push(setTimeout(() => cam.stop('limit'), 15 * 60000));
        let seen = null;
        v.addEventListener('timeupdate', () => { if (seen == null) seen = v.currentTime; else if (state === 'connecting' && v.currentTime > seen + 0.3 && v.videoWidth) { state = 'live'; badge.textContent = 'Live'; badge.className = 'badge live'; localStorage.removeItem(memo); if (mine.mic) { talk.setAttribute('aria-pressed', 'true'); v.muted = false; sound.setAttribute('aria-pressed', 'true'); api('POST', `/api/cameras/${d.id}/webrtc/talk`, { id: mine.id, on: true }).catch(() => {}); } api('POST', `/api/cameras/${d.id}/webrtc/result`, { result: 'live' }).catch(() => {}); perf('firstVideoFrameMs', performance.now() - t0); } });
        try {
          const st = await api('POST', `/api/cameras/${d.id}/webrtc/start`, {});
          if (rtc !== mine) return;
          if (!st.ok) return st.status === 429 ? limited(st) : over(st.data.error || 'Video could not be started.', 'failed');
          const pc = mine.pc = new RTCPeerConnection({ iceServers: st.data.iceServers.length ? st.data.iceServers : [{ urls: 'stun:stun.cloudflare.com:3478' }], bundlePolicy: 'max-bundle' });
          mine.id = st.data.id; talk.hidden = !st.data.talk;
          for (const k of /^video/.test(st.data.order) ? ['video', 'audio'] : ['audio', 'video']) if (k === 'video' || st.data.audio) { if (k === 'audio' && mic) pc.addTransceiver(mic.getAudioTracks()[0], { direction: 'sendrecv' }); else pc.addTransceiver(k, { direction: 'recvonly' }); }
          const stream = new MediaStream(); v.srcObject = stream;
          pc.ontrack = (e) => { stream.addTrack(e.track); v.play().catch(() => {}); };
          pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') over('The camera could not be reached directly.', 'failed'); };
          await pc.setLocalDescription(await pc.createOffer());
          await new Promise((ok) => { if (pc.iceGatheringState === 'complete') return ok(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && ok(); setTimeout(ok, 2500); });
          if (rtc !== mine) return;
          const an = await api('POST', `/api/cameras/${d.id}/webrtc/offer`, { id: mine.id, sdp: pc.localDescription.sdp });
          if (rtc !== mine) return;
          if (!an.ok) return an.status === 429 ? limited(an) : over(an.data.reason || an.data.error || 'The camera did not answer.', 'failed');
          await pc.setRemoteDescription({ type: 'answer', sdp: an.data.sdp });
          for (const c of an.data.ice || []) await pc.addIceCandidate(c).catch(() => {});
        } catch { over('Video could not be started.', 'failed'); }
      };
      const limited = (x) => { const ms = x.data.retryAfterMs || 60000; waitUntil = Date.now() + ms; cam.fail(`Samsung allows only a few requests per minute. Wait ${Math.ceil(ms / 1000)} s, then try once.`, false); };
      // The direct picture is tried first. After a failure the next attempt goes through Haven's relay instead.
      if (d.caps.direct && localStorage.getItem(memo) !== 'rtsp') return goRtc('');
      let r; try { r = await api('POST', `/api/cameras/${d.id}/session`, { fresh }); fresh = false; } catch { return cam.fail('No connection.', true); }
      if (state !== 'connecting') return; // closed while the request was in flight
      if (r.status === 429) return limited(r);
      if (r.data.status !== 'ready' && r.data.webrtc) return goRtc('');
      if (r.data.status !== 'ready') return cam.fail(r.data.blocker || r.data.error || 'Live video is not available.', r.data.status !== 'blocked');
      session = r.data.sessionId;
      timers.push(setInterval(() => api('POST', `/api/camera-sessions/${session}/keepalive`).then((k) => { if (k.status === 410) cam.expired(); }).catch(() => {}), 30000));
      timers.push(setTimeout(() => { if (state === 'connecting') cam.fail('No picture arrived within 20 s.', true); }, 20000));
      if (r.data.mode === 'rtsp') {
        const canvas = h('canvas', { role: 'img', 'aria-label': `${d.name} live video` }); video.replaceWith(canvas); video = null; place(); sound.hidden = true;
        // iPhone allows full screen only for its own video player, so the picture fills the page instead.
        full.onclick = () => { if (player.requestFullscreen) player.requestFullscreen().catch(() => player.classList.add('fill')); else player.classList.add('fill'); };
        player.onclick = () => { if (view.z === 1) player.classList.remove('fill'); };
        let mod; try { mod = await import('/live.js'); } catch { return cam.fail('No connection.', true); }
        if (state !== 'connecting') return;
        let shown = 0;
        live = mod.playLive(r.data.live, canvas, {
          onFrame() { if (++shown === 5 && state === 'connecting') { state = 'live'; badge.textContent = 'Live'; badge.className = 'badge live'; perf('firstVideoFrameMs', performance.now() - t0); } },
          onEnd(e) {
            if (state === 'idle') return;
            if (state === 'connecting' && r.data.webrtc) return goRtc('');
            if (e.status === 'unsupported' || e.retry === false) return cam.fail(e.reason, false);
            // The stored camera link may have run out. Ask for a new one, a bounded number of times.
            if (restarts++ < 1) { cam.stop('expired', true); fresh = true; return cam.start(true); }
            cam.fail(e.reason || 'The camera stopped sending video.', true);
          },
        });
        return;
      }
      // "Live" is shown only after the picture has advanced, never on a successful request alone.
      let first = null;
      video.addEventListener('timeupdate', () => {
        if (first == null) first = video.currentTime;
        else if (state === 'connecting' && video.currentTime > first + 0.3) { state = 'live'; badge.textContent = 'Live'; badge.className = 'badge live'; perf('firstVideoFrameMs', performance.now() - t0); }
      });
      video.addEventListener('error', () => cam.expired());
      const tryPlay = () => video.play().catch(() => { overlay.hidden = false; overlay.replaceChildren(h('button', { class: 'btn', type: 'button', text: 'Play', onclick: () => { overlay.hidden = true; video.play().catch(() => {}); } })); });
      if (video.canPlayType('application/vnd.apple.mpegurl') && /iP(hone|ad|od)|Macintosh.*Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)) { video.src = r.data.playlist; tryPlay(); }
      else {
        if (!window.Hls) await new Promise((ok, no) => document.head.append(h('script', { src: '/vendor/hls.light.min.js', onload: ok, onerror: no }))).catch(() => {});
        if (state !== 'connecting') return;
        if (!window.Hls || !window.Hls.isSupported()) return cam.fail('This browser cannot play the stream.', false);
        hls = new window.Hls({ lowLatencyMode: true, xhrSetup: (x) => { x.withCredentials = true; } });
        hls.on(window.Hls.Events.ERROR, (_, data) => { if (data.fatal) (data.response?.code === 429 ? cam.fail('The provider is limiting requests. Try again shortly.', false) : cam.expired()); });
        hls.loadSource(r.data.playlist); hls.attachMedia(video); tryPlay();
      }
    },
    expired() { // the provider link ran out. Start a fresh session a bounded number of times.
      if (state === 'idle') return;
      cam.stop('expired', true);
      if (restarts++ < 2) cam.start(true); else cam.fail('The stream ended and could not be restarted.', true);
    },
    fail(text, canRetry) { cam.stop('error', true); S.msgs.set(d.id, { text, key: String(Date.now()), retry: canRetry ? () => cam.start() : null }); renderDevice(S.devices.get(d.id)); },
    stop(_why, keepMsg) {
      clear(); if (rtc) { const x = rtc; rtc = null; x.mic?.getTracks().forEach((t) => t.stop()); x.pc?.close(); if (video) video.srcObject = null; if (x.id) fetch(`/api/cameras/${d.id}/webrtc/end`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-haven': '1' }, body: JSON.stringify({ id: x.id }), keepalive: true }).catch(() => {}); } if (live) { live.close(); live = null; } if (hls) { hls.destroy(); hls = null; }
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video = null; }
      if (session) { const s = session; session = null; fetch(`/api/camera-sessions/${s}`, { method: 'DELETE', headers: { 'x-haven': '1' }, keepalive: true }).catch(() => {}); }
      state = 'idle'; holder.replaceChildren(); play.hidden = false; el.dataset.live = 'false'; if (activeCam === cam) activeCam = null;
      if (!keepMsg && S.devices.has(d.id)) renderDevice(S.devices.get(d.id));
    },
  };
  return { cam, update(dev) {
    const st = dev.state;
    facts.textContent = [st.motion == null ? null : st.motion ? 'Motion detected' : 'No motion', st.privacy ? 'Privacy mode is on' : null].filter(Boolean).join(' · ') || 'Motion status is not available';
    play.disabled = dev.state.online === false;
  } };
}
const stopCamera = () => { if (activeCam) activeCam.stop('background'); };
addEventListener('pagehide', stopCamera);

/* ---------- loading and refresh ---------- */
function renderHero() {
  const hour = new Date().getHours();
  $('#greeting').textContent = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const devs = [...S.devices.values()].filter((d) => !d.hidden && !d.mergedInto && !d.missing && d.state.online !== false);
  const pms = devs.map((d) => pm25(d.state)).filter((v) => v != null), worst = pms.length ? Math.max(...pms) : null;
  const lights = devs.filter((d) => d.kind === 'light'), on = lights.filter((d) => d.state.power).length;
  const wash = devs.find((d) => d.kind === 'washer' && d.state.machineState === 'run'), left = wash && washLeft(wash.state);
  const motion = devs.filter((d) => d.kind === 'camera' && d.state.motion);
  const pills = [lights.length && (on ? `${on} light${on > 1 ? 's' : ''} on` : 'Lights off'), wash && (left != null ? `Laundry done in ${left} min` : 'Laundry running'), motion.length && 'Motion seen'].filter(Boolean);
  const hero = $('#hero');
  hero.hidden = worst == null && !pills.length;
  hero.replaceChildren(...[worst != null && h('div', { class: 'hero-main' }, h('p', { class: 'hero-kicker', text: 'Indoor air' }), h('p', { class: 'hero-word', text: airWord(worst)[0] }), h('p', { class: 'hero-sub', text: `${worst} µg/m³ PM2.5${pms.length > 1 ? ' in the highest room' : ''}` })), pills.length && h('ul', { class: 'pills' }, pills.map((t) => h('li', { text: t })))].filter(Boolean));
}
function touchUpdated() {
  const el = $('#updated');
  el.textContent = S.lastOk ? `Updated ${new Date(S.lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
}
async function syncProvider(p) {
  try {
    const r = await api('POST', `/api/sync/${p.id}`);
    if (r.ok) { for (const d of r.data.devices) if (!S.busy.has(d.id)) setDevice(d); S.lastOk = Date.now(); touchUpdated(); saveCache(); }
    else if (r.status === 429) setTimeout(() => syncProvider(p), (r.data.retryAfterMs || 30000) + Math.random() * 3000);
    p.error = r.ok ? null : r.data.error;
  } catch { /* offline: cached values stay with their age */ }
}
let lastFull = 0, loop = null;
async function refresh(full = false) {
  if (document.hidden || !S.me) return;
  const linked = S.me.providers.filter((p) => p.connected);
  if (full || Date.now() - lastFull > 10 * 60000) { lastFull = Date.now(); await Promise.all(linked.map(syncProvider)); return; } // providers load independently
  const every = Object.fromEntries(linked.map((p) => [p.id, (p.pollS || 30) * 1000 - 5000]));
  const ids = [...S.cards.keys()].filter((id) => { const d = S.devices.get(id); return d.kind !== 'other' && !(activeCam && d.kind === 'camera') && Date.now() - d.stateAt > (every[d.provider] ?? 25000); });
  let i = 0; await Promise.all([0, 1, 2].map(async () => { while (i < ids.length) await refreshOne(ids[i++], 20000); }));
  for (const d of S.devices.values()) if (S.cards.has(d.id)) S.cards.get(d.id).update(d);
}
function schedule() { clearInterval(loop); loop = setInterval(() => refresh(), 30000); }
document.addEventListener('visibilitychange', () => { if (document.hidden) { stopCamera(); stopLive(); clearInterval(loop); } else { sockTry = 1; goLive(); refresh(Date.now() - lastFull > 120000); schedule(); } });

function renderFilters() {
  const list = FILTERS.filter(([id]) => id !== 'appliance' || [...S.devices.values()].some((d) => d.kind === 'appliance' && !d.hidden));
  $('#filters').replaceChildren(...list.map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(S.filter === id), onclick: () => { S.filter = id; localStorage.setItem('haven.filter', id); renderFilters(); renderAll(); } }, icon(ICONS[id === 'pinned' ? 'pin' : id]), h('span', { text: label }))));
}

/* ---------- settings ---------- */
const sub = (title, build, id) => { const body = h('div', {}); const d = h('details', { class: 'sub', id }, h('summary', { text: title }), body); d.addEventListener('toggle', () => { if (d.open) build(body); }); return d; };
function renderSettings() {
  $('#settings-body').replaceChildren(
    sub('Accounts', connectionsPane, 'set-accounts'), sub('Hidden devices', hiddenPane, 'set-hidden'), sub('ChatGPT access & privacy', assistantPane, 'set-assistant'),
    sub('Appearance', appearancePane, 'set-appearance'), sub('Diagnostics', diagnosticsPane, 'set-diagnostics'), sub('Account & data', accountPane, 'set-account'));
}
const field = (label, input) => h('label', { class: 'field' }, h('span', { text: label }), input);
async function reloadMe() { const r = await api('GET', '/api/me'); if (r.ok) S.me = r.data; }
const secretInput = () => h('input', { type: 'password', autocomplete: 'off', required: true });
const steps = (...t) => h('ol', { class: 'steps' }, t.map((x) => h('li', {}, x)));
const site = (host, path = '') => h('a', { href: `https://${host}${path}`, target: '_blank', rel: 'noopener', text: host });
const LINK_INFO = {
  electrolux: ['Air purifiers', 'Stays linked. Haven renews the sign-in by itself.'],
  tuya: ['Smart Life and Tuya Smart: lights, plugs, feeders and more', 'Stays linked. Tuya’s free trial of "IoT Core" must be extended on its website, about every six months.'],
  lg: ['LG washers, dryers, air care and other ThinQ appliances. LG does not include TVs', 'Stays linked until the token is deleted at LG.'],
  smartthings: ['Samsung washer, and devices linked to SmartThings', ''],
};
const NO_ROUTE = [
  ['TP-Link Tapo', 'Cloud access is for approved TP-Link partners only.'], ['IKEA Home smart', 'The hub can only be controlled from inside the home.'],
  ['Google Home', 'Google offers control to iPhone and Android apps, not to web apps like Haven.'], ['Dreame', 'No official access. Unofficial tools need the Dreame password.'],
  ['Xiaomi Home', 'Official access covers Home Assistant only.'], ['ConnectLife (Hisense)', 'No public access found yet.'],
];
function linkForm(p, submit) {
  const form = (label, vals, ...kids) => h('form', { class: 'list', onsubmit: (e) => { e.preventDefault(); submit(vals(), e.submitter); } }, ...kids, h('button', { class: 'btn', text: label }));
  if (p.id === 'electrolux') {
    const k = secretInput(), a = secretInput(), r = secretInput();
    return form('Link Electrolux', () => ({ apiKey: k.value, accessToken: a.value, refreshToken: r.value }), steps(h('span', {}, 'Open ', site('developer.electrolux.one'), ' and sign in with the Electrolux app account.'), 'Create an API key.', 'Generate an access token and a refresh token.', 'Paste all three here. This is needed once.'), field('API key', k), field('Access token', a), field('Refresh token', r));
  }
  if (p.id === 'tuya') {
    const i = secretInput(), sec = secretInput(), reg = h('select', {}, [['eu', 'Central Europe'], ['weu', 'Western Europe'], ['us', 'Western America'], ['ueus', 'Eastern America'], ['in', 'India'], ['cn', 'China']].map(([v, t]) => h('option', { value: v, text: t })));
    return form('Link Smart Life', () => ({ accessId: i.value, accessSecret: sec.value, region: reg.value }), steps(h('span', {}, 'Create a free account at ', site('platform.tuya.com'), '.'), 'Open Cloud, then create a cloud project of type "Smart Home". Choose the data center for your country, usually Central Europe.', 'In the project, open Devices, then "Link App Account", and scan the QR code with the Smart Life app.', 'Copy the Access ID and Access Secret from the project overview.'), field('Access ID', i), field('Access Secret', sec), field('Data center', reg));
  }
  if (p.id === 'lg') {
    const t = secretInput(), c = h('input', { type: 'text', autocomplete: 'off', maxlength: 2, required: true, value: (navigator.language.split('-')[1] || 'DK').toUpperCase() });
    return form('Link LG ThinQ', () => ({ token: t.value, country: c.value }), steps(h('span', {}, 'Open ', site('connect-pat.lgthinq.com'), ' and sign in with the LG ThinQ account.'), 'Create a token and tick all device permissions.', 'Paste it here with the country of the LG account.'), field('Token', t), field('Country code, for example DK', c));
  }
  const setup = secretInput(), tok = secretInput(); tok.setAttribute('aria-label', 'SmartThings token');
  return h('div', { class: 'list' },
    p.oauth && h('a', { class: 'btn', href: '/oauth/smartthings/start', text: 'Sign in with Samsung' }),
    h('details', { class: 'sub-form' }, h('summary', { text: 'Stay linked permanently (paid by Samsung’s rules)' }), h('form', { class: 'list', onsubmit: async (e) => { e.preventDefault(); const r = await submit(null, e.submitter, () => api('POST', '/api/smartthings/register', { token: setup.value })); if (r?.ok) location.href = r.data.next; } },
      h('p', { class: 'quiet', text: 'Since December 2026 Samsung requires its SmartThings Developer Plan, reported at 4.99 USD per month, for a permanent link. In December 2026 it was sold in nine countries, and Denmark was not one of them.' }),
      steps('Get the Developer Plan on the Samsung account.', h('span', {}, 'Create a token at ', site('account.smartthings.com', '/tokens'), ' with the Apps and Devices permissions.'), 'Paste it here once. Haven uses it to set up the permanent sign-in and does not keep it.'), field('Setup token', setup), h('button', { class: 'btn', text: 'Set up permanent sign-in' }))),
    h('details', { class: 'sub-form' }, h('summary', { text: 'Link with a 24-hour test token' }), h('form', { class: 'list', onsubmit: (e) => { e.preventDefault(); submit({ token: tok.value }, e.submitter); } }, h('p', { class: 'quiet' }, 'Create it at ', site('account.smartthings.com', '/tokens'), ' with the Devices permissions. Samsung ends it after 24 hours.'), field('Token', tok), h('button', { class: 'btn', text: 'Link SmartThings' }))));
}
function connectionsPane(body) {
  const draw = () => body.replaceChildren(S.linkNote ? h('p', { class: 'err', role: 'alert', text: S.linkNote }) : '', ...S.me.providers.map((p) => {
    const err = h('p', { class: 'err', role: 'alert' });
    const [what, stay] = LINK_INFO[p.id] || ['', ''];
    const expired = p.connected && p.status === 'reauth';
    const status = !p.connected ? what : expired ? 'Sign-in expired. Link it again. The devices and their settings are kept.' : `Linked. Last sync ${p.syncedAt ? fmtAge(Date.now() - p.syncedAt) + ' ago' : 'pending'}. ${stay}${p.detail ? ' ' + p.detail : ''}`;
    const submit = async (vals, btn, call) => {
      err.textContent = ''; if (btn) btn.disabled = true;
      try { const r = await (call ? call() : api('POST', `/api/connections/${p.id}`, vals)); if (!r.ok) err.textContent = r.data.error || 'Linking failed.'; else if (r.data.pending) {
        await reloadMe(); draw();
        setTimeout(async () => { const q = S.me?.providers.find((x) => x.id === p.id); if (q?.connected) { await syncProvider(q); await boot(); } }, r.data.retryAfterMs);
      } else if (!call) await boot(); return r; } finally { if (btn) btn.disabled = false; }
    };
    const actions = p.connected ? h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', text: 'Sync now', onclick: async (e) => { e.currentTarget.disabled = true; await syncProvider(p); const why = p.error; await reloadMe(); draw(); if (why) body.prepend(h('p', { class: 'err', role: 'alert', text: why })); } }),
      h('button', { class: 'btn small danger', type: 'button', text: 'Disconnect', onclick: async () => { if (await confirmDialog(`Disconnect ${p.label}?`, 'Haven deletes the stored sign-in and removes these devices from the dashboard. The devices and the provider account are not changed.', 'Disconnect')) { await api('DELETE', `/api/connections/${p.id}`); await boot(); } } })) : null;
    const need = !p.connected || expired;
    return h('div', { class: 'account', 'data-provider': p.id }, h('div', { class: 'row between' }, h('b', { text: p.label }), h('span', { class: 'tag ' + (expired ? 'bad' : p.connected ? 'good' : ''), text: expired ? 'Expired' : p.connected ? 'Linked' : 'Not linked' })), h('p', { class: 'quiet', text: status }), actions,
      need ? h('details', { class: 'link', open: expired }, h('summary', { text: `Link ${p.label}` }), linkForm(p, submit), err) : null);
  }), h('h3', { text: 'Cannot be linked yet' }), h('p', { class: 'quiet', text: 'These brands had no official online access for a private app when checked on 24 December 2026.' }), h('ul', { class: 'noroute' }, NO_ROUTE.map(([n, w]) => h('li', {}, h('b', { text: n }), ` ${w}`))));
  draw();
}
function hiddenPane(body) {
  const devs = [...S.devices.values()].sort((a, b) => a.name.localeCompare(b.name));
  body.replaceChildren(h('p', { class: 'quiet', text: 'Hiding a device only removes its card. The device, its account and any assistant access stay as they are.' }), h('div', { class: 'list' }, devs.map((d) => {
    const others = devs.filter((o) => o.id !== d.id && o.provider !== d.provider && !o.mergedInto);
    const merge = others.length ? h('select', { 'aria-label': `Same device as, for ${d.name}`, onchange: async (e) => { await patchDevice(d.id, { mergedInto: e.target.value || null }); } }, h('option', { value: '', text: 'Separate device' }), others.map((o) => h('option', { value: o.id, text: `Same as ${o.name}`, selected: d.mergedInto === o.id }))) : null;
    return h('div', { class: 'item' }, h('div', {}, h('b', { text: d.name }), h('p', { class: 'quiet', text: `${d.provider}${d.missing ? ' · not found at last sync' : ''}` })), merge,
      h('button', { class: 'btn small ghost', type: 'button', text: d.hidden ? 'Show' : 'Hide', 'aria-label': `${d.hidden ? 'Show' : 'Hide'} ${d.name}`, onclick: async () => { await patchDevice(d.id, { hidden: !d.hidden }); hiddenPane(body); } }));
  })));
}
async function assistantPane(body) {
  const r = await api('GET', '/api/assistant'); const { tokens, shares, endpoint, grants } = r.data;
  const out = h('div', {});
  const devs = [...S.devices.values()].filter((d) => !d.hidden && MAIN_KINDS.includes(d.kind));
  body.replaceChildren(
    h('p', { class: 'quiet', text: 'An assistant sees only the devices selected here. New devices start private. Cameras are never shared.' }),
    h('div', { class: 'list' }, devs.map((d) => {
      if (d.kind === 'camera') return h('div', { class: 'item' }, h('b', { text: d.name }), h('span', { class: 'quiet', text: 'Never shared' }));
      const s = shares.find((x) => x.device_id === d.id); const val = s?.can_write ? 'write' : s?.can_read ? 'read' : 'none';
      return h('div', { class: 'item' }, h('b', { text: d.name }), h('select', { 'aria-label': `Assistant access for ${d.name}`, onchange: (e) => api('PUT', `/api/shares/${d.id}`, { read: e.target.value !== 'none', write: e.target.value === 'write' }) },
        [['none', 'Private'], ['read', 'Can read'], ['write', d.kind === 'washer' || d.caps.risky ? 'Can read (actions need approval here)' : 'Can read and control']].map(([v, t]) => h('option', { value: v, text: t, selected: v === val }))));
    })),
    h('h3', { text: 'Connect ChatGPT' }),
    h('ol', { class: 'steps' }, ...['Open chatgpt.com/plugins in Safari or another web browser.', 'Press the plus button, then "Add custom MCP server".', 'Name it Haven and paste the server address below as Server URL.', 'Choose OAuth, accept the risk notice and press "Create as a plugin".', 'Install the plugin, sign in to Haven when asked and press Allow.', 'In a new chat, type @ and pick Haven.'].map((t) => h('li', { text: t }))),
    h('div', { class: 'row between' }, h('code', { text: endpoint }), h('button', { class: 'btn small ghost', type: 'button', text: 'Copy', onclick: async (e) => { try { await navigator.clipboard.writeText(endpoint); e.target.textContent = 'Copied'; } catch { /* the address can be selected by hand */ } } })),
    h('div', { class: 'list' }, grants.map((g) => h('div', { class: 'item' }, h('div', {}, h('b', { text: g.name }), h('p', { class: 'quiet', text: `Connected ${new Date(g.created_at).toLocaleDateString()}` })), h('button', { class: 'btn small danger', type: 'button', text: 'Disconnect', onclick: async () => { await api('DELETE', `/api/assistant/grants/${g.id}`); assistantPane(body); } })))),
    h('h3', { text: 'Access keys for other assistants' }),
    h('div', { class: 'list' }, tokens.filter((t) => !t.revoked_at).map((t) => h('div', { class: 'item' }, h('div', {}, h('b', { text: t.label }), h('p', { class: 'quiet', text: `Created ${new Date(t.created_at).toLocaleDateString()}` })), h('button', { class: 'btn small danger', type: 'button', text: 'Revoke', onclick: async () => { await api('DELETE', `/api/assistant/tokens/${t.id}`); assistantPane(body); } })))),
    h('button', { class: 'btn small ghost', type: 'button', text: 'Create access key', onclick: async () => { const k = await api('POST', '/api/assistant/tokens', { label: 'Assistant' }); out.replaceChildren(h('div', { class: 'msg info' }, h('p', { text: 'Copy this key now. It is shown once.' }), h('p', {}, h('code', { text: k.data.token })), h('p', {}, 'Server address: ', h('code', { text: endpoint })))); } }), out);
}
function appearancePane(body) {
  body.replaceChildren(field('Theme', h('select', { onchange: async (e) => { document.documentElement.dataset.theme = e.target.value; localStorage.setItem('haven.theme', e.target.value); await api('PUT', '/api/prefs', { theme: e.target.value }); } },
    [['auto', 'Match the phone'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v, text: t, selected: (localStorage.getItem('haven.theme') || 'auto') === v })))));
}
async function diagnosticsPane(body) {
  body.replaceChildren(h('p', { class: 'quiet', text: 'Loading' }));
  const { data } = await api('GET', '/api/diagnostics');
  const cams = [...S.devices.values()].filter((d) => d.kind === 'camera');
  const camOut = h('div', { class: 'list' });
  const rows = (head, list) => h('div', { class: 'scroll-x' }, h('table', {}, h('tr', {}, head.map((t) => h('th', { text: t }))), list.map((r) => h('tr', {}, r.map((c) => h('td', { text: c == null ? '–' : String(c) }))))));
  body.replaceChildren(
    h('h3', { text: 'Devices' }), rows(['Device', 'Source', 'Online', 'Age', 'Last error'], data.devices.map((d) => [d.name, d.provider, d.online == null ? 'unknown' : d.online ? 'yes' : 'no', d.stateAgeS != null ? `${d.stateAgeS} s` : null, d.error])),
    h('h3', { text: 'Camera stream check' }), h('p', { class: 'quiet', text: 'Reports the kind of stream the provider offers. Addresses are never shown.' }),
    h('div', { class: 'row' }, cams.map((c) => h('button', { class: 'btn small ghost', type: 'button', text: `Check ${c.name}`, onclick: async () => { const r = await api('GET', `/api/cameras/${c.id}/inspect`); const d = r.data; camOut.prepend(h('div', { class: 'msg info' }, h('p', { text: `${c.name}: ${r.ok ? (d.playable ? 'Playable in Haven.' : d.blocker) : d.error}` }), r.ok ? h('p', { class: 'quiet', text: d.routes.map((x) => `${x.route}: ${x.protocol}${x.privateOnly == null ? '' : x.privateOnly ? ', home network only' : ', public address'}${x.expiresInS != null ? `, expires in ${x.expiresInS} s` : ''}`).join(' · ') }) : null)); } }))), camOut,
    h('h3', { text: 'Measured on this phone' }), rows(['Measure', 'Value'], Object.entries(S.timings).map(([k, v]) => [k, `${v} ms`])),
    h('h3', { text: 'Recent actions' }), rows(['Time', 'By', 'Action', 'Result'], data.recent.map((a) => [new Date(a.at).toLocaleTimeString(), a.actor, a.action, a.result])));
}
function accountPane(body) {
  body.replaceChildren(h('p', { class: 'quiet', text: S.me.email }), h('div', { class: 'row' },
    h('a', { class: 'btn small ghost', href: '/api/export', download: 'haven-preferences.json', text: 'Export preferences' }),
    h('button', { class: 'btn small ghost', type: 'button', text: 'Sign out', onclick: async () => { await api('POST', '/api/logout'); localStorage.removeItem(CACHE_KEY); location.reload(); } }),
    h('button', { class: 'btn small danger', type: 'button', text: 'Delete account', onclick: async () => { if (await confirmDialog('Delete this Haven account?', 'All stored sign-ins, preferences and access keys are erased. Devices and provider accounts are not changed.', 'Delete')) { await api('DELETE', '/api/account'); localStorage.clear(); location.reload(); } } })));
}

/* ---------- sign-in ---------- */
function showAuth() {
  S.me = null; $('#open-settings').hidden = true; $('#greeting').textContent = 'Welcome home'; $('#home').hidden = true; const a = $('#auth'); a.hidden = false; localStorage.removeItem(CACHE_KEY);
  const form = (mode) => {
    const email = h('input', { type: 'email', autocomplete: 'username', required: true }), pw = h('input', { type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', required: true, minlength: 10 });
    const code = h('input', { type: 'password', autocomplete: 'off', required: true }), err = h('p', { class: 'err', role: 'alert' });
    a.replaceChildren(h('form', { onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; const r = await api('POST', `/api/${mode}`, { email: email.value, password: pw.value, setupCode: code.value }); if (r.ok) { a.hidden = true; boot(); } else err.textContent = r.data.error || 'That did not work.'; } },
      h('h2', { text: mode === 'login' ? 'Sign in' : 'Create an account' }), field('Email', email), field('Password', pw), mode === 'signup' ? field('Setup code', code) : null, err, h('button', { class: 'btn', text: mode === 'login' ? 'Sign in' : 'Create account' })),
    h('button', { class: 'btn ghost', type: 'button', text: mode === 'login' ? 'First time here? Create an account' : 'Back to sign in', onclick: () => form(mode === 'login' ? 'signup' : 'login') }));
  };
  form('login');
}

async function boot() {
  const t0 = performance.now();
  document.documentElement.dataset.theme = localStorage.getItem('haven.theme') || 'auto';
  renderFilters();
  // Paint the last known home screen first. Fresh values replace it as each provider answers.
  if (!S.devices.size) { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c) { for (const d of c.devices) S.devices.set(d.id, d); S.lastOk = c.at; $('#home').hidden = false; renderAll(); touchUpdated(); perf('cachedHomeMs', performance.now() - t0); } } catch { /* ignore a damaged cache */ } }
  let me; try { me = await api('GET', '/api/me'); } catch { return; }
  if (!me.ok) return;
  S.me = me.data; $('#auth').hidden = true; $('#home').hidden = false; $('#open-settings').hidden = false; $('#demo').hidden = !S.me.demo;
  if (S.me.prefs.theme) { document.documentElement.dataset.theme = S.me.prefs.theme; localStorage.setItem('haven.theme', S.me.prefs.theme); }
  renderSettings();
  const list = await api('GET', '/api/devices');
  if (list.ok) { const ids = new Set(list.data.devices.map((d) => d.id)); for (const id of [...S.devices.keys()]) if (!ids.has(id)) S.devices.delete(id); for (const d of list.data.devices) S.devices.set(d.id, d); renderAll(); perf('firstServerStateMs', performance.now() - t0); }
  const link = new URLSearchParams(location.search).get('link');
  if (link) { history.replaceState(null, '', '/'); S.linkNote = link === 'failed' ? 'Samsung sign-in did not finish. Open Haven in Safari and try again.' : null; if (S.linkNote) { $('#settings').open = true; $('#set-accounts').open = true; } }
  goLive(); await refresh(true); schedule();
  perf('freshStateMs', performance.now() - t0);
}
$('#open-settings').append(icon(ICONS.gear));
$('#open-settings').addEventListener('click', () => { const d = $('#settings'); d.open = true; d.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); $('#settings summary').focus({ preventScroll: true }); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
  // An open tab finds a new version by itself: when it comes back into view and every 5 minutes. Never during live video or a pending change.
  const look = () => { if (!document.hidden && !activeCam && !S.busy.size && !S.sent.size) reg.update().catch(() => {}); };
  document.addEventListener('visibilitychange', look); setInterval(look, 300000);
}).catch(() => {});
boot();
