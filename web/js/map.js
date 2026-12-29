import { ROOMS, STAIR } from './plan.js';
// The floor plan: every room with its name, and an arrow for you.
const NS = 'http://www.w3.org/2000/svg', el = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t) e.textContent = t; return e; };
const OUT = [['Swimming pool', -13, 9, -21, -13.5, 'water'], ['Sports court', 21, 43, -19, 19, 'court'], ['Driveway', -14.2, -5.6, 8.6, 32.5, 'drive'], ['Garden', -33, -20, -10, 24, 'none'], ['Front path', -.4, 2.4, 9, 32.5, 'drive']];
const SPLIT = { 'Laundry and pantry': ['Laundry', 'and pantry'], 'Master bedroom': ['Master', 'bedroom'], 'Master bathroom': ['Master', 'bathroom'], 'Bedroom two': ['Bedroom', 'two'], 'Bedroom three': ['Bedroom', 'three'], 'Bedroom four': ['Bedroom', 'four'], 'Guest bedroom': ['Guest', 'bedroom'], 'Guest bathroom': ['Guest', 'bathroom'], 'Family bathroom': ['Family', 'bathroom'], 'Shower room': ['Shower', 'room'], 'Powder room': ['Powder', 'room'], 'Garden balcony': ['Garden', 'balcony'], 'Roof terrace': ['Roof', 'terrace'], 'Family dining room': ['Family', 'dining room'], 'Formal dining room': ['Formal', 'dining room'], 'Side hall': ['Side', 'hall'], 'Front path': ['Front', 'path'] };
export function drawMap(svg, floor) {                              // floor 3 is the garden, with the house as one block
  svg.replaceChildren(); const wide = floor === 3; svg.setAttribute('viewBox', wide ? '-34 -24 80 58' : '-18.6 -8.8 37.2 17.6'); const fs = wide ? 1.7 : .74;
  const label = (n, x0, x1, z0, z1) => { const w = SPLIT[n] || [n], cy = (z0 + z1) / 2; w.forEach((t, i) => svg.append(el('text', { x: (x0 + x1) / 2, y: cy + (i - (w.length - 1) / 2) * fs * 1.15, 'font-size': fs * (x1 - x0 < 5 && !wide ? .9 : 1) }, t))); };
  if (wide) for (const [n, a, b, c, d, k] of OUT) { svg.append(el('rect', { x: a, y: c, width: b - a, height: d - c, class: k })); if (n !== 'Front path') label(n, a, b, c, d); }
  if (wide) svg.append(el('rect', { x: -18, y: -8, width: 36, height: 16, class: 'room' }));
  else for (const r of Object.values(ROOMS)) { if (r.f !== floor) continue; svg.append(el('rect', { x: r.x0, y: r.z0, width: r.x1 - r.x0, height: r.z1 - r.z0, class: r.outdoor ? 'open' : 'room' })); }
  if (wide) svg.append(el('text', { x: 0, y: .4, 'font-size': 2 }, 'The house'));
  else for (const r of Object.values(ROOMS)) if (r.f === floor) label(r.name, /landing|hall$/i.test(r.name) && r.x0 === -5.5 ? -1.9 : r.x0, r.x1, r.z0, r.z1);
  if (!wide) { const s = STAIR; for (let i = 0; i < 8; i++) svg.append(el('line', { x1: s.xW0, x2: s.xE1, y1: s.z0 + i * .44, y2: s.z0 + i * .44, class: 'step' })); svg.append(el('text', { x: (s.xW0 + s.xE1) / 2, y: s.z1 + .55, 'font-size': fs * .85 }, 'Stairs')); }
  svg.append(el('g', { id: 'mapdots' }));
}
export function dots(svg, list) { const g = svg.querySelector('#mapdots'); if (!g) return; const k = +svg.getAttribute('viewBox').split(' ')[2] / 37;
  g.replaceChildren(...list.map(p => { const q = el('g', { transform: `translate(${p.x} ${p.z})`, class: p.c }); q.append(el('path', { d: 'M0 -.75 L.5 .55 L0 .28 L-.5 .55Z', transform: `rotate(${-p.yaw * 180 / Math.PI}) scale(${k})` })); if (p.n) q.append(el('text', { x: 0, y: 1.3 * k, 'font-size': .66 * k }, p.n)); return q; })); }
