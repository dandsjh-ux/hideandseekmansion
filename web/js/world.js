import * as THREE from '../vendor/three.module.min.js';
import { EffectComposer } from '../vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/addons/postprocessing/OutputPass.js';
import { Reflector } from '../vendor/addons/objects/Reflector.js';
import { U, loadGI, mixGI, roomLight } from './gi.js';
import { Kit } from './kit.js';
import { makeMaterials } from './materials.js';
import { MODES, SUN_DIR } from './modes.js';
import { ROOMS, roomAt, floorY } from './plan.js';
import { Crowd } from './people.js';
import { Player } from './player.js';
import { buildCity } from './city.js';

// The house and everything drawn in it. The rules live in the host program; game.js connects the two.
export async function createWorld(ui) {
const Q = new URLSearchParams(location.search), testing = Q.has('test');
const canvas = document.getElementById('c');
const touch = matchMedia('(pointer: coarse)').matches;
let quality = Q.get('q') || localStorage.hs_quality || (touch ? 'low' : 'high'); const low = () => quality === 'low';
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.autoClear = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene(), cityScene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(66, 1, .07, 420), cityCam = new THREE.PerspectiveCamera(66, 1, 4, 24000);
const M = makeMaterials(), kit = new Kit(M);
const env = { skyCube: { value: null }, time: { value: 0 }, mode: 'dusk', night: { value: 0 } };

// ---------- architectural glass: sky reflection by Fresnel, slight tint, no transmission pass
function glassMat(tint, body) {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { sky: env.skyCube, k: { value: 1 }, body: { value: body }, tint: { value: new THREE.Color(tint) } },
    vertexShader: `varying vec3 wp, wn;
      void main(){ vec4 p = modelMatrix * vec4(position,1.); wp = p.xyz; wn = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * p; }`,
    fragmentShader: `uniform samplerCube sky; uniform float k, body; uniform vec3 tint; varying vec3 wp, wn;
      void main(){ vec3 v = normalize(wp - cameraPosition), n = normalize(wn); if (dot(v, n) > 0.) n = -n;
        float f = .045 + .955 * pow(1. - max(dot(-v, n), 0.), 5.); f = min(f * 1.6, 1.) * k;
        vec3 r = reflect(v, n); vec3 c = min(texture(sky, vec3(-r.x, r.y, r.z)).rgb, vec3(6.));
        float a = 1. - (1. - f) * (1. - body);
        gl_FragColor = vec4(c * f + tint * body, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  m.name = 'glass'; m.userData.noShadow = true; return m;
}
M.glass = glassMat('#0c1416', .06); M.glassSmoke = glassMat('#08090a', .55);

// ---------- light: one sun with a frozen shadow map; everything else is the baked volume
const sun = new THREE.DirectionalLight(0xffffff, 1); sun.position.set(...SUN_DIR).multiplyScalar(90); sun.castShadow = true;
sun.shadow.mapSize.set(touch ? 2048 : 4096, touch ? 2048 : 4096); Object.assign(sun.shadow.camera, { left: -46, right: 46, top: 40, bottom: -40, near: 5, far: 190 });
sun.shadow.bias = -.0004; sun.shadow.normalBias = .035; scene.add(sun, sun.target);

const crowd = new Crowd(scene, M);
const ctx = { crowd: crowd.list, THREE, kit, M, ROOMS, floorY, env, scene, cityScene, touch, MODES };
const city = buildCity(cityScene, ctx);

const parts = ['shell', 'grounds', 'floor1', 'floor2', 'floor3'], errors = [];
for (const p of parts) {
  ui.progress(p);
  await new Promise(r => setTimeout(r, 0));
  try { kit.zone(p); (await import(`./${p}.js`)).build(ctx); } catch (e) { errors.push(p + ': ' + e.message); console.error('[' + p + ']', e); kit._st.length = 1; }
}
const statics = kit.finish(scene);

// ---------- mirrors: live only while you are in the room
const mirrors = kit.mirrors.map(m => {
  const dull = new THREE.Mesh(new THREE.PlaneGeometry(m.w, m.h), M.mirrorDark); const live = new Reflector(new THREE.PlaneGeometry(m.w, m.h), { textureWidth: 1024, textureHeight: Math.min(1024, 1024 * m.h / m.w | 0) || 512, clipBias: .002, multisample: 2 });
  for (const o of [dull, live]) { o.position.copy(m.p); o.rotation.y = m.ry; scene.add(o); }
  const f = live.onBeforeRender; live.onBeforeRender = (r, s, c) => { const b = s.background; s.background = env.skyCube.value; const ac = r.autoClear; r.autoClear = true; f.call(live, r, s, c); r.autoClear = ac; s.background = b; };
  live.visible = false; return { ...m, dull, live };
});

// outdoor zones keep the sky as their reflection whatever room you are in
const outdoorMats = new Map();
scene.traverse(o => { if (!o.isMesh || !String(o.userData.zone || o.parent?.userData.zone || '').startsWith('out') || !o.material.isMeshStandardMaterial) return;
  if (!outdoorMats.has(o.material)) { const c = o.material.clone(); c.name = o.material.name; c.userData = { ...o.material.userData, src: o.material }; if (o.material.userData.uniforms) c.userData.uniforms = o.material.userData.uniforms; outdoorMats.set(o.material, c); }
  o.material = outdoorMats.get(o.material); });

ui.progress('light');
const hasGI = true;

// ---------- environment captures
const pmrem = new THREE.PMREMGenerator(renderer);
const skyRT = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
const skyCam = new THREE.CubeCamera(4, 24000, skyRT); skyCam.position.set(0, 4, -14); env.skyCube.value = skyRT.texture;
const roomRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }); const roomCam = new THREE.CubeCamera(.1, 300, roomRT);
let skyEnv = null, probes = {}, curRoom, modeName;

function probeFor(room) {
  if (probes[room]) return probes[room];
  const r = ROOMS[room], y = floorY(r.f), pos = new THREE.Vector3((r.x0 + r.x1) / 2, y + 1.7, (r.z0 + r.z1) / 2);
  if (room === 'foyer' || room === 'landing' || room === 'topstair') pos.set(1, y + 1.7, room === 'landing' ? 1.5 : 4.5);
  const pb = U.pbOn.value; U.pbOn.value = 0; const bg = scene.background; scene.background = env.skyCube.value; const ac = renderer.autoClear; renderer.autoClear = true;
  const e = scene.environment; scene.environment = skyEnv.texture; M.glass.uniforms.k.value = 0;
  mirrors.forEach(m => { m.live.visible = false; m.dull.visible = true; });
  roomCam.position.copy(pos); roomCam.update(renderer, scene);
  renderer.autoClear = ac; scene.background = bg; scene.environment = e; U.pbOn.value = pb;
  const rt = pmrem.fromCubemap(roomRT.texture);
  const top = room === 'foyer' ? 7.6 : y + 3.6;
  return probes[room] = { rt, pos, min: new THREE.Vector3(r.x0, y, r.z0), max: new THREE.Vector3(r.x1, top, r.z1) };
}
function enterRoom(room) {
  if (room === curRoom) return; curRoom = room;
  const r = room && ROOMS[room], indoors = r && !r.outdoor; cull(room, null);
  outside.forEach(o => o.renderOrder = indoors ? 1 : 0);          // indoors, draw the garden last: the walls already cover most of it
  if (indoors) { const p = probeFor(room); scene.environment = p.rt.texture; U.pbOn.value = 1; U.pbMin.value.copy(p.min); U.pbMax.value.copy(p.max); U.pbPos.value.copy(p.pos); }
  else { scene.environment = skyEnv.texture; U.pbOn.value = 0; }
  M.glass.uniforms.k.value = M.glassSmoke.uniforms.k.value = indoors ? .12 : 1;
  mirrors.forEach(m => { const on = m.room === room && !low(); m.live.visible = on; m.dull.visible = !on; });
  target.adapt = r && hasGI ? Math.max(indoors ? .6 : 1, Math.min(indoors ? 3 : 1.7, Math.pow((modeName === 'day' ? 2.7 : 1.9) / Math.max(.05, roomLight(r.x0, r.x1, floorY(r.f), floorY(r.f) + 3.6, r.z0, r.z1)), .6))) : 1; 
}
// ---------- hide rooms that cannot be seen from where you stand
const SHUT = ['garage', 'pantry', 'powder', 'dressing', 'ensuite', 'famBath', 'bath2', 'guestBath', 'master', 'bed2', 'bed3', 'bed4', 'guest', 'gym'];
const BLIND = ['garage', 'powder', 'dressing', 'ensuite', 'famBath', 'bath2', 'guestBath'];   // no clear window to the outside
const STAIRS = ['foyer', 'landing', 'topstair'], zoneObjs = {};
scene.traverse(o => { const z = o.userData.zone; if (z && (ROOMS[z] || z === 'out:balcony' || z === 'out:roofdeck')) (zoneObjs[z] ||= []).push(o); });
const nearRoom = (r, p) => Math.abs(p.y - floorY(r.f)) < 2.5 && Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.z0 - p.z, 0, p.z - r.z1)) < 3.2;
function cull(room, feet, all) {
  const near2 = feet ? crowd.near(feet, 14) : [];
  const cur = ROOMS[room], inside = cur && !cur.outdoor, c = cam.position, light = low() && !inside;
  for (const z in zoneObjs) { const k = z.replace('out:', ''), r = ROOMS[k]; let v = true;
    if (!all && k !== room && !(feet && nearRoom(r, feet)) && !(feet && near2.some(q => nearRoom(r, q)))) {
      if (inside) { v = r.f === cur.f && !SHUT.includes(k);
        if (!v && STAIRS.includes(room)) v = STAIRS.includes(k) || k === 'corridor' || k === 'lounge';
        if (!v && ['corridor', 'lounge', 'family', 'sidehall'].includes(room)) v = STAIRS.includes(k); }
      else if (BLIND.includes(k)) v = false;
      else if (light && ((r.f && c.y < 3.5 && !STAIRS.includes(k)) || Math.hypot(Math.max(r.x0 - c.x, 0, c.x - r.x1), Math.max(r.z0 - c.z, 0, c.z - r.z1)) > 20)) v = false;   // tablets: only the rooms you can really look into
      else if (c.z > 8.5 && /^bed|^guest$/.test(k)) v = false;
      else if (c.z > 8.5 && c.x > -18 && k === 'master') v = false; }
    for (const o of zoneObjs[z]) o.visible = v; }
}
// Plants are shuffled once, so that a tablet can draw the first part of them and still have some everywhere.
const plants = [], outside = []; let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
scene.traverse(o => { if (!o.isMesh) return; const mt = [o.material].flat()[0]; if (!mt.transparent && (/^out:site/.test(o.name) || (!o.name && /leaf/i.test(mt.name)))) outside.push(o);
  if (o.isInstancedMesh && /leaf/i.test(mt.name) && o.count > 40) { const A = [[o.instanceMatrix.array, 16]]; if (o.instanceColor) A.push([o.instanceColor.array, 3]); for (let i = o.count - 1; i > 0; i--) { const j = rnd() * (i + 1) | 0; for (const [a, n] of A) for (let k = 0; k < n; k++) { const t = a[i * n + k]; a[i * n + k] = a[j * n + k]; a[j * n + k] = t; } } o.instanceMatrix.needsUpdate = true; plants.push([o, o.count]); } });
function applyQuality() {
  const type = low() ? THREE.BasicShadowMap : touch ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap, change = renderer.shadowMap.type !== type; renderer.shadowMap.type = type; plants.forEach(([o, n]) => o.count = low() ? Math.ceil(n * .4) : n);
  if (change) { const s = new Set(); scene.traverse(o => { for (const m of [o.material].flat()) if (m && !s.has(m)) { s.add(m); m.needsUpdate = true; } }); }
}
const target = { adapt: 1 }; let expo = 1;
async function setMode(name) {
  await loadGI(name);
  modeName = env.mode = name; const m = MODES[name];
  env.night.value = m.city;
  sun.color.setRGB(...m.sun); sun.intensity = m.sunI; sun.visible = m.sunI > 0;
  const seen = new Set(); const glow = x => { if (x.userData?.glow && !seen.has(x)) { seen.add(x); x.emissiveIntensity = x.userData.glow * m.glow; } };
  for (const k in M) if (M[k].isMaterial) glow(M[k]); outdoorMats.forEach(glow);
  city.setMode(name, m); city.update(0, env.time.value);
  const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping; const ac = renderer.autoClear; renderer.autoClear = true;
  skyCam.update(renderer, cityScene); renderer.autoClear = ac;
  skyEnv?.dispose(); skyEnv = pmrem.fromCubemap(skyRT.texture); renderer.toneMapping = tm;
  outdoorMats.forEach(c => { c.envMap = skyEnv.texture; c.needsUpdate = true; });
  for (const k in probes) probes[k].rt.dispose(); probes = {};
  mixGI(m);
  outdoorMats.forEach(c => c.envMapIntensity = m.garden || 1);
  // the sun's shadow map is drawn once, with every room present
  cull(null, null, true); renderer.shadowMap.needsUpdate = true; const smallRT = new THREE.WebGLRenderTarget(4, 4); scene.environment = skyEnv.texture; renderer.setRenderTarget(smallRT); renderer.render(scene, cam); renderer.setRenderTarget(null); smallRT.dispose();
  curRoom = undefined; if (low()) cityScene.traverse(o => { o.geometry?.dispose(); });   // the skyline is now one cube picture: free its memory
  kit.updaters.forEach(f => f.onMode?.(name, m));
}

// ---------- post
let composer, bloom;
function setupPost() {
  composer?.dispose(); composer = null; if (quality === 'low') return;
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }); composer = new EffectComposer(renderer, rt);
  const a = new RenderPass(cityScene, cityCam); a.clear = true; const b = new RenderPass(scene, cam); b.clear = false; b.clearDepth = true;
  bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .28, .55, 1.0); composer.addPass(a); composer.addPass(b); composer.addPass(bloom); composer.addPass(new OutputPass());
}
let scale = 1;
function resize() { const w = innerWidth, h = innerHeight, pr = Math.min(devicePixelRatio, low() ? Math.sqrt(1e6 / (w * h)) : 1.5) * scale;   // about one million pixels on tablets
  renderer.setPixelRatio(pr); renderer.setSize(w, h, false); composer?.setPixelRatio(pr); composer?.setSize(w, h); bloom?.resolution?.set(w / 2, h / 2);
  for (const c of [cam, cityCam]) { c.aspect = w / h; c.fov = w < h ? 78 : 66; c.updateProjectionMatrix(); } }
addEventListener('resize', resize); setupPost(); resize();

function draw() {
  cityCam.position.copy(cam.position); cityCam.quaternion.copy(cam.quaternion); if (cityCam.fov !== cam.fov) { cityCam.fov = cam.fov; cityCam.updateProjectionMatrix(); }
  const m = MODES[modeName]; expo += ((m.exposure * target.adapt) - expo) * (testing ? 1 : .05); renderer.toneMappingExposure = expo;
  scene.background = composer ? null : env.skyCube.value;       // tablets see the skyline as a picture
  if (composer) composer.render(); else { renderer.clear(); renderer.render(scene, cam); }
}

// ---------- the camera: walking, hidden behind a slit, watching someone else, or a slow flight round the house
kit.interactives.length = 0;
const player = new Player(cam, kit, canvas); let t = 0, slow = 0, frames = 0, last = 0;
const app = { ctx, player, crowd, setMode, kit, scene, cam, renderer, draw, errors, statics, env, city, cityScene, enterRoom, mirrors, touch, frameMs: 0,
  view: 'fly', hidden: null, watch: null, running: false,                   // view: fly | walk | hide | watch
  get mode() { return modeName; }, get quality() { return quality; },
  async setQuality(q) { quality = q; localStorage.hs_quality = q; scale = 1; applyQuality(); setupPost(); resize(); curRoom = undefined; await setMode(modeName); } };

const D2R = Math.PI / 180, ang = a => Math.atan2(Math.sin(a), Math.cos(a));
app.hideView = s => { app.hidden = s; app.view = 'hide'; player.yaw = s.yaw * D2R; player.pitch = 0; };
function tick(dt) {
  t += dt; env.time.value = t; crowd.step(dt, t); let feet = player.pos, room;
  if (app.view === 'fly') { const a = -.55 + Math.sin(t * .05) * .75, R = 40 + Math.sin(t * .037) * 6;
    cam.position.set(Math.sin(a) * R + 2, 9 + Math.sin(t * .06) * 3.5, Math.cos(a) * R); cam.lookAt(1, 7.5, -8); feet = null; room = null; }
  else if (app.view === 'hide' || (app.view === 'watch' && app.watch?.spot)) { const s = app.view === 'hide' ? app.hidden : app.watch.spot, me = app.view === 'hide';
    if (me) { const c = s.yaw * D2R; player.yaw = c + Math.max(-.62, Math.min(.62, ang(player.yaw - c))); player.pitch = Math.max(-.3, Math.min(.3, player.pitch)); }
    cam.position.set(...s.eye); cam.rotation.set(me ? player.pitch : app.watch.pitch, me ? player.yaw : app.watch.yaw, 0, 'YXZ'); room = ROOMS[s.r] ? s.r : null; feet = spotFeet.set(s.at[0], s.at[1], s.at[2]); }
  else if (app.view === 'watch' && app.watch) { const w = app.watch; feet = w.pos; cam.position.set(w.pos.x, w.pos.y + 1.55, w.pos.z); cam.rotation.set(w.pitch, w.yaw, 0, 'YXZ'); room = roomAt(w.pos.x, w.pos.y + .3, w.pos.z); }
  else { player.step(dt); room = roomAt(cam.position.x, player.pos.y + .3, cam.position.z); }
  crowd.hideFrom(app.view === 'watch' ? app.watch : null, cam.position);
  const at = feet || player.pos; kit.updaters.forEach(f => f(dt, t, { pos: at })); city.update(dt, t);
  if (room !== curRoom || curRoom === undefined) enterRoom(room); cull(room, feet); app.room = room;
}
const spotFeet = new THREE.Vector3(); app.tick = tick; app.cull = cull;
app.frame = now => {
  const raw = (now - last) / 1000; last = now; const dt = Math.min(.05, Math.max(0, raw)); tick(dt); draw();
  // keep it smooth: lower the resolution a little if the device struggles, raise it again when there is room
  if (++frames > 40 && raw < .5) { slow = slow * .96 + raw * .04; app.frameMs = slow * 1000; if (frames % 60 === 0) { if (slow > .030 && scale > .55) { scale -= .1; resize(); } else if (slow < .0175 && scale < 1) { scale = Math.min(1, scale + .05); resize(); } } }
};
// straight line between two people with no wall in the way?
app.clear = (a, b) => { const y = a.y + 1, dx = b.x - a.x, dz = b.z - a.z;
  for (const c of kit.colliders) { if (c[2] > y || c[3] < y + .5) continue; let t0 = 0, t1 = 1, ok = true;
    for (const [o, d, lo, hi] of [[a.x, dx, c[0], c[1]], [a.z, dz, c[4], c[5]]]) { if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) { ok = false; break; } } else { let u = (lo - o) / d, v = (hi - o) / d; if (u > v) [u, v] = [v, u]; t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) { ok = false; break; } } }
    if (ok) return false; }
  return true; };
app.look = (x, y, z, yaw, pitch = 0) => { app.view = 'walk'; player.teleport(x, y, z, yaw * D2R, pitch * D2R); };
applyQuality(); await setMode(ui.time()); tick(0); draw(); return app;
}
