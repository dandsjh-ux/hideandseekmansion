import { ROOMS, roomAt, outsideName } from './plan.js';
import { sound } from './sound.js';
import { drawMap, dots } from './map.js';
import { qr } from './qr.js';

const $ = s => document.querySelector(s), body = document.body.classList, h = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const touch = matchMedia('(pointer: coarse)').matches; if (touch) body.add('touch');
const store = { get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) { } } };
const HIDER = 3.3, SEEKER = 5.2;                                          // metres a second: a seeker always catches a running hider

// ---------- who am I
const hash = location.hash.match(/host=(\w+)/); if (hash) { store.set('hs_token', hash[1]); history.replaceState(null, '', location.pathname + location.search); }
const token = store.get('hs_token'); let key = store.get('hs_key'), name = store.get('hs_name') || '';
const SP = await (await fetch('spots.json')).json(), spots = SP.spots; let ws, me = null, players = [], cfg = {}, phase = 'lobby', role = 'watch', app = null, building = null, names = new Map(), ended = false, dead = false;
const S = { left: 0, at: 0, next: -1, nextAt: 0, n: 0, hid: null, near: null, busy: 0, heart: 0, tag: 0, sent: 0, watchId: null, last: '' };
const send = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }, cap = s => s[0].toUpperCase() + s.slice(1), mmss = s => `${s / 60 | 0}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const inRoom = r => { const n = roomName(r).toLowerCase(); return n === 'outside' ? n : /^bedroom/.test(n) ? 'in ' + n : (/terrace|balcony|landing/.test(n) ? 'on the ' : 'in the ') + n; };
const roomName = r => r === 'garden' ? 'Outside' : ROOMS[r]?.name || '', area = () => cfg.area, inPlay = s => area() === 'all' || (s.r !== 'garden' && (area() === 'house' || s.at[1] < 1));

function connect() {
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => send({ t: 'hello', name, key, token });
  ws.onmessage = e => { const m = JSON.parse(e.data); on[m.t]?.(m); };
  ws.onclose = () => { if (dead) return; gone('Reconnecting', 'Check that this device is still on the Wi-Fi.'); setTimeout(connect, 1500); };
}
function gone(t, p) { $('#gone').classList.toggle('on', !!t); if (t) { $('#goneh').textContent = t; $('#gonep').textContent = p; } }
let toastT; function toast(t, ms = 2400) { if (!ms) return; const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms); }

// ---------- messages from the host program
const on = {
  welcome(m) { me = m; key = m.key; store.set('hs_key', key); store.set('hs_name', m.name); gone(null); if (app) send({ t: 'ready' }); build(); phase = 'lobby'; show(); },
  full() { dead = true; gone('The game is full', 'Up to 40 players can join.'); }, moved() { dead = true; gone('Opened somewhere else', 'You are now playing in another tab or window.'); },
  kicked() { dead = true; store.set('hs_key', null); gone('The host removed you', 'Reload this page to join again.'); },
  lobby(m) { players = m.players; const time = cfg.time; cfg = m.cfg; names = new Map(players.map(p => [p.id, p.n])); if (cfg.time !== time) setTime(); if (phase === 'lobby' || phase === 'end') show(); },
  addr(m) { const s = m.a.join(); if (s === S.addr) return; S.addr = s; $('#addr').textContent = m.a[0]?.replace('http://', '') || 'No Wi-Fi found'; $('#qr').innerHTML = m.a[0] ? qr(m.a[0]) || '' : ''; $('#addr2').textContent = m.a.length > 1 ? 'Or try: ' + m.a.slice(1, 3).map(a => a.replace('http://', '')).join(', ') : ''; },
  phase(m) {
    phase = m.p; cfg = m.cfg; if (phase === 'lobby' || phase === 'end') { leaveRound(); show(); return; }
    role = m.role; S.left = m.left; S.at = performance.now(); S.hid = null; S.next = -1; clue(null); S.watchId = null; S.pos = m; show(); place();
    if (phase === 'hide') { toast(role === 'hider' ? 'Find a place to hide!' : 'The round has started', role === 'seeker' ? 0 : 3000); sound.go(); }
  },
  seek(m) { phase = 'seek'; S.left = m.left; S.at = performance.now(); body.remove('blind'); sound.go(); toast(role === 'seeker' ? 'Go and find them!' : role === 'hider' ? 'The seekers are coming!' : 'The seekers are looking', 2600); lookMode(); },
  s(m) { S.left = m.left; S.at = performance.now(); S.next = m.nc; S.n = m.n; S.rows = m.a; app?.crowd.sync(m.a, names, spots, me.id); },
  hid(m) { S.hid = spots[m.s]; S.busy = 0; if (app) { app.hideView(S.hid); } $('#slit').className = S.hid.s; lookMode(); sound.door('in'); toast(`You are hiding ${S.hid.p} ${S.hid.n}`, 2600); },
  out() { S.hid = null; S.busy = 0; if (app) { app.view = 'walk'; app.hidden = null; app.player.pitch = 0; } lookMode(); sound.door('out'); if ($('#clue').classList.contains('you')) clue(null); },
  no(m) { S.busy = 0; if (m.why === 'taken') toast('Someone is already hiding here!'); else if (m.why === 'rest') toast(`Find a new place. You can come back here in ${m.sec} seconds.`, 2800); },
  empty(m) { S.busy = performance.now() + 650; toast(`Nobody is ${spots[m.s].p} ${spots[m.s].n}`, 1500); sound.empty(); },
  noise(m) { if (app) sound.door(m.k, ear(m.x, m.y, m.z, 11)); },
  clue(m) { const seek = role !== 'hider'; clue(m.c, m.you ? 'This clue is about you! Move to a new place.' : seek ? 'Clue' : 'The seekers can see this clue', m.you); if (m.you) sound.alarm(); else sound.clue(); if (role === 'seeker' || (me.host && role === 'watch')) setTimeout(() => sound.say(m.c), 700); },
  found(m) {
    const where = m.s >= 0 ? `${spots[m.s].p} ${spots[m.s].n}` : inRoom(m.r); sound.found();
    if (m.id === me.id) { role = m.now; S.hid = null; lookMode(); if (m.now === 'seeker') { toast(`${m.by} found you. Now you are a seeker!`, 3600); if (app) app.view = 'walk'; } else toast(`${m.by} found you ${where}`, 3600); place(true); }
    else toast(m.byid === me.id ? `You found ${m.n} ${where}!` : `${m.by} found ${m.n} ${where}`, 3000);
  },
  end(m) { results(m); },
};

// ---------- building the house
const words = { shell: 'Building the walls', grounds: 'Filling the pool', floor1: 'Setting the tables', floor2: 'Making the beds', floor3: 'Setting up the games', light: 'Switching on the lights' }, order = Object.keys(words);
function build() {
  if (building) return; building = (async () => {
    await new Promise(r => setTimeout(r, 60)); const { createWorld } = await import('./world.js');
    app = window.__app = await createWorld({ time: () => cfg.time || 'day', progress(p) { $('#loadword').textContent = words[p]; $('#bar').style.transform = `scaleX(${(order.indexOf(p) + 1) / 7})`; } });
    app.crowd.onStep = p => sound.step(ear(p.pos.x, p.pos.y, p.pos.z, 13)); await marks(); controls(); body.add('ready'); quality(); send({ t: 'ready' }); if (cfg.time !== app.mode) setTime(); if (phase === 'hide' || phase === 'seek') place(); show(); requestAnimationFrame(loop);
  })().catch(e => { console.error(e); gone('This device cannot show the house', 'Try a newer browser, or another device. ' + e.message); });
}
let timeT; function setTime() { if (!app) return; clearTimeout(timeT); timeT = setTimeout(async () => { if (app.mode !== cfg.time) { await app.setMode(cfg.time); still = 0; } }, 250); }
const ear = (x, y, z, reach) => sound.place(app.cam.position, app.cam.rotation.y, x, y + 1, z, reach);

// a small ring on every place you can use, when you are close to it
let rings = []; async function marks() {
  const T = await import('../vendor/three.module.min.js'), c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = 'rgba(20,21,23,.55)'; g.beginPath(); g.arc(32, 32, 26, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(32, 32, 8, 0, 7); g.fill();
  const m = new T.SpriteMaterial({ map: new T.CanvasTexture(c), toneMapped: false, depthWrite: false });
  rings = spots.map(s => { const o = new T.Sprite(m), a = s.yaw * Math.PI / 180; o.position.set(s.eye[0] - Math.sin(a) * .08, s.eye[1] < s.at[1] + .5 ? s.at[1] + .5 : s.eye[1], s.eye[2] - Math.cos(a) * .08); o.scale.setScalar(.13); o.visible = false; o.renderOrder = 4; app.scene.add(o); return o; });
}

// ---------- the round
const playing = () => phase === 'hide' || phase === 'seek', active = () => playing() && (role === 'hider' || role === 'seeker');
function place(found) {
  if (!app) return; const p = S.pos; if (p && !found) app.player.teleport(p.x, p.y, p.z, p.w, 0); app.player.speed = role === 'seeker' ? SEEKER : HIDER;
  app.view = S.hid ? 'hide' : active() ? 'walk' : 'watch'; app.hidden = S.hid; lookMode();
}
function leaveRound() { S.hid = null; S.rows = null; role = 'watch'; if (app) { app.view = 'fly'; app.watch = null; app.crowd.clear(); app.player.enabled = false; still = 0; } clue(null); map(false); document.exitPointerLock?.(); lookMode(); speechSynthesis?.cancel?.(); }
function lookMode() {
  const p = playing(); body.toggle('hid', !!S.hid && p); body.toggle('blind', p && role === 'seeker' && phase === 'hide'); body.toggle('watching', p && !active()); for (const r of ['hider', 'seeker']) body.toggle(r, p && role === r);
  if (app) app.player.enabled = p && active() && !S.hid && !(role === 'seeker' && phase === 'hide'); grabHint();
}
function clue(t, head = '', you = false) { const e = $('#clue'); e.classList.toggle('on', !!t); if (t) { $('#cluet').textContent = t; $('#clueh').textContent = head; } e.classList.toggle('you', !!you); }
function use() {
  if (!active() || performance.now() < S.busy) return; sound.wake();
  if (S.hid) { S.busy = performance.now() + 500; send({ t: 'leave' }); return; } const s = S.near; if (!s) return;
  S.busy = performance.now() + (role === 'seeker' ? 950 : 500); sendPos(true); send({ t: role === 'seeker' ? 'look' : 'hide', s: spots.indexOf(s) }); if (role === 'seeker') sound.door('in');
}
function sendPos(now) { const t = performance.now(); if (!now && t - S.sent < (S.hid ? 250 : 80)) return; S.sent = t; const p = app.player, r = v => Math.round(v * 100) / 100; send({ t: 'p', x: r(p.pos.x), y: r(p.pos.y), z: r(p.pos.z), w: r(Math.atan2(Math.sin(p.yaw), Math.cos(p.yaw))), p: r(p.pitch), r: app.room || 'garden' }); }
setInterval(() => { if (!playing()) send({ t: 'ping' }); }, 9000);

let still = 0, prev = performance.now(), sec = -1;
function loop(now) {
  requestAnimationFrame(loop); const dt = Math.min(.1, (now - prev) / 1000); prev = now;
  if (!playing()) { if (app.quality === 'low') { if (still++ < 3) app.frame(now); } else app.frame(now); return; }        // tablets rest between rounds
  const ms = Math.max(0, S.left - (now - S.at)), left = Math.ceil(ms / 1000);
  if (left !== sec) { sec = left; $('#time').textContent = mmss(left); $('#bcount').textContent = left; $('#clock').classList.toggle('late', phase === 'seek' && left <= 30); if (left <= 5 && left > 0) sound.tick(); }
  const cnt = phase === 'hide' ? 'Time to hide' : `${S.n} still hiding`; if (S.cnt !== cnt) $('#count').textContent = S.cnt = cnt;
  if (S.next >= 0 && role !== 'hider') $('#next i').style.transform = `scaleX(${Math.max(0, S.next - (now - S.at)) / (cfg.clue * 1000)})`;
  if (body.contains('blind')) { sendPos(); return; }
  if (!active()) watching(); app.frame(now);
  const rn = S.hid ? roomName(S.hid.r) : app.view === 'watch' && !app.watch ? '' : app.room ? ROOMS[app.room].name : (p => outsideName(p.x, p.z))(app.view === 'watch' ? app.watch.pos : app.player.pos); if (S.rn !== rn) $('#room').textContent = S.rn = rn;
  if (active()) { sendPos(); S.hid ? pulse(dt) : reach(now); if (role === 'seeker' && phase === 'seek') touchTag(now); }
  prompt(); if ($('#map').classList.contains('on') && now - (S.mapAt || 0) > 200) { S.mapAt = now; mapDots(); }
}
function reach() {                                                                    // which hiding place is in front of me?
  const p = app.player.pos, c = app.cam.position, yaw = app.player.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw); S.near = null; let best = 1e9;
  spots.forEach((s, i) => { const ok = Math.abs(p.y - s.at[1]) < 1.3 && inPlay(s), d = ok ? Math.hypot(p.x - s.at[0], p.z - s.at[2]) : 99; rings[i].visible = d < 7; if (d < 7) rings[i].scale.setScalar(Math.min(.13, .05 * Math.max(.3, rings[i].position.distanceTo(c))));
    if (d > 1.75) return; const dx = s.eye[0] - c.x, dz = s.eye[2] - c.z, L = Math.hypot(dx, dz) || 1, f = (dx * fx + dz * fz) / L; if (f < .35 && L > .55) return; const q = d + (1 - f) * 1.5; if (q < best) { best = q; S.near = s; } });
}
function pulse(dt) { rings.forEach(r => r.visible = false); let d = 99; const s = S.hid.at; for (const r of S.rows || []) if (r[6] && r[0] !== me.id && Math.abs(r[2] - s[1]) < 2) d = Math.min(d, Math.hypot(r[1] - s[0], r[3] - s[2])); S.heart -= dt; if (d < 9 && S.heart <= 0) { const k = 1 - d / 9; sound.heart(.35 + k * .65); S.heart = 1.15 - k * .6; } }
function touchTag(now) { if (now < S.tag) return; const p = app.player.pos; for (const o of app.crowd.list) if (!o.seeker && !o.spot && Math.abs(o.pos.y - p.y) < 1.1 && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 1.45 && app.clear(p, o.pos)) { S.tag = now + 350; sendPos(true); send({ t: 'tag', id: o.id }); return; } }
function prompt() {
  let t = ''; if (active()) { if (S.hid) t = 'Come out'; else if (S.near) t = `${role === 'seeker' ? 'Look' : 'Hide'} ${S.near.p} ${S.near.n}`; } if (S.last === t) return; S.last = t; $('#prompt').classList.toggle('on', !!t); if (t) $('#ptext').textContent = t;
}
// people who are not playing follow a seeker. Only the host can also follow hiders.
function watching() {
  rings.forEach(r => r.visible = false); const l = app.crowd.list.filter(p => p.seeker || seeAll()); let w = l.find(p => p.id === S.watchId); if (!w) { w = app.crowd.list.find(p => p.seeker) || l[0] || null; S.watchId = w?.id; }
  app.watch = w; app.view = w ? 'watch' : 'fly'; const t = w ? `Watching ${w.name}${w.seeker ? '' : ' (hider)'}` : 'The seekers are waiting'; if (S.wt !== t) $('#wName').textContent = S.wt = t; const hid = !!w?.spot; if (hid) $('#slit').className = w.spot.s; body.toggle('hid', hid);
}
const seeAll = () => me.host && role === 'watch' && S.all;
function cycle(d) { S.all = true; const l = app.crowd.list.filter(p => p.seeker || seeAll()); if (!l.length) return; S.watchId = l[(l.findIndex(p => p.id === S.watchId) + d + l.length) % l.length].id; }

// ---------- floor plan
let floor = 0; function map(o) { const m = $('#map'); m.classList.toggle('on', o); m.inert = !o; $('#bMap').setAttribute('aria-expanded', o); if (o) { document.exitPointerLock?.(); app.player.keys = {}; const v = here(); showFloor(v ? level(v) : 0); } grabHint(); }
const level = p => p.y > 6 ? 2 : p.y > 2 ? 1 : roomAt(p.x, p.y + .3, p.z) ? 0 : 3;                   // 3 is the garden
const here = () => S.hid ? { x: S.hid.at[0], y: S.hid.at[1], z: S.hid.at[2] } : app?.view === 'watch' ? app.watch?.pos : app?.player.pos;
function showFloor(f) { floor = f; drawMap($('#plan'), f); document.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.f === f)); mapDots(); }
function mapDots() { const v = here(), l = []; if (seeAll()) for (const r of S.rows || []) { const s = r[7] >= 0 ? spots[r[7]] : null, x = s ? s.at[0] : r[1], y = s ? s.at[1] : r[2], z = s ? s.at[2] : r[3]; if (level({ x, y, z }) === floor) l.push({ x, z, yaw: r[4], n: names.get(r[0]), c: r[6] ? 'seeker' : 'hider' }); }
  else if (v && level(v) === floor) l.push({ x: v.x, z: v.z, yaw: app.view === 'watch' ? app.watch.yaw : app.player.yaw, n: app.view === 'watch' ? app.watch.name : 'You', c: '' }); dots($('#plan'), l); }

// ---------- mouse, keys and touch
let locked = false; const dom = $('#c'); function grab() { if (touch || !active()) return; try { dom.requestPointerLock()?.catch?.(() => { }); } catch (e) { } }
function grabHint() { body.toggle('wantgrab', !touch && !locked && active() && !body.contains('blind') && !$('#map').classList.contains('on')); }
function controls() {
  document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === dom; grabHint(); });
  addEventListener('mousemove', e => { if (locked) app.player.look(Math.max(-120, Math.min(120, e.movementX)), Math.max(-120, Math.min(120, e.movementY))); });
  addEventListener('keydown', e => { if (e.repeat || e.ctrlKey || e.metaKey || !playing()) return; if (e.code === 'KeyE' || e.code === 'KeyF') use(); if (e.code === 'KeyM' && !body.contains('blind')) map(!$('#map').classList.contains('on')); if (e.code === 'Escape') map(false); if (!active()) { if (e.code === 'ArrowLeft') cycle(-1); if (e.code === 'ArrowRight') cycle(1); } });
  $('#grab').onclick = grab; $('#prompt').onclick = use; $('#bMap').onclick = () => map(!$('#map').classList.contains('on')); $('#closeMap').onclick = () => { map(false); grab(); }; document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => showFloor(+b.dataset.f)); $('#wPrev').onclick = () => cycle(-1); $('#wNext').onclick = () => cycle(1);
  $('#bQual').onclick = async () => { await app.setQuality(app.quality === 'low' ? 'high' : 'low'); quality(); }; $('#bStop').onclick = () => { if (confirm('End this round for everyone?')) send({ t: 'stop' }); };
  // left side of the screen walks, right side looks; each finger is followed on its own
  const ptr = new Map(); let joy = null;
  dom.addEventListener('pointerdown', e => { sound.wake(); if (!playing()) return; map(false); try { dom.setPointerCapture(e.pointerId); } catch (x) { } if (e.pointerType === 'mouse') { if (locked) return use(); grab(); }
    const p = { x: e.clientX, y: e.clientY, joy: e.pointerType !== 'mouse' && e.clientX < innerWidth * .42 && !joy && !S.hid }; ptr.set(e.pointerId, p); if (p.joy) { joy = p; p.ox = p.x; p.oy = p.y; const j = $('#joy'); j.style.left = p.x + 'px'; j.style.top = p.y + 'px'; j.classList.add('on'); } });
  dom.addEventListener('pointermove', e => { const p = ptr.get(e.pointerId); if (!p || locked) return; if (p.joy) { let dx = (e.clientX - p.ox) / 50, dy = (e.clientY - p.oy) / 50; const L = Math.max(1, Math.hypot(dx, dy)); dx /= L; dy /= L; app.player.stick = [dx, dy]; $('#joy i').style.transform = `translate(${dx * 40}px,${dy * 40}px)`; } else if (active()) app.player.look((e.clientX - p.x) * 2, (e.clientY - p.y) * 1.7); p.x = e.clientX; p.y = e.clientY; });
  const up = e => { const p = ptr.get(e.pointerId); if (p?.joy) { joy = null; app.player.stick = [0, 0]; $('#joy').classList.remove('on'); $('#joy i').style.transform = ''; } ptr.delete(e.pointerId); }; dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up);
}
addEventListener('contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }); document.addEventListener('gesturestart', e => e.preventDefault());
addEventListener('resize', () => still = 0); document.addEventListener('visibilitychange', () => { if (app) app.player.keys = {}; });
function quality() { $('#bQual').textContent = app.quality === 'low' ? 'Fast picture' : 'Fine picture'; still = 0; } const snd = () => $('#bSound').textContent = sound.on ? 'Sound on' : 'Sound off'; $('#bSound').onclick = () => { sound.wake(); sound.on = !sound.on; snd(); }; snd();

// ---------- lobby
const HOW = {
  hider: ['Find a good place and hide in it.', 'Clues tell the seekers what kind of place you are in. If a clue is about you, move!', 'Seekers run faster than you. Move when nobody is near.'],
  seeker: ['Wait while everyone hides.', 'Read each clue. Which place in the house is it?', 'Go there and look inside. Touch a running hider to catch them.'],
}, KEYS = touch ? [['Left thumb', 'Walk'], ['Right thumb', 'Look around'], ['Big button', '']] : [['W A S D', 'Walk'], ['Mouse', 'Look around'], ['E', ''], ['M', 'Map with room names']];
function how(el, r) { if (el.dataset.r === r) return; el.dataset.r = r; el.className = 'how'; el.replaceChildren(...HOW[r].map(t => h('p', '', t))); const d = h('dl'); for (const [a, b] of KEYS) d.append(h('dt', '', a), h('dd', '', b || (r === 'hider' ? 'Hide, or come out' : 'Look inside a place'))); el.append(d); }
const CFG = [['hide', 'Time to hide', [[20, '20 seconds'], [30, '30 seconds'], [45, '45 seconds'], [60, '1 minute'], [90, '1 and a half minutes']]], ['round', 'Time to seek', [[120, '2 minutes'], [180, '3 minutes'], [300, '5 minutes'], [480, '8 minutes'], [600, '10 minutes']]], ['clue', 'New clue every', [[15, '15 seconds'], [20, '20 seconds'], [30, '30 seconds'], [45, '45 seconds'], [60, '1 minute']]],
  ['area', 'Hiding places', [['ground', 'Ground floor only'], ['house', 'Whole house'], ['all', 'House and garden']]], ['after', 'When someone is found', [['watch', 'They watch the seekers'], ['seek', 'They become a seeker']]], ['time', 'Time of day', [['day', 'Day'], ['dusk', 'Evening'], ['night', 'Night']]]];
for (const [k, t, o] of CFG) { const l = h('label', '', t), s = h('select'); s.dataset.k = k; for (const [v, x] of o) { const e = h('option', '', x); e.value = v; s.append(e); } s.onchange = () => send({ t: 'set', k, v: typeof o[0][0] === 'number' ? +s.value : s.value }); l.append(s); $('#cfg').append(l); }
function show() {
  const p = playing(); body.toggle('lobby', !p); body.toggle('play', p); body.toggle('noload', !me); body.toggle('host', !!me?.host); $('#join').hidden = !!me; const host = me?.host; $('#bStop').hidden = !host; if (phase !== 'end') ended = false;
  $('#wait').hidden = !me || host || phase === 'end'; $('#host').hidden = !host || phase === 'end'; $('#end').hidden = !me || phase !== 'end'; if (!me || p) return;
  const mine = players.find(x => x.id === me.id); if (!mine) return; $('#again').hidden = !host; $('#endwait').hidden = !!host;
  if (!host) { $('#youare').textContent = `${me.name}, you are ${{ hider: 'a hider', seeker: 'a seeker', watch: 'watching this round' }[mine.role]}.`; $('#waiting').textContent = app ? 'Waiting for the host to start.' : 'Getting the house ready.'; $('#howto').hidden = mine.role === 'watch'; if (mine.role !== 'watch') how($('#howto'), mine.role); how($('#blindhow'), 'seeker'); return; }
  how($('#blindhow'), 'seeker'); document.querySelectorAll('#cfg select').forEach(s => { if (document.activeElement !== s) s.value = cfg[s.dataset.k]; });
  const list = $('#plist'), sig = JSON.stringify(players); if (list.dataset.sig !== sig) { list.dataset.sig = sig; const f = document.activeElement?.dataset?.b; list.replaceChildren(...[...players].sort((a, b) => a.host - b.host).map(q => { const li = h('li'), b = h('b', '', q.host ? 'You (host)' : q.n), sg = h('div', 'seg'); b.append(h('small', '', !q.on ? 'Lost connection' : q.ready ? 'Ready' : 'Loading the house'));
    for (const [r, t] of [['hider', 'Hider'], ['seeker', 'Seeker'], ['watch', 'Watch']]) { const x = h('button', r === 'seeker' ? 's' : '', t); x.dataset.b = q.id + r; x.setAttribute('aria-pressed', q.role === r); x.onclick = () => send({ t: 'role', id: q.id, role: r }); sg.append(x); } li.append(b, sg); if (!q.host) { const x = h('button', 'x', '×'); x.setAttribute('aria-label', 'Remove ' + q.n); x.onclick = () => { if (confirm(`Remove ${q.n}?`)) send({ t: 'kick', id: q.id }); }; li.append(x); } return li; })); if (f) list.querySelector(`[data-b="${f}"]`)?.focus(); }
  const n = r => players.filter(q => q.role === r && q.on).length, slow = players.filter(q => q.on && !q.ready && q.role !== 'watch').length, a = n('hider'), b = n('seeker'); $('#pcount').textContent = `Players (${players.filter(q => !q.host).length})`; $('#pick').disabled = a + b < 2;
  $('#start').disabled = !a || !b || slow > 0; $('#why').textContent = players.length < 2 ? 'Waiting for players to join.' : !b ? 'Choose at least one seeker.' : !a ? 'Choose at least one hider.' : slow ? `${slow} still loading the house.` : `${a} ${a === 1 ? 'hider' : 'hiders'}, ${b} ${b === 1 ? 'seeker' : 'seekers'}.`;
}
$('#pick').onclick = () => send({ t: 'random', n: Math.max(1, Math.round(players.filter(q => q.role !== 'watch' && q.on).length / 6)) }); $('#start').onclick = () => { sound.wake(); send({ t: 'start' }); }; $('#again').onclick = () => send({ t: 'lobby' });
$('#join').onsubmit = e => { e.preventDefault(); sound.wake(); name = $('#name').value.trim(); if (!name) return; if (touch) document.documentElement.requestFullscreen?.().catch(() => { }); try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch (x) { } $('#join button').disabled = true; connect(); };

// ---------- after the round
function results(m) {
  if (ended) return; ended = true; clearTimeout(toastT); $('#toast').classList.remove('on'); const free = m.hiders.filter(x => x.sec < 0); $('#winner').textContent = m.win === 'seekers' ? 'The seekers win!' : m.win === 'hiders' ? 'The hiders win!' : 'The round has ended'; $('#winsub').textContent = m.win === 'seekers' ? 'Everyone was found.' : m.win === 'hiders' ? `${free.map(x => x.n).join(', ')} ${free.length === 1 ? 'was' : 'were'} never found.` : ''; if (m.win !== 'stopped') sound.win();
  $('#ends').replaceChildren(...m.hiders.map(x => { const li = h('li'), r = roomName(x.room); li.append(h('b', '', x.n), h('span', '', x.sec < 0 ? `Not found: ${x.where ? `${x.where} (${r})` : r}` : `${x.how ? cap(x.how) + ` (${r})` : `Caught running (${r})`}, after ${mmss(x.sec)}, by ${x.by}`)); return li; }));
  $('#review').hidden = !m.clues.length; const seen = new Set(); $('#clues').replaceChildren(...m.clues.filter(c => { const k = c.c + c.a + c.r; return !seen.has(k) && seen.add(k); }).map(c => { const li = h('li'), b = h('button', '', c.c); b.onclick = () => li.classList.add('open'); li.append(b, h('span', '', c.a ? `${cap(c.a)} (${roomName(c.r)})` : roomName(c.r))); return li; })); show(); $('#front').scrollTop = 0;
}
$('#name').value = name; if (token || key) connect(); else { show(); if (!touch) $('#name').focus(); }
window.__game = { S, use, spots, send, get role() { return role; }, get phase() { return phase; }, get players() { return players; }, get cfg() { return cfg; } };
