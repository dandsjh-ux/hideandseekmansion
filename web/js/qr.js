// A small QR code maker (version 3, error level L, up to 53 characters). Enough for a web address on the local network.
export function qr(text) {
  const S = 29, data = [...new TextEncoder().encode(text)]; if (data.length > 53) return null; const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(v >> i & 1); };
  put(4, 4); put(data.length, 8); data.forEach(b => put(b, 8)); put(0, Math.min(4, 440 - bits.length)); while (bits.length % 8) bits.push(0); const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2)); for (let p = 0; cw.length < 55; p++) cw.push(p % 2 ? 17 : 236);
  const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = a << 1 ^ (a & 128 ? 285 : 0); } return r; };
  let gen = [1], root = 1; for (let i = 0; i < 15; i++) { const n = Array(gen.length + 1).fill(0); gen.forEach((c, j) => { n[j] ^= c; n[j + 1] ^= mul(c, root); }); gen = n; root = mul(root, 2); }
  const rem = Array(15).fill(0); for (const b of cw) { const f = b ^ rem.shift(); rem.push(0); for (let i = 0; i < 15; i++) rem[i] ^= mul(gen[i + 1], f); }
  const m = Array.from({ length: S }, () => Array(S).fill(null)), set = (x, y, v) => { if (x >= 0 && y >= 0 && x < S && y < S) m[y][x] = v ? 1 : 0; };
  for (const [cx, cy] of [[3, 3], [S - 4, 3], [3, S - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(22 + x, 22 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  for (let i = 8; i < S - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const fmt = 0b111011111000100, F = i => fmt >> i & 1;                                    // level L, mask 0
  for (let i = 0; i <= 5; i++) set(8, i, F(i)); set(8, 7, F(6)); set(8, 8, F(7)); set(7, 8, F(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, F(i));
  for (let i = 0; i < 8; i++) set(S - 1 - i, 8, F(i)); for (let i = 8; i < 15; i++) set(8, S - 15 + i, F(i)); set(8, S - 8, 1);
  const all = [...cw, ...rem].flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(i => b >> i & 1)); let k = 0;
  for (let r = S - 1; r >= 1; r -= 2) { if (r === 6) r = 5; for (let v = 0; v < S; v++) for (let j = 0; j < 2; j++) { const x = r - j, y = (r + 1 & 2) === 0 ? S - 1 - v : v; if (m[y][x] === null) m[y][x] = (all[k++] || 0) ^ ((x + y) % 2 === 0 ? 1 : 0); } }
  let d = ''; m.forEach((row, y) => row.forEach((v, x) => { if (v) d += `M${x + 3} ${y + 3}h1v1h-1z`; }));
  return `<svg viewBox="0 0 ${S + 6} ${S + 6}" shape-rendering="crispEdges" role="img" aria-label="Code to join"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
