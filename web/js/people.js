import * as THREE from '../vendor/three.module.min.js';
import { mergeGeometries } from '../vendor/addons/utils/BufferGeometryUtils.js';
// The other players. Low-poly people about 1.6 m tall that walk, with a name over their heads.
const SHIRTS = ['#2f7fb8', '#3f9b62', '#8a5bb0', '#c9518a', '#2aa3a3', '#d9d4c8', '#4d5fc4', '#7f9a35', '#b56a48', '#5c7480'], SKIN = ['#f1c9a5', '#d9a277', '#b97b52', '#8a5636', '#5f3b26'], HAIR = ['#17120f', '#2b1d14', '#4b3020', '#111215', '#6b4a2b'];
const mats = new Map(), mat = (c, r = .75) => { const k = c + r; if (!mats.has(k)) mats.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: r })); return mats.get(k); };
const geos = {}; function shapes() {
  if (geos.torso) return geos; const g = (geo, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => { geo.scale(sx, sy, sz); geo.translate(x, y, z); return geo; };
  geos.torso = mergeGeometries([g(new THREE.CapsuleGeometry(.17, .3, 5, 14), 0, 1.02, 0, 1.12, 1, .78)]);
  geos.head = mergeGeometries([g(new THREE.SphereGeometry(.135, 20, 14), 0, 1.47, 0, .94, 1.08, 1), g(new THREE.CylinderGeometry(.055, .06, .12, 10), 0, 1.31, 0), g(new THREE.SphereGeometry(.022, 8, 6), 0, 1.455, -.138)]);
  geos.eyes = mergeGeometries([-1, 1].map(s => g(new THREE.SphereGeometry(.0165, 8, 6), s * .048, 1.49, -.122)));
  geos.hair = mergeGeometries([g(new THREE.SphereGeometry(.146, 20, 10, 0, Math.PI * 2, 0, Math.PI * .47), 0, 1.485, .018, .97, 1.08, 1)]);
  geos.bun = g(new THREE.SphereGeometry(.07, 12, 8), 0, 1.58, .13);
  geos.brim = g(new THREE.CylinderGeometry(.13, .15, .018, 18, 1, false, Math.PI / 2, Math.PI), 0, 1.535, -.09, 1, 1, 1);
  geos.leg = mergeGeometries([g(new THREE.CapsuleGeometry(.075, .56, 4, 10), 0, -.37, 0)]); geos.shoe = g(new THREE.BoxGeometry(.12, .075, .24), 0, -.735, -.04);
  geos.arm = g(new THREE.CapsuleGeometry(.05, .4, 4, 10), 0, -.22, 0); geos.hand = g(new THREE.SphereGeometry(.055, 10, 8), 0, -.49, 0);
  geos.shadow = new THREE.CircleGeometry(.34, 20).rotateX(-Math.PI / 2); return geos;
}
function tag(name, seeker) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), F = '600 42px "Segoe UI",system-ui,sans-serif'; g.font = F; const w = Math.ceil(g.measureText(name).width) + 44; c.width = w; c.height = 64;
  g.font = F; g.fillStyle = seeker ? '#ffb95e' : 'rgba(20,21,23,.82)'; g.beginPath(); g.roundRect ? g.roundRect(0, 4, w, 56, 10) : g.rect(0, 4, w, 56); g.fill(); g.fillStyle = seeker ? '#17181b' : '#f4f2ee'; g.textBaseline = 'middle'; g.fillText(name, 22, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, toneMapped: false, depthWrite: false })); s.scale.set(w / 64 * .2, .2, 1); s.position.y = 1.86; s.renderOrder = 5; return s;
}
class Person {
  constructor(id, name) { this.id = id; this.name = name; this.pos = new THREE.Vector3(); this.to = new THREE.Vector3(); this.yaw = this.toYaw = 0; this.pitch = this.toPitch = 0; this.spot = null; this.seeker = null; this.v = 0; this.walk = 0; this.fresh = true; this.g = new THREE.Group(); this.step = 0; }
  dress(seeker) {
    if (this.seeker === seeker) return; this.seeker = seeker; this.g.clear(); const G = shapes(), i = this.id, add = (geo, m, to = this.g) => { const o = new THREE.Mesh(geo, m); to.add(o); return o; };
    const shirt = mat(seeker ? '#f09a2a' : SHIRTS[i % SHIRTS.length]), skin = mat(SKIN[i * 3 % 5], .6), hair = mat(HAIR[i * 7 % 5], .85), pants = mat(seeker ? '#23262c' : ['#2b3140', '#3a3a3e', '#4a4238', '#25323a'][i % 4]);
    add(G.torso, shirt); add(G.head, skin); add(G.eyes, mat('#101010', .3));
    if (seeker) { add(G.hair, shirt); add(G.brim, shirt); } else { add(G.hair, hair); if (i % 2) add(G.bun, hair); }
    const limb = (x, y, a, am, b, bm) => { const p = new THREE.Group(); p.position.set(x, y, 0); add(a, am, p); add(b, bm, p); this.g.add(p); return p; };
    this.legs = [-1, 1].map(s => limb(s * .09, .78, G.leg, pants, G.shoe, mat('#ececea', .6))); this.arms = [-1, 1].map(s => limb(s * .235, 1.2, G.arm, shirt, G.hand, skin));
    this.arms.forEach((a, k) => a.rotation.z = (k ? 1 : -1) * .12);
    const sh = add(G.shadow, new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .3, depthWrite: false })); sh.position.y = .012; this.g.add(this.tag = tag(this.name, seeker)); this.tagW = this.tag.scale.x;
  }
}
export class Crowd {
  constructor(scene) { this.scene = scene; this.list = []; this.onStep = null; this.up = new THREE.Vector3(); }
  get(id) { return this.list.find(p => p.id === id); }
  // rows from the host program: [id, x, y, z, yaw, pitch, seeker, spot index]
  sync(rows, names, spots, me) {
    const seen = new Set(); for (const r of rows) { if (r[0] === me) continue; seen.add(r[0]); let p = this.get(r[0]); if (!p) { p = new Person(r[0], names.get(r[0]) || '?'); this.list.push(p); this.scene.add(p.g); }
      p.dress(!!r[6]); p.spot = r[7] >= 0 ? spots[r[7]] : null; p.to.set(r[1], r[2], r[3]); p.toYaw = r[4]; p.toPitch = r[5]; if (p.fresh || p.pos.distanceTo(p.to) > 5) { p.pos.copy(p.to); p.yaw = p.toYaw; p.fresh = false; } }
    for (let i = this.list.length - 1; i >= 0; i--) if (!seen.has(this.list[i].id)) { this.scene.remove(this.list[i].g); this.list.splice(i, 1); }
  }
  clear() { this.sync([], new Map(), [], -1); }
  near(p, d) { return this.list.filter(o => !o.spot && Math.abs(o.pos.y - p.y) < 2.5 && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < d).map(o => o.pos); }
  step(dt) { const k = Math.min(1, dt * 11);
    for (const p of this.list) { const ox = p.pos.x, oz = p.pos.z; p.pos.lerp(p.to, k); const d = Math.atan2(Math.sin(p.toYaw - p.yaw), Math.cos(p.toYaw - p.yaw)); p.yaw += d * k; p.pitch += (p.toPitch - p.pitch) * k;
      const v = Math.hypot(p.pos.x - ox, p.pos.z - oz) / Math.max(dt, .001); p.v += (v - p.v) * Math.min(1, dt * 9); const w = p.walk; p.walk += p.v * dt * 2.6; const s = Math.sin(p.walk) * Math.min(1, p.v / 2.4);
      p.legs[0].rotation.x = s * .75; p.legs[1].rotation.x = -s * .75; p.arms[0].rotation.x = -s * .7; p.arms[1].rotation.x = s * .7;
      p.g.position.copy(p.pos); p.g.position.y += Math.abs(Math.cos(p.walk)) * .035 * Math.min(1, p.v / 2); p.g.rotation.y = p.yaw; if (p.v > .8 && Math.floor(w / Math.PI) !== Math.floor(p.walk / Math.PI)) this.onStep?.(p); } }
  hideFrom(who, eye) { for (const p of this.list) { const d = p.pos.distanceTo(eye); p.g.visible = p !== who && !p.spot && d < 60; if (p.tag) { const k = Math.max(.35, Math.min(1.7, d / 5)); p.tag.scale.set(p.tagW * k, .2 * k, 1); p.tag.position.y = 1.72 + .14 * k; } } }
}
