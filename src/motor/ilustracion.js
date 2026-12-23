// Ilustraciones vectoriales (SVG) que dibuja la IA: se limpian, se separan por capas y cada capa se anima.
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const ANCHO = 1000; const ALTO = 800;
const ANIMS = ['aparece', 'sube', 'baja', 'crece', 'izquierda', 'derecha', 'flota', 'gira', 'late', 'vuela', 'fijo'];
const MAX = 70000;

// Solo formas y degradados: sin código, imágenes, texto, filtros ni enlaces externos
const PERMITIDAS = new Set(['svg', 'g', 'defs', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'use', 'mask', 'title', 'desc']);

function limpiarSvg(texto) {
  let s = String(texto || '');
  const a = s.search(/<svg[\s>]/i); const b = s.toLowerCase().lastIndexOf('</svg>');
  if (a < 0 || b < a) return null;
  s = s.slice(a, b + 6);
  if (s.length > MAX) return null;
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!(?:DOCTYPE|ENTITY)[^>]*>/gi, '')
    .replace(/<(script|style|foreignObject|text|filter|image|animate\w*|set|iframe|a|metadata|pattern|marker|symbol)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<(\/?)([a-zA-Z][\w:-]*)([^<>]*)>/g, (m, cierre, tag, attrs) => {
    if (!PERMITIDAS.has(tag.toLowerCase())) return '';
    if (cierre) return `</${tag}>`;
    const limpios = attrs.replace(/\s(on\w+|filter|style|class|font-[\w-]+)\s*=\s*("[^"]*"|'[^']*')/gi, (x, n, v) => (n.toLowerCase() === 'style' && !/url\((?!["']?#)|expression|@import|filter/i.test(v) ? x : ''))
      .replace(/\s(?:xlink:)?href\s*=\s*("[^"]*"|'[^']*')/gi, (x, v) => (/^["']#[\w-]+["']$/.test(v) ? ` href=${v}` : ''))
      .replace(/url\((?!["']?#)[^)]*\)/gi, 'none');
    return `<${tag}${limpios}>`;
  });
  return s;
}

// Divide el SVG en sus grupos principales <g>. Los <defs> se comparten.
function capasDe(svg) {
  const abre = svg.match(/^<svg[^>]*>/i); if (!abre) return null;
  const cuerpo = svg.slice(abre[0].length, svg.lastIndexOf('</svg'));
  const defs = (cuerpo.match(/<defs\b[\s\S]*?<\/defs>/gi) || []).join('');
  const resto = cuerpo.replace(/<defs\b[\s\S]*?<\/defs>/gi, '');
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^<>]*?)(\/?)>/g; const capas = []; let nivel = 0; let ini = -1; let attrs = ''; let m;
  while ((m = re.exec(resto))) {
    if (/^(title|desc)$/i.test(m[2])) continue;
    if (m[1]) { nivel -= 1; if (nivel < 0) return null; if (nivel === 0 && ini >= 0) { capas.push({ x: resto.slice(ini, re.lastIndex), attrs }); ini = -1; } } else if (m[4]) { if (nivel === 0) capas.push({ x: m[0], attrs: m[3] }); } else { if (nivel === 0) { ini = m.index; attrs = m[3]; } nivel += 1; }
  }
  if (nivel !== 0) return null;
  const vb = (abre[0].match(/viewBox\s*=\s*["']([^"']+)/i)?.[1] || `0 0 ${ANCHO} ${ALTO}`).trim().split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n)) || vb[2] <= 0 || vb[3] <= 0) return null;
  // Formas sueltas seguidas sin grupo: se juntan para no tener decenas de capas
  const out = [];
  for (const c of capas) {
    const anim = c.attrs.match(/data-anim\s*=\s*["']([\w-]+)/i)?.[1]; const esG = /^<g[\s>]/i.test(c.x); const prev = out[out.length - 1];
    if (!esG && prev && !prev.g) prev.x += c.x; else out.push({ x: c.x, anim: ANIMS.includes(anim) ? anim : null, g: esG });
  }
  while (out.length > 12) { const u = out.pop(); out[out.length - 1].x += u.x; }
  const doc = (x) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO}" height="${ALTO}" viewBox="${vb.join(' ')}" preserveAspectRatio="xMidYMid meet">${defs}${x}</svg>`);
  return out.map((c, i) => ({ svg: doc(c.x), anim: c.anim || (i === 0 ? 'fijo' : ['crece', 'sube', 'aparece'][i % 3]) }));
}

// Convierte cada capa en imagen recortada a su contenido
async function rasterizar(texto, escala = 1) {
  const svg = limpiarSvg(texto); const capas = svg && capasDe(svg); if (!capas || !capas.length) return null;
  const out = []; const W = Math.round(ANCHO * escala); const H = Math.round(ALTO * escala);
  for (const c of capas) {
    let img; try { img = await loadImage(c.svg); } catch { continue; }
    const cv = createCanvas(W, H); cv.getContext('2d').drawImage(img, 0, 0, W, H);
    const mini = createCanvas(125, 100); const mk = mini.getContext('2d'); mk.drawImage(cv, 0, 0, 125, 100); const d = mk.getImageData(0, 0, 125, 100).data;
    let x0 = 125; let y0 = 100; let x1 = -1; let y1 = -1; let n = 0;
    for (let y = 0; y < 100; y += 1) for (let x = 0; x < 125; x += 1) if (d[(y * 125 + x) * 4 + 3] > 10) { n += 1; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (!n) continue;
    const bx = Math.max(0, (x0 - 1) * 8); const by = Math.max(0, (y0 - 1) * 8); const bw = Math.min(ANCHO, (x1 + 2) * 8) - bx; const bh = Math.min(ALTO, (y1 + 2) * 8) - by;
    const rec = createCanvas(Math.ceil(bw * escala), Math.ceil(bh * escala)); rec.getContext('2d').drawImage(cv, -bx * escala, -by * escala);
    out.push({ img: rec, x: bx, y: by, w: bw, h: bh, anim: c.anim, area: n / 12500 });
  }
  return out.length ? out : null;
}

// ¿Sirve el dibujo? Tiene que verse, tener varias piezas y ocupar una parte razonable
async function validarIlustracion(texto) {
  try {
    const c = await rasterizar(texto, 0.25);
    if (!c || c.length < 2) return null;
    const x0 = Math.min(...c.map((q) => q.x)); const x1 = Math.max(...c.map((q) => q.x + q.w)); const y0 = Math.min(...c.map((q) => q.y)); const y1 = Math.max(...c.map((q) => q.y + q.h));
    if ((x1 - x0) * (y1 - y0) < ANCHO * ALTO * 0.2) return null;
    return limpiarSvg(texto);
  } catch { return null; }
}

module.exports = { limpiarSvg, capasDe, rasterizar, validarIlustracion, ANCHO, ALTO, ANIMS };
