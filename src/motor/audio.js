// Música y efectos generados por código (sin grabaciones ajenas) y mezcla con la voz.
const SR = 44100;
const TAU = Math.PI * 2;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

function ruido(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2147483648 - 1; }; }

// Filtro biquad (lp = pasa bajos, hp = pasa altos)
function filtro(x, tipo, f) {
  const w = (TAU * Math.min(f, SR * 0.45)) / SR; const c = Math.cos(w); const al = Math.sin(w) / 1.414; const a0 = 1 + al;
  const lp = tipo === 'lp'; const b1 = (lp ? 1 - c : -(1 + c)) / a0; const b0 = (lp ? (1 - c) / 2 : (1 + c) / 2) / a0; const a1 = (-2 * c) / a0; const a2 = (1 - al) / a0;
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0; const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 1) { const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const gen = (d, fn) => { const n = Math.floor(d * SR); const o = new Float32Array(n); for (let i = 0; i < n; i += 1) o[i] = fn(i / SR, i); return o; };
function pico(x, v = 1) { let m = 1e-9; for (const a of x) m = Math.max(m, Math.abs(a)); for (let i = 0; i < x.length; i += 1) x[i] *= v / m; return x; }

function efectos() {
  const r = ruido(4);
  const soplo = (d, lo, hi) => { let x = gen(d, () => r()); x = filtro(filtro(x, 'hp', lo), 'lp', hi); const n = x.length; for (let i = 0; i < n; i += 1) x[i] *= Math.sin((Math.PI * i) / n) ** 2; return pico(x); };
  const golpe = gen(0.9, (t) => Math.sin(TAU * (42 * t + 5 * (1 - Math.exp(-t * 22)))) * Math.exp(-t * 5) * Math.min(1, t * 300));
  const estallido = (() => { const x = filtro(gen(0.7, (t) => r() * Math.exp(-t * 9)), 'lp', 3500); pico(x, 0.5); for (let i = 0; i < x.length; i += 1) x[i] += golpe[i] || 0; return pico(x); })();
  return {
    corte: soplo(0.55, 350, 5200),
    pop: pico(gen(0.16, (t) => Math.sin(TAU * (420 * t + 900 * t * t)) * Math.exp(-t * 26) * Math.min(1, t * 400))),
    golpe: estallido,
    nota: (m) => pico(gen(1, (t) => [1, 2, 3.01].reduce((a, h) => a + (Math.sin(TAU * hz(m) * h * t) * Math.exp(-t * (4 + 3 * h))) / h, 0) * Math.min(1, t * 400))),
    subida: (d) => { let f = 0; const x = gen(d, (t) => { f += (180 * 2 ** (2.4 * (t / d))) / SR; return Math.sin(TAU * f) * (t / d) ** 1.6; }); return pico(x); },
  };
}

const ACORDES = { serio: [[45, 57, 60, 64], [41, 53, 57, 60], [48, 55, 60, 64], [43, 55, 59, 62]], alegre: [[48, 60, 64, 67], [43, 55, 59, 62], [45, 57, 60, 64], [41, 53, 57, 60]] };

// voz: Float32Array mono a 44100 Hz (o null). Devuelve PCM s16le estéreo.
function mezclar({ total, voz, scenes, musica = true, alegre = false }) {
  const N = Math.ceil(total * SR); const L = new Float32Array(N); const R = new Float32Array(N);
  const add = (bl, br, x, t, gan, pan = 0) => { const o = Math.round(t * SR); const gl = gan * (1 - Math.max(0, pan)); const gr = gan * (1 + Math.min(0, pan)); for (let i = Math.max(0, -o); i < x.length && o + i < N; i += 1) { bl[o + i] += x[i] * gl; br[o + i] += x[i] * gr; } };
  if (musica) {
    const fx = efectos(); const r = ruido(9);
    // Cama musical, 100 pulsos por minuto
    const b = 0.6; const ac = ACORDES[alegre ? 'alegre' : 'serio'];
    const bombo = gen(0.32, (t) => Math.sin(TAU * (48 * t + 4 * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 11));
    const plato = pico(filtro(gen(0.05, (t) => r() * Math.exp(-t * 90)), 'hp', 7000));
    const pad = ac.map((c) => pico(gen(4 * b + 0.5, (t) => { let v = 0; for (const m of c.slice(1)) for (const d of [0.997, 1.003]) for (let h = 1; h < 4; h += 1) v += Math.sin(TAU * hz(m) * d * h * t + m) / h ** 1.6; return v * Math.min(1, t / 0.35) * Math.min(1, Math.max(0, (4 * b + 0.5 - t) / 0.5)); })));
    const bajo = ac.map((c) => gen(0.28, (t) => Math.tanh(2 * Math.sin(TAU * hz(c[0]) * t)) * Math.exp(-t * 8) * Math.min(1, t * 200)));
    const pic = ac.map((c) => [1, 2, 3].map((j) => gen(0.25, (t) => Math.sin(TAU * hz(c[j] + 12) * t) * Math.exp(-t * 16))));
    for (let k = 0; k * 4 * b < total; k += 1) add(L, R, pad[k % 4], k * 4 * b, 0.13);
    for (let k = 0; k * b < total; k += 1) {
      const t = k * b; const c = Math.floor(k / 4) % 4; const entra = t >= 2.4;
      if (entra) { add(L, R, bombo, t, 0.3); add(L, R, bajo[c], t + b / 2, 0.12); add(L, R, plato, t + b / 2, 0.06, 0.3); }
      for (let j = 0; j < 4; j += 1) add(L, R, pic[c][j % 3], t + (j * b) / 4, 0.045, j % 2 ? 0.5 : -0.5);
    }
    // La música baja cuando hay voz
    if (voz) {
      let env = 0; const at = 1 - Math.exp(-1 / (0.02 * SR)); const re = 1 - Math.exp(-1 / (0.35 * SR));
      for (let i = 0; i < N; i += 1) { const v = Math.min(1, Math.abs(voz[i] || 0) * 6); env += (v - env) * (v > env ? at : re); const k = 1 - 0.62 * Math.min(1, env * 1.6); L[i] *= k; R[i] *= k; }
    }
    scenes.forEach((s, i) => {
      if (i) add(L, R, fx.corte, s.start - 0.3, 0.17); else add(L, R, fx.golpe, 0.05, 0.4);
      const n = s.cues.length;
      if (s.tipo === 'dato') add(L, R, fx.golpe, s.cues[0], 0.42);
      else if (s.tipo === 'grafica') { s.cues.forEach((c, j) => add(L, R, fx.nota(69 + [0, 3, 7, 10, 12][j]), c, 0.12)); const d = s.cues[n - 1] - s.cues[n - 2]; if (d > 0.4) add(L, R, fx.subida(Math.min(d, 2.2)), s.cues[n - 1] - Math.min(d, 2.2), 0.05); add(L, R, fx.golpe, s.cues[n - 1], 0.26); } else if (s.tipo === 'ilustracion') [0.1, 0.35, 0.6].forEach((d, j) => add(L, R, fx.pop, s.start + d, 0.12, j % 2 ? 0.3 : -0.3));
      else if (s.tipo === 'multitud' || s.tipo === 'fecha') add(L, R, fx.golpe, s.cues[0], 0.36);
      else s.cues.forEach((c, j) => { add(L, R, fx.pop, c, 0.17, j % 2 ? 0.25 : -0.25); if (s.tipo === 'barras') add(L, R, fx.nota(72 + [0, 2, 4, 7, 9][j]), c, 0.08); });
    });
  }
  if (voz) {
    let e = 0; let n = 0; for (const v of voz) if (Math.abs(v) > 0.01) { e += v * v; n += 1; } const k = n ? Math.min(6, 0.16 / Math.sqrt(e / n)) : 1;
    for (let i = 0; i < voz.length && i < N; i += 1) { L[i] += voz[i] * k; R[i] += voz[i] * k; }
  }
  const out = Buffer.alloc(N * 4); const fin = 0.8 * SR;
  for (let i = 0; i < N; i += 1) { const f = Math.min(1, (N - i) / fin); out.writeInt16LE(Math.round(Math.tanh(L[i] * 1.1) * f * 31000), i * 4); out.writeInt16LE(Math.round(Math.tanh(R[i] * 1.1) * f * 31000), i * 4 + 2); }
  return out;
}

module.exports = { mezclar, SR };
