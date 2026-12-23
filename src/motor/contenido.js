// Contenido de las escenas. Todo se dibuja centrado en (0,0) dentro de una caja de 1000x800,
// para poder usarlo igual a pantalla completa o dentro de una pantalla del escenario.
const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const prog = (t, a, b) => clamp((t - a) / (b - a));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2);
const outCubic = (x) => 1 - (1 - x) ** 3;
const outBack = (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
function rng(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

module.exports = function contenido(kit) {
  const { glow, objeto, font, medir, ajustar, lineas, memo, capa, poner } = kit;

  // Letras metálicas que aparecen una a una con un destello
  function metal(k, txt, x, y, tam, p, t, t0, o = {}) {
    const { paso = 0.028, calido = false, brillo = 1 } = o; k.save(); k.font = font(900, tam); k.textAlign = 'left'; k.textBaseline = 'alphabetic'; medir.font = k.font;
    const total = medir.measureText(txt).width; let cx = x - total / 2; const g = k.createLinearGradient(0, y - tam * 0.76, 0, y + tam * 0.06);
    const [c1, c2] = calido ? ['#ffe9a8', p.e] : [p.d, p.c]; g.addColorStop(0, '#ffffff'); g.addColorStop(0.38, '#ffffff'); g.addColorStop(0.62, c1); g.addColorStop(1, c2);
    const letras = [...txt].map((ch, i) => { const w = medir.measureText(txt.slice(0, i + 1)).width - medir.measureText(txt.slice(0, i)).width; const q = { ch, x: cx, w, a: prog(t, t0 + i * paso, t0 + i * paso + 0.26) }; cx += w; return q; });
    if (o.fantasma) { k.strokeStyle = rgba(p.d, 0.22); k.lineWidth = 2; for (const l of letras) if (l.a < 0.5) k.strokeText(l.ch, l.x, y); }
    if (letras.some((l) => l.a > 0)) glow(k, tam * 0.3, (l) => { l.font = font(900, tam); l.textAlign = 'left'; l.textBaseline = 'alphabetic'; for (const q of letras) { if (q.a <= 0) continue; l.globalAlpha = q.a; l.fillStyle = calido ? p.e : p.c; l.fillText(q.ch, q.x, y); if (q.a < 1) l.fillRect(q.x, y - tam * 0.75, q.w, tam * 0.75); } l.globalAlpha = 1; }, 0.62 * brillo);
    for (const l of letras) {
      if (l.a <= 0 || l.ch === ' ') continue;
      if (l.a < 0.55) { const b = tam * 0.13; k.globalAlpha = (0.55 - l.a) * 1.5; k.fillStyle = c1; for (let i = 0; i < 5; i += 1) k.fillRect(l.x + ((i * 37) % 100) / 100 * l.w * 0.8, y - tam * 0.7 + ((i * 61) % 100) / 100 * tam * 0.6, b, b); }
      k.globalAlpha = clamp((l.a - 0.25) / 0.5); k.fillStyle = g; k.fillText(l.ch, l.x, y - (1 - outCubic(l.a)) * tam * 0.12);
    }
    // Brillo que cruza
    const v = ((t - t0) * 0.42) % 1.6; if (t > t0 + 0.7 && v < 1) { k.globalAlpha = 1; const sx = x - total / 2 + v * total; const h = k.createLinearGradient(sx - tam * 0.35, y - tam, sx + tam * 0.35, y); h.addColorStop(0, 'rgba(255,255,255,0)'); h.addColorStop(0.5, 'rgba(255,255,255,.85)'); h.addColorStop(1, 'rgba(255,255,255,0)'); k.fillStyle = h; k.fillText(txt, x - total / 2, y); }
    k.restore(); return total;
  }
  function rotulo(k, txt, x, y, tam, col, sep = 0.22) { k.font = font(700, tam); k.textBaseline = 'alphabetic'; k.textAlign = 'left'; medir.font = k.font; const L = [...String(txt).toUpperCase()]; const ws = L.map((c) => medir.measureText(c).width + tam * sep); let cx = x - (ws.reduce((a, b) => a + b, 0) - tam * sep) / 2; k.fillStyle = col; L.forEach((c, i) => { k.fillText(c, cx, y); cx += ws[i]; }); }
  function regla(k, y, w, v, p, calido) { const n = 56; const a = w / n; for (let i = 0; i < n; i += 1) { const on = i / n < v; k.fillStyle = on ? (calido ? p.e : p.c) : rgba(p.d, 0.16); k.fillRect(-w / 2 + i * a, y, a * 0.62, 26); } if (v > 0) glow(k, 26, (l) => { l.fillStyle = calido ? p.e : p.c; l.fillRect(-w / 2, y, w * v, 26); }, 0.6); }
  const panel = (k, x, y, w, h, p, r = 34) => { k.beginPath(); k.roundRect(x, y, w, h, r); k.fillStyle = rgba(p.b, 0.78); k.fill(); const a = k.createLinearGradient(x, y, x + w, y + h); a.addColorStop(0, rgba(p.d, 0.8)); a.addColorStop(0.5, rgba(p.c, 0.2)); a.addColorStop(1, rgba(p.c, 0.65)); k.strokeStyle = a; k.lineWidth = 3; k.stroke(); };

  // ---------- personas planas ----------
  const PIEL = ['#ffd2b0', '#f0b48a', '#c98a5e', '#8d5a3b', '#ffdfc6']; const PELO = ['#2b1d1a', '#4a2f22', '#7a4a24', '#1c1c28', '#b0622d', '#d9b36a'];
  function persona(k, x, y, h, i, p, t) {
    const r = rng(i * 97 + 5); const piel = PIEL[Math.floor(r() * 5)]; const pelo = PELO[Math.floor(r() * 6)]; const ropa = ['#f4f6ff', p.c, p.d, '#26345e', p.e][Math.floor(r() * 5)]; const s = h / 300; const b = Math.sin(t * 2.2 + i) * 3;
    k.save(); k.translate(x, y + b); k.scale(s, s); k.fillStyle = ropa; k.beginPath(); k.moveTo(-88, 0); k.quadraticCurveTo(-92, -138, -34, -146); k.lineTo(34, -146); k.quadraticCurveTo(92, -138, 88, 0); k.fill();
    k.fillStyle = 'rgba(0,0,0,.10)'; k.beginPath(); k.moveTo(20, -146); k.quadraticCurveTo(92, -138, 88, 0); k.lineTo(40, 0); k.fill();
    k.fillStyle = piel; k.fillRect(-17, -172, 34, 36); k.beginPath(); k.ellipse(0, -212, 46, 54, 0, 0, TAU); k.fill();
    k.fillStyle = pelo; if (r() > 0.5) { k.beginPath(); k.ellipse(0, -232, 50, 42, 0, Math.PI, TAU); k.lineTo(50, -205); k.quadraticCurveTo(30, -236, -50, -222); k.fill(); } else { k.beginPath(); k.ellipse(0, -226, 53, 50, 0, Math.PI * 0.92, TAU * 1.04); k.fill(); k.fillRect(-53, -228, 20, 62); k.fillRect(33, -228, 20, 62); k.fillStyle = piel; k.beginPath(); k.ellipse(0, -204, 38, 38, 0, 0, TAU); k.fill(); }
    k.fillStyle = '#fff'; k.beginPath(); k.moveTo(-18, -146); k.lineTo(18, -146); k.lineTo(0, -112); k.fill(); k.restore();
  }

  const C = {
    ilustracion(k, s, t, p) {
      const ls = s.capas; if (!ls) return; const u0 = s.start; const marco = s.marco || 'libre';
      const W = 1000; const H = 800; const cine = marco === 'pelicula'; const esc = marco === 'libre' ? 1 : 0.86;
      k.save(); const ent = outCubic(prog(t, u0, u0 + 0.4)); k.globalAlpha *= ent; if (cine) { k.rotate(-0.04); k.translate((1 - ent) * 300, 0); }
      const dib = (dx, alfa) => {
        k.save(); k.globalAlpha *= alfa; k.translate(dx, 0); k.scale(esc, esc);
        if (marco !== 'libre') { k.beginPath(); k.roundRect(-W / 2, -H / 2, W, H, cine ? 10 : 30); k.fillStyle = p.a; k.fill(); k.clip(); }
        ls.forEach((c, i) => {
          const t0 = u0 + 0.1 + i * Math.min(0.2, 1.5 / ls.length); const e = prog(t, t0, t0 + 0.5); if (e <= 0 && c.anim !== 'fijo') return; const o = outBack(e); const f = t * 1.6 + i; let x = 0; let y = 0; let z = 1; let a = clamp(e * 2.2); let rot = 0;
          if (c.anim === 'fijo') a = clamp(prog(t, u0, u0 + 0.3) * 1.5); else if (c.anim === 'sube') y = (1 - o) * 170; else if (c.anim === 'baja') y = -(1 - o) * 170; else if (c.anim === 'izquierda') x = -(1 - o) * 320; else if (c.anim === 'derecha') x = (1 - o) * 320; else if (c.anim === 'crece') z = Math.max(0.01, o); else if (c.anim === 'flota') { z = lerp(0.7, 1, o); y = Math.sin(f) * 14; x = Math.cos(f * 0.7) * 6; } else if (c.anim === 'gira') { z = Math.max(0.01, o); rot = t * 0.7; } else if (c.anim === 'late') z = o * (1 + 0.045 * Math.sin(t * 5)); else if (c.anim === 'vuela') { x = (1 - o) * 260 + Math.sin(f * 0.8) * 34; y = (1 - o) * 120 + Math.sin(f * 1.3) * 18; rot = Math.sin(f) * 0.05; }
          if (c.anim !== 'fijo' && c.area < 0.5) y += Math.sin(t * 1.5 + i * 1.7) * 3.5;
          const cx = c.x + c.w / 2 - W / 2; const cy = c.y + c.h / 2 - H / 2; k.save(); k.globalAlpha *= a; k.translate(cx + x, cy + y); k.rotate(rot); k.scale(z, z); k.drawImage(c.img, -c.w / 2, -c.h / 2, c.w, c.h); k.restore();
        });
        k.restore();
      };
      const w = W * esc; const h = H * esc;
      if (cine) {
        const dx = -(((t - u0) * 26) % 60); k.fillStyle = '#0b0a18'; k.fillRect(-1100, -h / 2 - 62, 2200, h + 124); k.fillStyle = rgba(p.d, 0.75); for (let x = -1100; x < 1100; x += 74) for (const y of [-h / 2 - 46, h / 2 + 18]) { k.beginPath(); k.roundRect(x + dx, y, 40, 28, 7); k.fill(); }
        dib(-w - 26, 0.8); dib(w + 26, 0.8); dib(0, 1); k.strokeStyle = '#fff'; k.lineWidth = 5; k.strokeRect(-w / 2, -h / 2, w, h);
      } else {
        dib(0, 1);
        if (marco === 'camara') { glow(k, 34, (l) => { l.strokeStyle = p.c; l.lineWidth = 12; l.beginPath(); l.roundRect(-w / 2, -h / 2, w, h, 30); l.stroke(); }, 0.8); k.strokeStyle = rgba(p.d, 0.9); k.lineWidth = 4; k.beginPath(); k.roundRect(-w / 2, -h / 2, w, h, 28); k.stroke(); k.strokeStyle = '#fff'; k.lineWidth = 7; k.lineCap = 'round'; for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const X = sx * (w / 2 - 34); const Y = sy * (h / 2 - 34); k.beginPath(); k.moveTo(X - sx * 58, Y); k.lineTo(X, Y); k.lineTo(X, Y - sy * 58); k.stroke(); } }
      }
      k.restore();
    },
    titulo(k, s, t, p) {
      const e = prog(t, s.start + 0.05, s.start + 0.55); if (e <= 0) return; const v = outBack(e);
      glow(k, 60, (l) => { l.strokeStyle = p.c; l.lineWidth = 16; l.beginPath(); l.arc(0, 0, 330 * v, 0, TAU); l.stroke(); }, 0.7);
      k.save(); k.rotate(t * 0.25); k.strokeStyle = rgba(p.d, 0.9); k.lineWidth = 3; k.beginPath(); k.arc(0, 0, 330 * v, 0, TAU); k.stroke(); k.lineWidth = 8; for (let i = 0; i < 48; i += 1) { k.rotate(TAU / 48); k.strokeStyle = rgba(p.d, i % 4 ? 0.28 : 0.9); k.beginPath(); k.moveTo(352 * v, 0); k.lineTo((i % 4 ? 366 : 380) * v, 0); k.stroke(); } k.restore();
      k.fillStyle = rgba(p.b, 0.55); k.beginPath(); k.arc(0, 0, 326 * v, 0, TAU); k.fill(); objeto(k, s.objeto, 0, 0, 470 * v, t, { rot: (1 - e) * -0.6 });
      (s.extras || []).forEach((id, i, a) => { const q = prog(t, s.cues[i], s.cues[i] + 0.4); if (q <= 0) return; const an = -Math.PI / 2 + (i - (a.length - 1) / 2) * 1.5 + (a.length === 1 ? 0.9 : 0) + Math.sin(t * 0.7 + i) * 0.08; objeto(k, id, Math.cos(an) * 400, Math.sin(an) * 330, 190 * outBack(q), t + i, { halo: 0.35 }); });
    },
    dato(k, s, t, p, ctx) {
      const c = s.cues[0]; const a = prog(t, c, c + 0.8); const tam = ajustar(s.valor, 900, 330, 940); let txt = s.valor; const m = s.valor.match(/^(\D*)([\d.,]+)(.*)$/);
      if (m && a < 1) { const n = Number(m[2].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.')); if (Number.isFinite(n) && n > 20) txt = m[1] + ctx.num(n * outCubic(a), n, '') + m[3]; }
      const e = outBack(prog(t, s.start + 0.05, s.start + 0.5)); objeto(k, s.objeto, 0, -235, 300 * e, t);
      const z = 1 + 0.12 * (1 - outCubic(prog(t, c, c + 0.35))); k.save(); k.translate(0, 150); k.scale(z, z);
      if (t < c) { k.font = font(900, tam); k.textAlign = 'center'; k.textBaseline = 'alphabetic'; k.strokeStyle = rgba(p.d, 0.25); k.lineWidth = 2.5; k.strokeText(s.valor, 0, 50); } else metal(k, txt, 0, 50, tam, p, t, c - 0.4, { calido: true, paso: 0 }); k.restore();
      regla(k, 240, 860, outCubic(a), p, true); if (s.texto) { k.globalAlpha *= outCubic(prog(t, c + 0.15, c + 0.5)); const r = lineas(s.texto, 700, 54, 900, 2); k.font = font(700, r.t); k.textAlign = 'center'; k.textBaseline = 'alphabetic'; k.fillStyle = '#fff'; r.l.forEach((x, i) => k.fillText(x, 0, 335 + i * r.t * 1.1)); }
    },
    multitud(k, s, t, p) {
      const n = 5; for (let f = 0; f < n; f += 1) { const h = 120 + f * 62; const y = 60 + f * 82; const cols = 13 - f * 2; for (let i = 0; i < cols; i += 1) { const q = prog(t, s.start + 0.1 + f * 0.1 + ((i * 7) % cols) * 0.02, s.start + 0.5 + f * 0.1 + ((i * 7) % cols) * 0.02); if (q <= 0) continue; const x = (i - (cols - 1) / 2) * (1080 / cols) + (f % 2 ? 20 : -12); k.save(); k.globalAlpha *= clamp(q * 2) * (0.5 + f * 0.125); persona(k, x, y + (1 - outBack(q)) * 120, h, f * 20 + i, p, t); k.restore(); } }
      const c = s.cues[0]; if (s.valor) { const tam = ajustar(s.valor, 900, 270, 900); metal(k, s.valor, 0, -165, tam, p, t, c, { fantasma: true }); } if (s.texto) { k.globalAlpha *= prog(t, c + 0.2, c + 0.5); rotulo(k, s.texto, 0, -92, ajustar(s.texto.toUpperCase(), 700, 50, 700), p.d, 0.12); }
    },
    informe(k, s, t, p) {
      const e = outCubic(prog(t, s.start, s.start + 0.5)); k.save(); k.translate(0, (1 - e) * 240); k.rotate(-0.045 + Math.sin(t * 0.9) * 0.008); k.globalAlpha *= e; k.fillStyle = 'rgba(0,0,0,.35)'; k.beginPath(); k.roundRect(-438, -318, 900, 668, 26); k.fill(); k.fillStyle = '#f7f9ff'; k.beginPath(); k.roundRect(-450, -335, 900, 660, 26); k.fill(); k.save(); k.beginPath(); k.roundRect(-450, -335, 900, 104, [26, 26, 0, 0]); k.clip(); k.fillStyle = p.neon; k.fillRect(-450, -335, 900, 104); k.restore();
      k.font = font(700, ajustar(s.titulo.toUpperCase(), 700, 42, 800)); k.textAlign = 'left'; k.textBaseline = 'middle'; k.fillStyle = '#fff'; k.fillText(s.titulo.toUpperCase(), -410, -281);
      const c = s.cues; s.items.forEach((x, i) => { const y = -150 + i * (430 / Math.max(3, s.items.length)); const q = prog(t, c[i] - 0.05, c[i] + 0.35); k.fillStyle = '#e4e9f7'; k.beginPath(); k.roundRect(-410, y - 34, 820, 90, 18); k.fill(); if (q <= 0) return; k.save(); k.globalAlpha *= clamp(q * 2); objeto(k, x.objeto, -356, y + 11, 74 * outBack(q), t, { halo: 0, flota: 0.4 }); k.font = font(700, ajustar(x.texto, 700, 46, 590)); k.fillStyle = '#17213f'; k.textAlign = 'left'; k.textBaseline = 'middle'; k.fillText(x.texto, -300, y + 13); const z = outBack(prog(t, c[i] + 0.15, c[i] + 0.45)); if (z > 0) { k.translate(358, y + 11); k.scale(z, z); k.fillStyle = '#14b87a'; k.beginPath(); k.arc(0, 0, 27, 0, TAU); k.fill(); k.strokeStyle = '#fff'; k.lineWidth = 7; k.lineCap = 'round'; k.lineJoin = 'round'; k.beginPath(); k.moveTo(-11, 1); k.lineTo(-3, 10); k.lineTo(12, -9); k.stroke(); } k.restore(); });
      k.restore();
    },
    telefono(k, s, t, p) {
      const e = outBack(prog(t, s.start, s.start + 0.5)); k.save(); k.translate(0, (1 - e) * 500 + Math.sin(t * 1.3) * 6); k.rotate(0.03 * Math.sin(t * 0.8)); glow(k, 60, (l) => { l.strokeStyle = p.c; l.lineWidth = 20; l.beginPath(); l.roundRect(-235, -400, 470, 800, 62); l.stroke(); }, 0.8); const g = k.createLinearGradient(-235, -400, 235, 400); g.addColorStop(0, p.e); g.addColorStop(1, p.c); k.fillStyle = g; k.beginPath(); k.roundRect(-235, -400, 470, 800, 62); k.fill(); k.fillStyle = '#0c0f1f'; k.beginPath(); k.roundRect(-219, -384, 438, 768, 48); k.fill(); k.fillStyle = '#1c2138'; k.beginPath(); k.roundRect(-64, -368, 128, 30, 15); k.fill(); objeto(k, s.objeto, 0, -240, 150, t, { halo: 0.4 });
      s.items.forEach((x, i) => { const q = prog(t, s.cues[i] - 0.1, s.cues[i] + 0.3); if (q <= 0) return; const der = i % 2; const r = lineas(x.texto, 700, 36, 290, 2); const h = r.l.length * 42 + 42; const y = -120 + i * 150; k.save(); k.globalAlpha *= clamp(q * 2); k.translate(der ? 195 : -195, y); k.scale(outBack(q), outBack(q)); k.fillStyle = der ? p.neon : '#283052'; k.beginPath(); k.roundRect(der ? -340 : 0, 0, 340, h, 28); k.fill(); const n = Math.floor(prog(t, s.cues[i], s.cues[i] + 0.6) * x.texto.length); let ya = 0; k.font = font(700, r.t); k.fillStyle = '#fff'; k.textAlign = 'left'; k.textBaseline = 'middle'; r.l.forEach((l, j) => { k.fillText(l.slice(0, Math.max(0, n - ya)), (der ? -340 : 0) + 24, 42 + j * 42); ya += l.length + 1; }); k.restore(); }); k.restore();
    },
    fecha(k, s, t, p) {
      const c = s.start + 0.12; const e = prog(t, c, c + 0.5); k.save(); k.globalCompositeOperation = 'lighter'; k.rotate(t * 0.12); for (let i = 0; i < 12; i += 1) { k.rotate(TAU / 12); const g = k.createLinearGradient(0, 0, 900, 0); g.addColorStop(0, rgba(p.c, 0.3 * e)); g.addColorStop(1, rgba(p.c, 0)); k.fillStyle = g; k.beginPath(); k.moveTo(0, 0); k.lineTo(900, -70); k.lineTo(900, 70); k.fill(); } k.restore();
      const r = 390 * outBack(e); glow(k, 40, (l) => { l.strokeStyle = p.c; l.lineWidth = 14; l.beginPath(); l.arc(0, 0, r, 0, TAU); l.stroke(); }); k.strokeStyle = '#fff'; k.lineWidth = 4; k.beginPath(); k.arc(0, 0, r, 0, TAU); k.stroke(); if (s.texto) metal(k, s.texto.toUpperCase(), 0, -130, ajustar(s.texto.toUpperCase(), 900, 105, 620), p, t, c + 0.1); const z = 1.6 - 0.6 * outCubic(prog(t, c, c + 0.4)); k.save(); k.scale(z, z); metal(k, s.fecha, 0, 155, ajustar(s.fecha, 900, 330, 660), p, t, c - 0.1, { paso: 0.04 }); k.restore();
    },
    barras(k, s, t, p, ctx) {
      const n = s.puntos.length; const mx = Math.max(...s.puntos.map((x) => x.valor)); const paso = Math.min(210, 760 / n); const y0 = -(paso * n) / 2;
      s.puntos.forEach((x, i) => { const a = prog(t, s.cues[i] - 0.1, s.cues[i] + 0.6); const e = outCubic(prog(t, s.start + i * 0.06, s.start + 0.4 + i * 0.06)); const y = y0 + i * paso; const es = x.valor === mx; const col = es ? p.e : p.c; const xo = x.objeto ? -350 : -480; const an = 480 - xo; const largo = Math.max(24, (x.valor / mx) * an * outCubic(a)); k.save(); k.globalAlpha *= e; k.translate((1 - e) * -90, 0); if (x.objeto) objeto(k, x.objeto, -425, y + paso * 0.5, Math.min(135, paso * 0.74), t + i, { halo: 0.3, flota: 0.6 });
        const val = ctx.num(x.valor * (Math.abs(x.valor) > 20 ? outCubic(a) : 1), x.valor, s.unidad); const vt = ajustar(val, 900, 64, 400); k.textBaseline = 'alphabetic'; k.font = font(900, vt); medir.font = k.font; const vw = medir.measureText(val).width; k.textAlign = 'right'; k.fillStyle = es ? p.e : '#fff'; if (a > 0) { k.save(); k.globalAlpha *= clamp(a * 3); k.fillText(val, 480, y + paso * 0.44); k.restore(); } k.textAlign = 'left'; k.fillStyle = '#fff'; k.font = font(700, ajustar(x.nombre, 700, 52, an - vw - 24)); k.fillText(x.nombre, xo, y + paso * 0.44);
        const bh = Math.min(58, paso * 0.27); const by = y + paso * 0.56; k.fillStyle = rgba(p.d, 0.14); k.beginPath(); k.roundRect(xo, by, an, bh, 12); k.fill(); if (a > 0) { glow(k, 34, (l) => { l.fillStyle = col; l.beginPath(); l.roundRect(xo, by, largo, bh, 12); l.fill(); }, 0.75); const g = k.createLinearGradient(xo, 0, xo + largo, 0); g.addColorStop(0, rgba(col, 0.6)); g.addColorStop(0.8, col); g.addColorStop(1, '#fff'); k.fillStyle = g; k.beginPath(); k.roundRect(xo, by, largo, bh, 12); k.fill(); } k.restore(); });
    },
    grafica(k, s, t, p, ctx) {
      const pts = s.puntos; const n = pts.length; const vs = pts.map((x) => x.valor); const lo = Math.min(0, ...vs); const hi = Math.max(0, ...vs); const X = (i) => -410 + (i * 820) / (n - 1); const Y = (v) => 270 - ((v - lo) / (hi - lo)) * 470; const baja = vs[n - 1] < vs[0]; const col = baja ? '#ff4b45' : p.c;
      panel(k, -500, -390, 1000, 780, p); for (let i = 0; i <= 5; i += 1) { k.strokeStyle = rgba(p.d, i ? 0.14 : 0.5); k.lineWidth = i ? 2 : 4; k.beginPath(); k.moveTo(-460, 270 - i * 94); k.lineTo(460, 270 - i * 94); k.stroke(); }
      let cx = X(0); let cy = Y(vs[0]); const cam = [[cx, cy]]; for (let i = 1; i < n; i += 1) { const a = lerp(s.cues[i - 1], s.cues[i], 0.25); const f = ease(prog(t, a, s.cues[i])); if (f <= 0) break; cx = lerp(X(i - 1), X(i), f); cy = lerp(Y(vs[i - 1]), Y(vs[i]), f); cam.push([cx, cy]); if (f < 1) break; }
      const lin = (l) => { l.beginPath(); cam.forEach(([x, y], i) => (i ? l.lineTo(x, y) : l.moveTo(x, y))); }; const g = k.createLinearGradient(0, -200, 0, 270); g.addColorStop(0, rgba(col, 0.45)); g.addColorStop(1, rgba(col, 0)); lin(k); k.lineTo(cx, 270); k.lineTo(X(0), 270); k.closePath(); k.fillStyle = g; k.fill(); glow(k, 46, (l) => { l.lineJoin = 'round'; lin(l); l.lineWidth = 28; l.strokeStyle = col; l.stroke(); }); k.lineJoin = 'round'; k.lineCap = 'round'; lin(k); k.lineWidth = 15; k.strokeStyle = col; k.stroke(); lin(k); k.lineWidth = 5; k.strokeStyle = '#fff'; k.stroke();
      pts.forEach((x, i) => { const a = prog(t, s.cues[i] - 0.1, s.cues[i] + 0.25); k.font = font(700, ajustar(x.nombre, 700, 40, 780 / n)); k.textAlign = 'center'; k.textBaseline = 'alphabetic'; k.fillStyle = a > 0 ? '#fff' : rgba(p.d, 0.45); k.fillText(x.nombre, X(i), 336); if (a <= 0) return; const last = i === n - 1; const y = Y(x.valor); k.save(); k.globalAlpha *= a; k.fillStyle = p.b; k.strokeStyle = last ? '#fff' : p.e; k.lineWidth = 7; k.beginPath(); k.arc(X(i), y, 15 * outBack(a), 0, TAU); k.fill(); k.stroke(); const val = ctx.num(x.valor * (Math.abs(x.valor) > 20 ? outCubic(a) : 1), x.valor, s.unidad); k.font = font(900, ajustar(val, 900, last ? 64 : 48, n > 3 ? 230 : 320)); medir.font = k.font; const w = medir.measureText(val).width / 2; k.fillStyle = last ? '#fff' : p.e; k.fillText(val, clamp(X(i), -470 + w, 470 - w), y - (last ? 122 : 36)); k.restore(); });
      objeto(k, s.objeto, cx, cy - 60, 118, t, { halo: 0.5 });
    },
    lista(k, s, t, p) {
      const n = s.items.length; const h = Math.min(220, 800 / n - 26); const y0 = -((h + 26) * n - 26) / 2;
      s.items.forEach((x, i) => { const a = prog(t, s.cues[i] - 0.1, s.cues[i] + 0.4); if (a <= 0) return; const e = outBack(a); const y = y0 + i * (h + 26); const act = t < (s.cues[i + 1] ?? 1e9); k.save(); k.globalAlpha *= clamp(a * 2); k.translate((1 - e) * (i % 2 ? 260 : -260), y + h / 2); if (act) glow(k, 46, (l) => { l.strokeStyle = p.c; l.lineWidth = 16; l.beginPath(); l.roundRect(-490, -h / 2, 980, h, 34); l.stroke(); }, 0.8); panel(k, -490, -h / 2, 980, h, p); objeto(k, x.objeto, -375, 0, h * 0.82, t + i, { halo: 0.35, flota: 0.7 }); const r = lineas(x.texto, 700, 70, 650); k.font = font(700, r.t); k.textAlign = 'left'; k.textBaseline = 'middle'; k.fillStyle = '#fff'; r.l.forEach((l, j) => k.fillText(l, -240, (j - (r.l.length - 1) / 2) * r.t * 1.1 + 3)); k.restore(); });
    },
    comparacion(k, s, t, p) {
      const al = s.a.valor ? 760 : 620; [s.a, s.b].forEach((x, i) => { const a = prog(t, s.cues[i] - 0.15, s.cues[i] + 0.4); const e = outBack(prog(t, s.start + i * 0.1, s.start + 0.5 + i * 0.1)); const cx = i ? 255 : -255; const col = i ? p.e : p.c; k.save(); k.translate((1 - e) * (i ? 520 : -520), 0); if (a > 0) glow(k, 56, (l) => { l.strokeStyle = col; l.lineWidth = 18; l.beginPath(); l.roundRect(cx - 230, -al / 2, 460, al, 44); l.stroke(); }, 0.8 * a); panel(k, cx - 230, -al / 2, 460, al, p, 44); objeto(k, x.objeto, cx, -al / 2 + 215, 310 * lerp(0.86, 1, outBack(a)), t + i, { halo: 0.3 + 0.4 * a }); k.save(); k.globalAlpha *= lerp(0.6, 1, a); const r = lineas(x.nombre, 700, 60, 400); k.font = font(700, r.t); k.textAlign = 'center'; k.textBaseline = 'alphabetic'; k.fillStyle = '#fff'; r.l.forEach((l, j) => k.fillText(l, cx, -al / 2 + 455 + j * r.t * 1.1)); k.restore(); if (x.valor && a > 0) metal(k, x.valor, cx, al / 2 - 85, ajustar(x.valor, 900, 118, 400), p, t, s.cues[i], { calido: !!i }); k.restore(); });
      const q = prog(t, s.start + 0.35, s.start + 0.7); if (q > 0) { const v = outBack(q); k.save(); k.translate(0, -60); k.scale(v, v); k.rotate(-0.06); k.fillStyle = '#fff'; k.beginPath(); k.arc(0, 0, 80, 0, TAU); k.fill(); k.fillStyle = p.b; k.font = font(900, 76); k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillText('VS', 0, 4); k.restore(); }
    },
    tiempo(k, s, t, p) {
      const n = s.items.length; const D = 760 / n; const y0 = -380 + D / 2; k.strokeStyle = rgba(p.d, 0.25); k.lineWidth = 8; k.beginPath(); k.moveTo(-420, y0); k.lineTo(-420, y0 + (n - 1) * D); k.stroke(); let f = 0; for (let i = 1; i < n; i += 1) f += ease(prog(t, s.cues[i] - 0.4, s.cues[i])); glow(k, 34, (l) => { l.strokeStyle = p.c; l.lineWidth = 22; l.beginPath(); l.moveTo(-420, y0); l.lineTo(-420, y0 + f * D + 1); l.stroke(); }); k.strokeStyle = p.d; k.lineWidth = 9; k.beginPath(); k.moveTo(-420, y0); k.lineTo(-420, y0 + f * D); k.stroke();
      s.items.forEach((x, i) => { const a = prog(t, s.cues[i] - 0.1, s.cues[i] + 0.35); const y = y0 + i * D; const e = outBack(a); k.fillStyle = a > 0 ? p.e : p.a; k.strokeStyle = '#fff'; k.lineWidth = 7; k.beginPath(); k.arc(-420, y, 20 + 10 * a, 0, TAU); k.fill(); k.stroke(); if (a <= 0) return; k.save(); k.globalAlpha *= clamp(a * 2); k.translate((1 - e) * 160, 0); objeto(k, x.objeto, 385, y, Math.min(210, D * 0.8), t + i, { halo: 0.4 }); const tf = ajustar(x.fecha, 900, Math.min(110, D * 0.46), 380); medir.font = font(900, tf); metal(k, x.fecha, -350 + medir.measureText(x.fecha).width / 2, y + 2, tf, p, t, s.cues[i], { calido: true }); const r = lineas(x.texto, 700, Math.min(50, D * 0.22), 580); k.font = font(700, r.t); k.textAlign = 'left'; k.textBaseline = 'alphabetic'; k.fillStyle = '#fff'; r.l.forEach((l, j) => k.fillText(l, -350, y + 20 + r.t * (j * 1.08 + 0.9))); k.restore(); });
    },
  };
  C.frase = (k, s, t, p) => C.titulo(k, { ...s, extras: s.extras || [] }, t, p);
  return { C, metal, rotulo, regla, panel, persona };
};
Object.assign(module.exports, { TAU, clamp, lerp, prog, ease, outCubic, outBack, rng, rgba });
