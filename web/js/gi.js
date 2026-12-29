import * as THREE from '../vendor/three.module.min.js';
// Baked light volume: an L1 irradiance grid covering the house, plus floor contact-shadow maps.
// Three separate solutions (sky, sun, lamps) are mixed for each time of day, so nothing is recomputed at run time.
export const GRID = { x0:-20, y0:0, z0:-10, nx:80, ny:25, nz:40, s:.5 };
export const AO = { x0:-18, z0:-8, w:720, h:320, n:3 };          // 5 cm texels, one layer per storey
const { nx, ny, nz } = GRID, COUNT = nx * ny * nz;

const mk = () => { const t = new THREE.Data3DTexture(new Uint16Array(COUNT * 4), nx, ny, nz); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
const ao = new THREE.DataArrayTexture(new Uint8Array(4).fill(255), 1, 1, 1); ao.format = THREE.RedFormat; ao.needsUpdate = true; ao.image = { data: new Uint8Array(1).fill(255), width: 1, height: 1, depth: 1 };
export const U = {
  giR: { value: mk() }, giG: { value: mk() }, giB: { value: mk() }, giAO: { value: ao }, giOn: { value: 0 },
  giMin: { value: new THREE.Vector3(GRID.x0, GRID.y0, GRID.z0) }, giSize: { value: new THREE.Vector3(nx * .5, ny * .5, nz * .5) },
  giRef: { value: 1 }, pbMin: { value: new THREE.Vector3() }, pbMax: { value: new THREE.Vector3() }, pbPos: { value: new THREE.Vector3() }, pbOn: { value: 0 },
};

// Patch every MeshStandardMaterial (opt out with userData.noGI)
const compile = function (sh) {
  if (this.userData.noGI) return;
  Object.assign(sh.uniforms, U);
  if (this.userData.uniforms) Object.assign(sh.uniforms, this.userData.uniforms);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGIp;')
    .replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 gp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        gp = instanceMatrix * gp;
      #endif
      vGIp = (modelMatrix * gp).xyz; }`);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
    varying vec3 vGIp;
    uniform mediump sampler3D giR, giG, giB; uniform mediump sampler2DArray giAO;
    uniform vec3 giMin, giSize, pbMin, pbMax, pbPos; uniform float giOn, giRef, pbOn;
    float giIn; vec3 giE;
    void giSample(vec3 wn, vec3 gn) {
      vec3 p = vGIp + gn * .27;
      vec3 e = min(p - giMin, giMin + giSize - p);
      giIn = giOn * smoothstep(0., 1.2, min(e.x, min(e.y + 1.3, e.z)));
      vec3 c = (p - giMin) / giSize; vec4 b = vec4(wn, 1.);
      giE = max(vec3(dot(texture(giR, c), b), dot(texture(giG, c), b), dot(texture(giB, c), b)), vec3(0.));
      if (gn.y > .9) { float f = floor((vGIp.y + .5) / 4.); 
        if (abs(vGIp.y - f * 4.) < .03 && f >= 0. && f < 3.) { vec2 q = vec2((vGIp.x + 18.) / 36., (vGIp.z + 8.) / 16.);
          if (q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) giE *= texture(giAO, vec3(q, f)).r; } }
    }`)
    .replace('#include <opaque_fragment>', 'if (!(dot(outgoingLight, vec3(1.)) >= 0.)) outgoingLight = vec3(0.); outgoingLight = min(outgoingLight, vec3(40.));\n#include <opaque_fragment>')
    .replace('#include <lights_fragment_maps>', `
    #if defined( RE_IndirectDiffuse )
      vec3 giN = inverseTransformDirection(geometryNormal, viewMatrix);
      giSample(giN, normalize(cross(dFdx(vGIp), dFdy(vGIp))));
      #if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
        iblIrradiance += giIn < 1. ? getIBLIrradiance(geometryNormal) * (1. - giIn) : vec3(0.);
      #endif
      iblIrradiance += giE * giIn;
    #endif
    #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular ) && defined( ENVMAP_TYPE_CUBE_UV )
      vec3 rv = reflect(-geometryViewDir, geometryNormal);
      rv = inverseTransformDirection(normalize(mix(rv, geometryNormal, material.roughness * material.roughness)), viewMatrix);
      if (pbOn > .5 && all(greaterThan(vGIp, pbMin - .1)) && all(lessThan(vGIp, pbMax + .1))) {
        vec3 a = (pbMax - vGIp) / rv, b = (pbMin - vGIp) / rv, m = max(a, b);
        rv = vGIp + rv * max(min(m.x, min(m.y, m.z)), 0.) - pbPos;
      }
      vec3 gr = textureCubeUV(envMap, envMapRotation * rv, material.roughness).rgb * envMapIntensity;
      float so = pbOn > .5 ? 1. : mix(1., clamp(dot(giE, vec3(.33)) / giRef, 0., 1.), giIn);
      radiance += gr * so;
    #endif`);
};
THREE.MeshStandardMaterial.prototype.onBeforeCompile = compile;
THREE.MeshStandardMaterial.prototype.customProgramCacheKey = function () { return this.userData.noGI ? 'n' : 'gi'; };

const H2F = new Float32Array(65536); for (let i = 0; i < 65536; i++) H2F[i] = THREE.DataUtils.fromHalfFloat(i);
const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.arrayBuffer(); };
let loaded = null, aoDone = false;
// the light for one time of day, mixed beforehand by tools/mixlight.mjs
export async function loadGI(mode) {
  const [a, b] = await Promise.all([loaded === mode ? null : get(`assets/gi-${mode}.bin`), aoDone ? null : get('assets/ao.bin')]);
  if (a) { const h = new Uint16Array(a); [U.giR, U.giG, U.giB].forEach((u, i) => { u.value.image.data = h.subarray(i * COUNT * 4, (i + 1) * COUNT * 4); u.value.needsUpdate = true; }); loaded = mode; }
  if (b) { const t = new THREE.DataArrayTexture(new Uint8Array(b), AO.w, AO.h, AO.n); t.format = THREE.RedFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; U.giAO.value = t; aoDone = true; }
}
export function mixGI(m) { U.giOn.value = 1; U.giRef.value = Math.max(.05, 3.14 * (m.sky[0] + m.sky[1] + m.sky[2]) / 3 * m.skyI); }

// average light level in a box, used for eye adaptation from room to room
export function roomLight(x0, x1, y0, y1, z0, z1) {
  const d = [U.giR, U.giG, U.giB].map(u => u.value.image.data), g = GRID, c = (v, o, n) => Math.max(0, Math.min(n - 1, Math.floor((v - o) / g.s))); let s = 0, n = 0;
  for (let z = c(z0 + .4, g.z0, nz); z <= c(z1 - .4, g.z0, nz); z++) for (let y = c(y0 + .4, 0, ny); y <= c(y1 - .4, 0, ny); y++) for (let x = c(x0 + .4, g.x0, nx); x <= c(x1 - .4, g.x0, nx); x++) { const i = (x + nx * (y + ny * z)) * 4 + 3; s += H2F[d[0][i]] * .3 + H2F[d[1][i]] * .6 + H2F[d[2][i]] * .1; n++; }
  return n ? s / n : 1;
}
