// Dibuja cada cuadro del video (1080x1920 lógicos, escalables) con Skia. Dos estilos:
//  - titulares: letras metálicas, ilustraciones y un color distinto por escena
//  - presentador: un personaje 3D en un escenario, con el contenido en una pantalla
const path = require('path');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');
const { archivoObjeto } = require('./objetos');
const { rasterizar } = require('./ilustracion');
const contenido = require('./contenido');

const { TAU, clamp, lerp, prog, outCubic, outBack, rng, rgba } = contenido;
const FD = (p) => path.join(path.dirname(require.resolve(`@fontsource/${p}/package.json`)), 'files');
for (const w of [500, 700, 900]) {
  GlobalFonts.registerFromPath(path.join(FD('figtree'), `figtree-latin-${w}-normal.woff2`), `Fig${w}`);
  GlobalFonts.registerFromPath(path.join(FD('figtree'), `figtree-latin-ext-${w}-normal.woff2`), `FigX${w}`);
}
GlobalFonts.registerFromPath(path.join(FD('playfair-display'), 'playfair-display-latin-700-italic.woff2'), 'Cursiva');
GlobalFonts.registerFromPath(path.join(FD('playfair-display'), 'playfair-display-latin-ext-700-italic.woff2'), 'CursivaX');
const font = (w, s) => `${s}px Fig${w}, FigX${w}`;
const W = 1080; const H = 1920; const CX = W / 2;

// a: luz del fondo, b: sombra, c: color principal, d: claro, e: contraste cálido, neon: saturado
const PAL = {
  azul: { a: '#123a9e', b: '#030716', c: '#3f8cff', d: '#a9d0ff', e: '#ffb52e', neon: '#1f55e0' },
  violeta: { a: '#43209c', b: '#0a0418', c: '#a566ff', d: '#dcc2ff', e: '#ff8ad1', neon: '#7a2cf0' },
  verde: { a: '#0b5a49', b: '#020d0b', c: '#22e0a0', d: '#b0ffe0', e: '#ffd23f', neon: '#0a9c6c' },
  rojo: { a: '#7a1628', b: '#120306', c: '#ff5468', d: '#ffc4c4', e: '#ffc53d', neon: '#d81f3c' },
  dorado: { a: '#6b4308', b: '#0f0802', c: '#ffb52e', d: '#ffe6ab', e: '#ff7a4d', neon: '#c97a00' },
  turquesa: { a: '#085a6b', b: '#020c10', c: '#25d8ec', d: '#b8f8ff', e: '#ff9f43', neon: '#0a8fa8' },
  naranja: { a: '#7a3208', b: '#120702', c: '#ff8a3d', d: '#ffd9b8', e: '#ffe066', neon: '#d95a10' },
  magenta: { a: '#7a1766', b: '#110310', c: '#ff5ac8', d: '#ffc9ee', e: '#ffd23f', neon: '#c41f96' },
};
// Color del personaje para cada paleta
const TRAJE = { azul: [255, 196, 70], violeta: [255, 206, 90], verde: [240, 250, 255], rojo: [235, 240, 255], dorado: [130, 195, 255], turquesa: [255, 190, 95], naranja: [150, 205, 255], magenta: [255, 205, 85] };
const ANGULOS = [-48, -36, -24, -12, 0, 12, 24, 36, 48];

