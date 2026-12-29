// Every sound is made here, so there is nothing to download. Sounds from other people are quieter the further away they are.
let ac, out, on = localStorage.hs_sound !== 'off';
export const sound = {
  get on() { return on; }, set on(v) { on = v; localStorage.hs_sound = v ? 'on' : 'off'; if (out) out.gain.value = v ? .8 : 0; if (!v) speechSynthesis?.cancel?.(); },
  wake() { try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); if (!out) { out = ac.createGain(); out.gain.value = on ? .8 : 0; out.connect(ac.destination); } ac.resume?.(); } catch (e) { } },
  // where: {gain, pan} from place()
  tone(f, t = .15, type = 'sine', v = .2, when = 0, to = f, where) { if (!ac || !on) return; const o = ac.createOscillator(), g = ac.createGain(), s = ac.currentTime + when; o.type = type; o.frequency.setValueAtTime(f, s); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), s + t);
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(v * (where?.gain ?? 1), s + .012); g.gain.exponentialRampToValueAtTime(.0004, s + t); o.connect(g); this.send(g, where); o.start(s); o.stop(s + t + .03); },
  noise(t, f, v, when = 0, q = 1, where) { if (!ac || !on) return; const n = ac.sampleRate * t | 0, b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
    const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; fl.type = 'bandpass'; fl.frequency.value = f; fl.Q.value = q; g.gain.value = v * (where?.gain ?? 1); s.connect(fl).connect(g); this.send(g, where); s.start(ac.currentTime + when); },
  send(g, where) { if (where && ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = where.pan; g.connect(p).connect(out); } else g.connect(out); },
  place(from, yaw, x, y, z, reach) { const dx = x - from.x, dz = z - from.z, d = Math.hypot(dx, dz, (y - from.y) * 1.5); return { gain: Math.max(0, 1 - d / reach) ** 1.5, pan: d < .3 ? 0 : Math.max(-1, Math.min(1, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d)) * .8 }; },
  step(w) { if (w.gain > .02) { this.noise(.09, 190, .9, 0, .8, w); this.noise(.04, 900, .12, 0, 1, w); } },
  door(kind, w) { const a = kind === 'in' ? [150, 230] : [230, 150]; this.tone(a[0], .22, 'sawtooth', .035, 0, a[1], w); this.noise(.07, 420, .7, .2, 1, w); },
  heart(k) { this.tone(58, .16, 'sine', .34 * k, 0, 42); this.tone(52, .18, 'sine', .26 * k, .2, 38); },
  clue() { [523, 659, 784].forEach((f, i) => this.tone(f, .5, 'triangle', .13, i * .12)); },
  alarm() { [880, 660, 880, 660].forEach((f, i) => this.tone(f, .16, 'square', .05, i * .15)); },
  found() { [392, 523, 659, 1046].forEach((f, i) => this.tone(f, .28, 'triangle', .17, i * .09)); }, empty() { this.tone(220, .16, 'triangle', .12); this.tone(175, .24, 'triangle', .12, .13); },
  tick() { this.tone(1000, .05, 'square', .03); }, go() { this.tone(520, .5, 'triangle', .2, 0, 780); }, win() { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, .4, 'triangle', .15, i * .14)); },
  say(text) { try { if (!on || !window.speechSynthesis) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-GB'; u.rate = .9; const v = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); u.voice = v.find(v => /natural|google uk|sonia|libby/i.test(v.name)) || v.find(v => /en.GB/i.test(v.lang)) || v[0] || null; speechSynthesis.speak(u); } catch (e) { } },
};
