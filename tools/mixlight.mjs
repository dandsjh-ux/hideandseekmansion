// Mixes the mansion's baked light (gi.bin, from the mansionhome project) into one small file per time of day.
// node tools/mixlight.mjs path/to/gi.bin
import fs from 'node:fs'; import * as THREE from '../web/vendor/three.module.min.js'; import { MODES } from '../web/js/modes.js';
const b = fs.readFileSync(process.argv[2]), h = new Uint16Array(b.buffer, b.byteOffset, b.length / 2), N = h.length / 36, F = THREE.DataUtils.toHalfFloat, T = new Float32Array(65536); for (let i = 0; i < 65536; i++) T[i] = THREE.DataUtils.fromHalfFloat(i);
for (const [name, m] of Object.entries(MODES)) { const out = new Uint16Array(N * 12);
  for (let ch = 0; ch < 3; ch++) { const ks = m.sky[ch] * m.skyI, ku = m.sun[ch] * m.sunI, kl = m.lamps;
    for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) { const j = i * 12 + ch * 4 + k; out[(ch * N + i) * 4 + k] = F(Math.max(-60000, Math.min(60000, T[h[j]] * ks + (ku ? T[h[N * 12 + j]] * ku : 0) + T[h[N * 24 + j]] * kl))); } }
  fs.writeFileSync(new URL(`../web/assets/gi-${name}.bin`, import.meta.url), out); }
