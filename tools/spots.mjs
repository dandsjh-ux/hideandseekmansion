// Checks every hiding place: can it be reached on foot, is the standing point free, and pictures of the approach and of the view out.
// node tools/spots.mjs <outDir> [id,id,...]
import { launch, open, shot, problems } from './lib.mjs';
const [out, ids] = process.argv.slice(2), b = await launch({ defaultViewport: { width: 640, height: 360 } }), p = await open(b, { host: true });
const res = await p.evaluate(async () => { const m = __app, P = m.player, spots = __game.spots, bad = [], g3 = P.ground(3, 31, .5), q = [[3, g3, 31]], key = (x, y, z) => Math.round(x * 5) + ',' + Math.round(y) + ',' + Math.round(z * 5), seen = new Map([[key(...q[0]), 1]]); let n = 0;
  while (q.length && n < 260000) { const [x, y, z] = q.pop(); n++; for (const [dx, dz] of [[.2, 0], [-.2, 0], [0, .2], [0, -.2]]) { const X = x + dx, Z = z + dz, g = P.ground(X, Z, y); if (g < y - .6 || P.hit(X, Z, g) || P.hit(x + dx / 2, z + dz / 2, Math.max(y, g))) continue; const k = key(X, g, Z); if (seen.has(k)) continue; seen.set(k, 1); q.push([X, g, Z]); } }
  const pts = [...seen.keys()].map(k => k.split(',').map(Number)).map(c => [c[0] / 5, c[1], c[2] / 5]);
  for (const s of spots) { const [x, y, z] = s.at, e = []; if (P.hit(x, z, y)) e.push('stands inside something'); if (Math.abs(P.ground(x, z, y + .3) - y) > .2) e.push('floor at ' + P.ground(x, z, y + .3).toFixed(2)); let d = 99; for (const c of pts) if (Math.abs(c[1] - y) < .8) d = Math.min(d, Math.hypot(c[0] - x, c[2] - z)); if (d > .3) e.push('nearest walkable ' + d.toFixed(2)); if (Math.hypot(s.eye[0] - x, s.eye[2] - z) > 1.9) e.push('eye far ' + Math.hypot(s.eye[0] - x, s.eye[2] - z).toFixed(2)); if (e.length) bad.push(s.id + ': ' + e.join(', ')); }
  return { cells: n, bad }; });
console.log(JSON.stringify(res, null, 1));
const list = await p.evaluate(() => { document.body.className = 'ready'; document.querySelectorAll('#hud,#load,#front').forEach(e => e.style.display = 'none'); __app.frame = () => { }; return __game.spots.map(s => s.id); });
for (const id of ids ? ids.split(',') : list) for (const k of ['a', 'b']) {
  await p.evaluate((id, k) => { const m = __app, s = __game.spots.find(s => s.id === id); let l = document.querySelector('#tt'); if (!l) { l = document.createElement('div'); l.id = 'tt'; l.style = 'position:fixed;left:0;bottom:0;background:#000;color:#fff;font:16px sans-serif;padding:2px 8px;z-index:99'; document.body.append(l); }
    if (k === 'a') { const dx = s.eye[0] - s.at[0], dz = s.eye[2] - s.at[2], L = Math.hypot(dx, dz) || 1, y = Math.atan2(-dx, -dz) * 180 / Math.PI; m.look(s.at[0], s.at[1], s.at[2], y, -18); l.textContent = id + ' | ' + s.p + ' ' + s.n; }
    else { m.hideView(s); l.textContent = id + ' | view out'; }
    for (let i = 0; i < 2; i++) { m.player.enabled = false; m.tick(1 / 60); m.draw(); } }, id, k); await shot(p, out, id + '-' + k); }
await b.close(); console.log([...new Set(problems)].join('\n') || 'no page errors');