function crear({ escala = 1 }) {
  const S = escala; const lienzo = createCanvas(Math.round(W * S), Math.round(H * S)); const g = lienzo.getContext('2d'); g.imageSmoothingQuality = 'high';
  const base = (k = g) => k.setTransform(S, 0, 0, S, 0, 0);
  const capa = (w, h, fn) => { const c = createCanvas(Math.ceil(w * S), Math.ceil(h * S)); const k = c.getContext('2d'); k.imageSmoothingQuality = 'high'; k.scale(S, S); fn(k); c.lw = w; c.lh = h; return c; };
  const poner = (k, c, x, y) => k.drawImage(c, x, y, c.lw, c.lh);
  const medir = createCanvas(8, 8).getContext('2d'); const cache = new Map(); const memo = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };
  function ajustar(texto, peso, tam, ancho) { medir.font = font(peso, tam); const w = medir.measureText(texto).width; return w > ancho ? Math.floor((tam * ancho) / w) : tam; }
  function lineas(texto, peso, tam, ancho, max = 2) {
    const ws = texto.split(' '); medir.font = font(peso, tam); if (medir.measureText(texto).width <= ancho || ws.length === 1 || max < 2) return { l: [texto], t: ajustar(texto, peso, tam, ancho) };
    let best = null; for (let i = 1; i < ws.length; i += 1) { const l = [ws.slice(0, i).join(' '), ws.slice(i).join(' ')]; const m = Math.max(...l.map((x) => medir.measureText(x).width)); if (!best || m < best.m) best = { l, m }; }
    return { l: best.l, t: best.m > ancho ? Math.floor((tam * ancho) / best.m) : tam };
  }
  // Resplandor calculado a un cuarto de tamaño
  const q = 0.25; const gA = createCanvas(W * q, H * q); const gB = createCanvas(W * q, H * q); const ka = gA.getContext('2d'); const kb = gB.getContext('2d');
  function glow(k, blur, draw, alpha = 1) {
    if (alpha <= 0.01) return; const m = k.getTransform(); const f = q / S;
    ka.setTransform(1, 0, 0, 1, 0, 0); ka.globalAlpha = 1; ka.clearRect(0, 0, W, H); ka.setTransform(m.a * f, m.b * f, m.c * f, m.d * f, m.e * f, m.f * f); draw(ka);
    kb.clearRect(0, 0, W, H); kb.filter = `blur(${blur * q}px)`; kb.drawImage(gA, 0, 0); kb.filter = 'none';
    k.save(); base(k); k.globalCompositeOperation = 'lighter'; k.globalAlpha *= alpha; k.drawImage(gB, 0, 0, W, H); k.restore();
  }
  // Objetos 3D
  const objs = new Map();
  async function cargarObjeto(id) {
    if (!id || objs.has(id)) return; const img = await loadImage(archivoObjeto(id)); const halo = createCanvas(160, 160); const h = halo.getContext('2d'); h.filter = 'blur(17px)'; h.drawImage(img, 40, 40, 80, 80);
    const som = createCanvas(160, 160); const s = som.getContext('2d'); s.filter = 'blur(6px)'; s.drawImage(img, 40, 40, 80, 80); s.filter = 'none'; s.globalCompositeOperation = 'source-in'; s.fillStyle = '#000'; s.fillRect(0, 0, 160, 160); objs.set(id, { img, halo, som });
  }
  function objeto(k, id, x, y, tam, t, o = {}) {
    const ob = objs.get(id); if (!ob || tam < 2) return; const { rot = 0, halo = 0.75, flota = 1 } = o; k.save(); k.translate(x, y + Math.sin(t * 2.1 + x * 0.01) * tam * 0.02 * flota); k.rotate(rot + Math.sin(t * 1.3 + y * 0.01) * 0.045 * flota); k.scale(1 - 0.05 * (1 + Math.sin(t * 1.7 + x)) * flota, 1);
    if (halo) { k.save(); k.globalCompositeOperation = 'lighter'; k.globalAlpha *= halo; k.drawImage(ob.halo, -tam * 1.15, -tam * 1.15, tam * 2.3, tam * 2.3); k.restore(); }
    k.save(); k.globalAlpha *= 0.42; k.drawImage(ob.som, -tam * 0.95, -tam * 0.92, tam * 2, tam * 2); k.restore(); k.drawImage(ob.img, -tam / 2, -tam / 2, tam, tam); k.restore();
  }
  const { C, metal, rotulo } = contenido({ glow, objeto, font, medir, ajustar, lineas, memo, capa, poner });
  const parts = (() => { const r = rng(77); return Array.from({ length: 90 }, () => ({ x: r(), y: r(), z: 0.3 + r() * 0.7, f: r() * TAU })); })();

  // ============================================================ estilo «titulares»
  function fondoTitulares(k, p, nombre, t, u) {
    poner(k, memo(`ft-${nombre}`, () => capa(W, H, (c) => {
      c.fillStyle = p.b; c.fillRect(0, 0, W, H); const a = c.createRadialGradient(CX, 900, 60, CX, 900, 1000); a.addColorStop(0, p.a); a.addColorStop(0.55, rgba(p.a, 0.55)); a.addColorStop(1, rgba(p.a, 0)); c.fillStyle = a; c.fillRect(0, 0, W, H);
      const b = c.createRadialGradient(980, 1640, 20, 980, 1640, 620); b.addColorStop(0, rgba(p.e, 0.2)); b.addColorStop(1, rgba(p.e, 0)); c.fillStyle = b; c.fillRect(0, 900, W, 1020);
    })), 0, 0);
    // Rejilla en perspectiva que avanza
    k.save(); k.strokeStyle = rgba(p.d, 0.09); k.lineWidth = 2; k.beginPath(); for (let i = 0; i < 9; i += 1) { const f = ((i + t * 0.35) % 9) / 9; const y = 960 + f * f * 900; k.moveTo(0, y); k.lineTo(W, y); const y2 = 960 - f * f * 900; k.moveTo(0, y2); k.lineTo(W, y2); } k.stroke(); k.restore();
    const luz = memo(`lu-${nombre}`, () => capa(200, 200, (c) => { const a = c.createRadialGradient(100, 100, 0, 100, 100, 100); a.addColorStop(0, rgba(p.c, 0.5)); a.addColorStop(1, rgba(p.c, 0)); c.fillStyle = a; c.fillRect(0, 0, 200, 200); }));
    k.save(); k.globalCompositeOperation = 'lighter'; for (let i = 0; i < 5; i += 1) { const s = parts[i]; const r = 260 + s.z * 260; k.globalAlpha = 0.22; k.drawImage(luz, s.x * W + Math.sin(t * 0.5 + s.f) * 120 - r, 500 + s.y * 1100 + Math.cos(t * 0.4 + s.f) * 90 - r, r * 2, r * 2); }
    for (const s of parts) { const y = ((s.y * 2000 - t * 34 * s.z) % 2000 + 2000) % 2000 - 40; k.globalAlpha = 0.5 * s.z * Math.abs(Math.sin(t * 1.1 + s.f)); k.fillStyle = p.d; k.beginPath(); k.arc(s.x * W, y, 1 + 2.2 * s.z, 0, TAU); k.fill(); } k.restore();
  }
  const vineta = capa(W, H, (k) => { const a = k.createRadialGradient(CX, 960, 560, CX, 960, 1260); a.addColorStop(0, 'rgba(1,2,8,0)'); a.addColorStop(1, 'rgba(1,2,8,.82)'); k.fillStyle = a; k.fillRect(0, 0, W, H); const b = k.createLinearGradient(0, 0, 0, 470); b.addColorStop(0, 'rgba(1,2,8,.78)'); b.addColorStop(0.7, 'rgba(1,2,8,.45)'); b.addColorStop(1, 'rgba(1,2,8,0)'); k.fillStyle = b; k.fillRect(0, 0, W, 470); });
  const ABAJO = new Set(['ilustracion', 'titulo', 'frase', 'telefono']);
  const SINTIT = new Set(['multitud', 'fecha']);

  function escenaTitulares(k, plan, s, i, t, p) {
    const u = t - s.start; const abajo = ABAJO.has(s.tipo); const tit = SINTIT.has(s.tipo) ? '' : String(s.titular || '').toUpperCase(); const ante = s.antetitulo || '';
    if (ante) { k.save(); k.globalAlpha *= outCubic(prog(u, 0.05, 0.4)); rotulo(k, ante, CX, 478, ajustar(ante.toUpperCase(), 700, 34, 640), p.d, 0.3); medir.font = font(700, 34); k.restore(); }
    const r = tit ? lineas(tit, 900, 168, 960, tit.length > 13 ? 2 : 1) : { l: [], t: 0 }; const alto = r.l.length * r.t * 0.98;
    const cy = !tit ? 1000 : abajo ? 880 : 520 + alto + 60 + 400; const dos = abajo && r.l.length > 1; const zc = abajo ? (dos ? 0.8 : 0.92) : Math.min(1, (1500 - (520 + alto + 40)) / 800);
    k.save(); k.translate(CX, dos ? 840 : abajo || !tit ? cy : 520 + alto + 50 + 400 * zc); k.scale(zc, zc); C[s.tipo](k, s, t, p, plan); k.restore();
    if (s.tipo === 'multitud') { const a = k.createLinearGradient(0, 1210, 0, 1560); a.addColorStop(0, rgba(p.b, 0)); a.addColorStop(0.52, p.b); a.addColorStop(0.6, p.b); a.addColorStop(1, rgba(p.b, 0)); k.fillStyle = a; k.fillRect(-200, 1210, W + 400, 350); }
    const y0 = abajo ? (dos ? 840 + 320 : 880 + 368) + 40 + r.t * 0.76 : 520 + r.t * 0.78; const t0 = s.start + (abajo ? 0.3 : 0.08);
    r.l.forEach((l, j) => metal(k, l, CX, y0 + j * r.t * 0.98, r.t, p, t, t0 + j * 0.16, { calido: j % 2 === 1 || s.calido, fantasma: abajo, paso: Math.min(0.035, 0.5 / l.length) }));
  }
  function marcaTitulares(k, plan, p, t) {
    if (!plan.marca) return; const y = 1640; k.save(); k.globalAlpha *= 0.85; k.font = font(700, 32); medir.font = k.font; const w = medir.measureText(plan.marca).width; k.textAlign = 'center'; k.textBaseline = 'alphabetic'; k.fillStyle = '#e8edfa'; k.fillText(plan.marca, CX, y); k.strokeStyle = rgba(p.d, 0.6); k.lineWidth = 2; for (const s of [-1, 1]) { k.beginPath(); k.moveTo(CX + s * (w / 2 + 18), y - 11); k.lineTo(CX + s * (w / 2 + 78), y - 11); k.stroke(); } k.restore();
  }

  // ============================================================ estilo «presentador»
  const P3 = { fondo: null, cuerpos: [], manos: {} };
  const A3 = path.join(__dirname, 'piezas3d');
  async function cargarEscenario(nombre) {
    const p = PAL[nombre] || PAL.magenta; const tr = TRAJE[nombre] || TRAJE.magenta; const im = (n) => loadImage(path.join(A3, `${n}.webp`));
    const tinte = (c, w, h, img, col) => { const z = createCanvas(w, h); const k = z.getContext('2d'); k.imageSmoothingQuality = 'high'; k.drawImage(img, 0, 0, w, h); k.globalCompositeOperation = 'multiply'; k.fillStyle = col; k.fillRect(0, 0, w, h); k.globalCompositeOperation = 'destination-in'; k.drawImage(img, 0, 0, w, h); return z; };
    const neon = `rgb(${[1, 3, 5].map((i) => parseInt(p.c.slice(i, i + 2), 16)).join(',')})`;
    const junta = (a, b, w, h, col) => { const z = tinte(null, w, h, a, col); const k = z.getContext('2d'); k.globalCompositeOperation = 'lighter'; k.globalAlpha = 0.28; k.drawImage(tinte(null, w, h, a, col), 0, 0); k.globalAlpha = 0.6; const n = tinte(null, w, h, b, neon); k.drawImage(n, 0, 0); k.globalAlpha = 1; k.globalCompositeOperation = 'destination-in'; k.drawImage(a, 0, 0, w, h); return z; };
    const fw = Math.round(1290 * S); const fh = Math.round(2160 * S); const fa = await im('escena_key'); const fb = await im('escena_neon'); const z = tinte(null, fw, fh, fa, '#918eb6'); const zk = z.getContext('2d'); zk.globalCompositeOperation = 'lighter'; zk.drawImage(tinte(null, fw, fh, fb, neon), 0, 0); P3.fondo = z;
    const n = Math.round(760 * S); for (const a of ANGULOS) P3.cuerpos.push(junta(await im(`cuerpo_${a}_key`), await im(`cuerpo_${a}_neon`), n, n, `rgb(${tr})`));
    const m = Math.round(380 * S); for (const x of ['abierta', 'senala']) P3.manos[x] = junta(await im(`mano_${x}_key`), await im(`mano_${x}_neon`), m, m, `rgb(${tr})`);
  }
  // Personaje: (x, y) = suelo bajo los pies, tam = alto aproximado
  function personaje(k, x, y, tam, ang, t, o = {}) {
    const z = tam / 620; const idx = Math.round((clamp(ang, -48, 48) + 48) / 12); const a = (ANGULOS[idx] * Math.PI) / 180; const { boca = 0, gesto = 'normal', p, izq, der, salto = 0, giro = 0, sq = 0 } = o; const resp = Math.sin(t * 2.6) * 0.008;
    k.save(); k.globalAlpha *= 0.55 * (1 - Math.min(0.7, salto / 300)); k.fillStyle = '#000'; k.filter = `blur(${14 * S}px)`; k.beginPath(); k.ellipse(x, y - 6, 190 * z, 34 * z, 0, 0, TAU); k.fill(); k.restore();
    const cuerpo = (kk) => { kk.drawImage(P3.cuerpos[idx], -380, -692, 760, 760); };
    // Reflejo en la tarima
    k.save(); k.translate(x, y - 8); k.scale(z, -z * 0.55); k.globalAlpha *= 0.16; cuerpo(k); k.restore();
    k.save(); k.translate(x, y - salto); k.rotate(giro); k.scale(z * (1 + sq * 0.6 - resp), z * (1 - sq + resp));
    const mano = (m, lado) => { if (!m) return; k.save(); k.translate(m.x * lado, -m.y + Math.sin(t * 2.6 + lado) * 7); k.scale(lado * (m.z || 1), m.z || 1); k.rotate(m.r || 0); k.drawImage(P3.manos[m.pose || 'abierta'], -190, -190, 380, 380); k.restore(); };
    const atras = a > 0.3 ? 1 : a < -0.3 ? -1 : 0; if (atras === 1) mano(der, 1); if (atras === -1) mano(izq, -1); cuerpo(k); if (atras !== 1) mano(der, 1); if (atras !== -1) mano(izq, -1);
    // Cara dibujada sobre el visor
    const cx = Math.sin(a) * 128; const cy = -338; const cw = Math.cos(a); const pest = (t * 0.31) % 1; const ab = pest < 0.035 ? Math.abs(pest - 0.0175) / 0.0175 : 1; const col = p.d; const cara = (l, ex) => {
      l.fillStyle = col; l.strokeStyle = col; l.lineCap = 'round'; l.lineWidth = 15 + ex; const dx = 62 * cw;
      for (const s of [-1, 1]) { const px = cx + s * dx; if (gesto === 'feliz') { l.beginPath(); l.moveTo(px - 24 * cw, cy - 4); l.quadraticCurveTo(px, cy - 42, px + 24 * cw, cy - 4); l.stroke(); } else { const h = (gesto === 'sorpresa' ? 64 : 54) * ab + 5; const w = (gesto === 'sorpresa' ? 48 : 36) * cw; l.beginPath(); l.roundRect(px - w / 2 - ex / 2, cy - 20 - h / 2 - ex / 2, w + ex, h + ex, w / 2); l.fill(); } }
      const by = cy + 46; const bh = gesto === 'sorpresa' ? 26 + boca * 18 : boca * 40; if (bh > 5) { l.beginPath(); l.ellipse(cx, by, (20 + boca * 10) * cw, bh / 2 + 3, 0, 0, TAU); l.fill(); } else { l.lineWidth = 9 + ex; l.beginPath(); l.moveTo(cx - 20 * cw, by - 3); l.quadraticCurveTo(cx, by + 13, cx + 20 * cw, by - 3); l.stroke(); }
    }; glow(k, 26, (l) => cara(l, 6), 0.8); cara(k, 0); k.restore();
  }
  function escenaPresentador(k, plan, s, i, t, p) {
    const u = t - s.start; const n = plan.scenes.length; const solo = s.tipo === 'frase' || s.tipo === 'titulo'; const lado = i % 2 ? 1 : -1; const prevSolo = i ? ['frase', 'titulo'].includes(plan.scenes[i - 1].tipo) : true; const d = s.end - s.start;
    const e = outCubic(prog(u, 0, 0.75)); const pan = lerp(i ? -lado * 60 : 0, lado * 26, e) + Math.sin(t * 0.35) * 14; const z = 1.03 + 0.05 * Math.min(1, u / Math.max(2, d)) + (1 - e) * 0.1;
    k.save(); k.translate(CX, 1100); k.scale(z, z); k.translate(-CX, -1100); k.save(); k.translate(pan * 0.55, 0); k.drawImage(P3.fondo, -105, -240, 1290, 2160); k.restore(); k.fillStyle = 'rgba(8,5,20,.24)'; k.fillRect(-100, -100, W + 200, H + 200);
    if (!solo) {
      const v = outBack(prog(u, 0.05, 0.55)); const pw = 890; const ph = 700; const py = 835; k.save(); k.translate(CX + pan * 0.9, py + (1 - v) * 260); k.rotate(lado * 0.012); k.scale(lerp(0.7, 1, v), lerp(0.7, 1, v)); k.globalAlpha *= prog(u, 0.02, 0.25);
      k.strokeStyle = '#15121f'; k.lineWidth = 22; k.beginPath(); k.moveTo(-250, ph / 2); k.lineTo(-300, ph / 2 + 230); k.moveTo(250, ph / 2); k.lineTo(300, ph / 2 + 230); k.stroke();
      glow(k, 50, (l) => { l.strokeStyle = p.c; l.lineWidth = 22; l.beginPath(); l.roundRect(-pw / 2, -ph / 2, pw, ph, 30); l.stroke(); }, 0.95); k.beginPath(); k.roundRect(-pw / 2, -ph / 2, pw, ph, 30); k.save(); k.clip(); const g1 = k.createRadialGradient(0, 0, 20, 0, 0, 620); g1.addColorStop(0, p.a); g1.addColorStop(1, p.b); k.fillStyle = g1; k.fillRect(-pw / 2, -ph / 2, pw, ph); k.save(); k.translate(0, -42); k.scale(0.74, 0.74); C[s.tipo](k, s, t, p, plan); k.restore(); k.restore(); k.strokeStyle = p.d; k.lineWidth = 7; k.beginPath(); k.roundRect(-pw / 2, -ph / 2, pw, ph, 30); k.stroke(); k.restore();
    } else {
      const ids = [s.objeto, ...(s.extras || [])].filter(Boolean); ids.forEach((id, j) => { const a = prog(u, 0.25 + j * 0.15, 0.7 + j * 0.15); if (a <= 0) return; const an = ids.length === 1 ? -0.9 : -Math.PI + 0.55 + (j * (Math.PI - 1.1)) / (ids.length - 1); objeto(k, id, CX + Math.cos(an) * 400, 1010 + Math.sin(an) * 330 + Math.sin(t * 1.4 + j) * 16, (j ? 180 : 250) * outBack(a), t + j, { halo: 0.5 }); });
    }
    // Llegada con saltos desde la posición anterior
    const xs = solo ? CX : CX + lado * 335; const xp = !i ? CX : prevSolo ? CX : CX - lado * 335; const f = i ? prog(u, 0, 0.75) : 1; const x = lerp(xp, xs, outCubic(f)) + pan; const salto = f < 1 ? Math.abs(Math.sin(f * Math.PI * 2)) * 95 * (1 - f * 0.4) : i ? 0 : Math.abs(Math.sin(prog(u, 0, 0.6) * Math.PI)) * 0; const caida = i ? 0 : (1 - outCubic(prog(u, 0, 0.45))) * 900;
    const env = plan.boca ? plan.boca[Math.min(plan.boca.length - 1, Math.floor(t * 30))] || 0 : 0.35 + 0.35 * Math.sin(t * 17); const mira = f < 0.9 && i ? Math.sign(xs - xp) * 36 : solo ? Math.sin(t * 0.9) * 13 : -lado * (24 + 12 * Math.sin(t * 0.8)); const tam = solo ? 700 : 455;
    const cue = (s.cues || []).some((c) => t > c - 0.15 && t < c + 0.55); const o = { p, boca: env, gesto: s.gesto || 'normal', salto: salto + caida, sq: f < 1 ? 0.05 * Math.cos(f * Math.PI * 4) : 0, giro: Math.sin(t * 2) * 0.012 + (f < 1 ? (xs > xp ? 0.06 : -0.06) * (1 - f) : 0) };
    const reposo = (l) => ({ x: 318, y: 205, r: 2.5, z: 0.72, l }); const saluda = { x: 335, y: 430, r: 0.25 + Math.sin(t * 9) * 0.28, z: 0.86 }; const senala = { x: 325, y: cue ? 440 : 385, r: 0.35, z: 0.9, pose: 'senala' }; const abre = { x: 340, y: 330 + Math.sin(t * 5) * 16, r: 0.9, z: 0.82 };
    if (solo) { o.izq = i === 0 || i === n - 1 ? saluda : abre; o.der = abre; } else if (lado > 0) { o.izq = senala; o.der = reposo(1); } else { o.der = senala; o.izq = reposo(-1); }
    personaje(k, x, 1500, tam, mira, t, o); k.restore();
    // Velo superior e inferior para leer los textos
    poner(k, memo('velo3', () => capa(W, H, (c) => { const a = c.createLinearGradient(0, 0, 0, 520); a.addColorStop(0, 'rgba(6,3,16,.86)'); a.addColorStop(0.6, 'rgba(6,3,16,.5)'); a.addColorStop(1, 'rgba(6,3,16,0)'); c.fillStyle = a; c.fillRect(0, 0, W, 520); const b = c.createLinearGradient(0, 1450, 0, H); b.addColorStop(0, 'rgba(6,3,16,0)'); b.addColorStop(1, 'rgba(6,3,16,.8)'); c.fillStyle = b; c.fillRect(0, 1450, W, 470); })), 0, 0);
    const an = outBack(prog(u, 0.02, 0.4)); const tit = String(s.titular || '').toUpperCase(); if (tit) {
      const ws = tit.split(' '); let l1 = tit; let l2 = ''; if (ws.length > 1) { let b = 1e9; for (let j = 1; j < ws.length; j += 1) { const x1 = ws.slice(0, j).join(' '); const x2 = ws.slice(j).join(' '); const df = Math.abs(x1.length - x2.length); if (df < b) { b = df; l1 = x1; l2 = x2; } } }
      const cursiva = i % 3 === 1 && l2; k.save(); k.translate(CX, 300); k.scale(lerp(0.8, 1, an), lerp(0.8, 1, an)); k.globalAlpha *= prog(u, 0.02, 0.2); k.textAlign = 'center'; k.textBaseline = 'alphabetic'; k.lineJoin = 'round'; const lin = (x, y, fnt, col) => { k.font = fnt; k.strokeStyle = 'rgba(8,4,18,.85)'; k.lineWidth = 16; k.strokeText(x, 0, y); k.fillStyle = col; k.fillText(x, 0, y); };
      lin(l1, l2 ? 0 : 50, font(900, ajustar(l1, 900, 92, 960)), '#fff'); if (l2) { if (cursiva) { const x2 = l2.toLowerCase(); medir.font = '110px Cursiva, CursivaX'; const w = medir.measureText(x2).width; lin(x2, 100, `${Math.min(110, Math.floor((110 * 960) / w))}px Cursiva, CursivaX`, p.c); } else lin(l2, 98, font(900, ajustar(l2, 900, 100, 960)), p.c); } k.restore();
    }
    if (i > 0 && i < n - 1) { const m = n - 2; const w = (760 - (m - 1) * 10) / m; for (let j = 0; j < m; j += 1) { const x0 = 160 + j * (w + 10); k.fillStyle = 'rgba(255,255,255,.28)'; k.beginPath(); k.roundRect(x0, 128, w, 10, 5); k.fill(); const v = j < i - 1 ? 1 : j === i - 1 ? prog(t, s.start, s.end) : 0; if (v > 0) { k.fillStyle = p.c; k.beginPath(); k.roundRect(x0, 128, Math.max(10, w * v), 10, 5); k.fill(); } } if (s.antetitulo) { const a = s.antetitulo.toUpperCase(); const ta = ajustar(a, 700, 32, 640); k.font = font(700, ta); medir.font = k.font; const wa = medir.measureText(a).width + 48; k.fillStyle = p.neon; k.beginPath(); k.roundRect(CX - wa / 2, 160, wa, 52, 26); k.fill(); k.fillStyle = '#fff'; k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillText(a, CX, 188); } }
  }

  // ============================================================ subtítulos
  function preparar(plan) {
    const pres = plan.estilo === 'presentador';
    for (const c of plan.chunks) {
      const tam = pres ? 46 : 70; const sp = pres ? 14 : 18; const tope = pres ? 760 : 940; c.palabras.forEach((f) => { f.txt = pres ? f.w.toUpperCase() : f.w; }); medir.font = font(700, tam); const filas = [[]]; let x = 0;
      for (const f of c.palabras) { const w = medir.measureText(f.txt).width; if (pres && x && x + w > tope) { filas.push([]); x = 0; } f.ww = w; f.x = x; filas[filas.length - 1].push(f); x += w + sp; }
      const an = filas.map((r) => r[r.length - 1].x + r[r.length - 1].ww); const k = Math.min(1, tope / Math.max(...an)); c.k = k; c.w = Math.max(...an) * k; c.n = filas.length; c.tam = tam * k; filas.forEach((r, i) => r.forEach((f) => { f.px = (f.x - an[i] / 2) * k + CX; f.py = i; f.pw = f.ww * k; }));
    }
  }
  function subtitulos(k, plan, t, p) {
    let c = null; for (const x of plan.chunks) if (t >= x.s - 0.06) c = x; if (!c || t > c.e) return; const pres = plan.estilo === 'presentador'; const e = outCubic(prog(t, c.s - 0.06, c.s + 0.08)); k.save(); k.textAlign = 'left'; k.textBaseline = 'alphabetic'; k.globalAlpha *= e;
    let y0 = 345; if (pres) { const h = c.n * 58 + 34; y0 = 1650; k.fillStyle = 'rgba(10,7,20,.86)'; k.beginPath(); k.roundRect(CX - c.w / 2 - 34, y0 - 60, c.w + 68, h, 18); k.fill(); }
    for (const f of c.palabras) { const dicha = t >= f.s - 0.04; const a = prog(t, f.s - 0.04, f.s + 0.08); const y = y0 + f.py * (pres ? 58 : 80); k.font = font(700, c.tam); k.fillStyle = 'rgba(190,200,222,.5)'; if (a < 1) k.fillText(f.txt, f.px, y); if (dicha) { k.save(); k.globalAlpha *= a; k.fillStyle = f.clave ? (pres ? p.c : f.calida ? p.e : p.d) : '#fff'; if (f.clave && !pres) glow(k, 22, (l) => { l.font = font(700, c.tam); l.fillStyle = f.calida ? p.e : p.c; l.fillText(f.txt, f.px, y); }, 0.7); k.fillText(f.txt, f.px, y); if (f.clave && !pres) { k.fillRect(f.px, y + 13, f.pw * outCubic(prog(t, f.s, f.s + 0.25)), 5); } k.restore(); } }
    k.restore();
  }

  // ============================================================ cuadro
  let ilus = -1;
  async function prepararEscena(plan, t) { // carga las ilustraciones de la escena actual y suelta las anteriores
    let i = plan.scenes.findIndex((s) => t < s.end); if (i < 0) i = plan.scenes.length - 1; if (i === ilus) return; plan.scenes.forEach((s, j) => { if (j !== i) s.capas = null; }); const s = plan.scenes[i]; if (s.svg && !s.capas) s.capas = await rasterizar(s.svg, S); ilus = i;
  }
  async function cargar(plan) {
    const ids = [plan.protagonista]; for (const s of plan.scenes) { ids.push(s.objeto, ...(s.extras || []), s.a?.objeto, s.b?.objeto); for (const x of [...(s.puntos || []), ...(s.items || [])]) ids.push(x.objeto); } for (const id of new Set(ids)) await cargarObjeto(id);
    if (plan.estilo === 'presentador') await cargarEscenario(plan.paleta);
  }
  function cuadro(plan, t) {
    const esc = plan.scenes; let i = esc.findIndex((s) => t < s.end); if (i < 0) i = esc.length - 1; const s = esc[i]; const u = t - s.start; const pres = plan.estilo === 'presentador'; const nom = pres ? plan.paleta : s.paleta || plan.paleta; const p = PAL[nom] || PAL.azul; const ult = i === esc.length - 1;
    base(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none'; const sal = ult ? 0 : prog(t, s.end - 0.2, s.end); const ent = i ? prog(u, 0, 0.34) : 1;
    if (pres) { g.save(); escenaPresentador(g, plan, s, i, t, p); g.restore(); base(); const b = Math.max(sal ** 3 * 0.5, i ? (1 - prog(u, 0, 0.22)) * 0.5 : 0); if (b > 0.01) { g.fillStyle = rgba(p.c, b * 0.55); g.fillRect(0, 0, W, H); } } else {
      fondoTitulares(g, p, nom, t, u); const tipo = i % 3; const z = 1 + Math.min(u, 8) * 0.008 + (sal ** 3) * (tipo === 2 ? 0.35 : 1.9) - (1 - outCubic(ent)) * (tipo === 1 ? -0.5 : 0.35);
      // Anillo de luz al entrar
      if (i && u < 0.7) { const v = outCubic(prog(u, 0, 0.7)); glow(g, 50, (l) => { l.strokeStyle = p.c; l.lineWidth = 60 * (1 - v) + 4; l.beginPath(); l.arc(CX, 960, v * 1150, 0, TAU); l.stroke(); }, 1 - v); g.strokeStyle = rgba('#ffffff', (1 - v) * 0.8); g.lineWidth = 5; g.beginPath(); g.arc(CX, 960, v * 1150, 0, TAU); g.stroke(); }
      poner(g, vineta, 0, 0); g.save(); g.globalAlpha = clamp(ent * 1.6) * (1 - sal ** 2); g.translate(CX, 960); g.scale(z, z); if (tipo === 2) g.translate(sal ** 3 * -900 + (i ? (1 - outCubic(ent)) * 500 : 0), 0); g.translate(-CX, -960); escenaTitulares(g, plan, s, i, t, p); g.restore(); base(); g.globalAlpha = 1; marcaTitulares(g, plan, p, t);
      const b = Math.max(sal ** 4 * 0.75, i ? (1 - prog(u, 0, 0.2)) ** 2 * 0.75 : 0); if (b > 0.01) { g.fillStyle = rgba(p.d, b); g.fillRect(0, 0, W, H); }
    }
    base(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; subtitulos(g, plan, t, p);
    if (pres && plan.marca) { g.font = font(700, 30); g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = 'rgba(255,255,255,.7)'; g.fillText(plan.marca, CX, 100); }
    const f = prog(t, plan.total - 0.4, plan.total); if (f > 0) { g.fillStyle = `rgba(0,0,0,${f})`; g.fillRect(0, 0, W, H); }
  }
  return { lienzo, cargar, preparar, prepararEscena, cuadro };
}
module.exports = { crear, W, H, PALETAS: Object.keys(PAL) };
