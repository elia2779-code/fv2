// Lógica pura del video animado: une el texto con los tiempos de la voz, valida las escenas
// que propone la IA y calcula cuándo aparece cada elemento. No dibuja nada.
const { buscarObjeto } = require('./objetos');

const PALETAS = ['azul', 'violeta', 'verde', 'rojo', 'dorado', 'turquesa', 'naranja', 'magenta'];
const ESTILOS = ['titulares', 'presentador'];
const TIPOS = ['ilustracion', 'titulo', 'dato', 'grafica', 'barras', 'lista', 'comparacion', 'tiempo', 'multitud', 'informe', 'telefono', 'fecha', 'frase'];
const GESTOS = ['normal', 'feliz', 'sorpresa'];
const MARCOS = ['libre', 'camara', 'pelicula'];

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
// Guiones y espacios especiales que la fuente dibuja como un cuadrado vacío
const signos = (s) => String(s ?? '').replace(/(?<![\d.,])(\d{1,3})((?:[\u00a0\u2009\u202f]\d{3})+)(?!\d)/g, (_t, a, b) => a + b.replace(/\D/g, ''))
  .replace(/[\u2010-\u2012\u2212]/g, '-').replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '');
const cut = (s, n) => {
  const t = signos(s).replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const c = t.slice(0, n);
  return (c.lastIndexOf(' ') > n * 0.5 ? c.slice(0, c.lastIndexOf(' ')) : c).replace(/[\s,;:.]+$/, '');
};

// ---------------------------------------------------------------- guion -> tramos
function buildBeats(script) {
  const out = [];
  const add = (role, text, keywords) => {
    const t = signos(text).replace(/\s+/g, ' ').trim();
    if (t) out.push({ role, text: t, keywords: Array.isArray(keywords) ? keywords : [] });
  };
  add('gancho', script?.hook);
  for (const s of script?.scenes || []) add('escena', s?.text, s?.keywords);
  add('cierre', script?.cta);
  return out;
}

// ---------------------------------------------------------------- números
const MULT = { mil: 1e3, thousand: 1e3, mille: 1e3, mila: 1e3, tausend: 1e3, k: 1e3, millon: 1e6, millones: 1e6, million: 1e6, millions: 1e6, millionen: 1e6, milhao: 1e6, milhoes: 1e6, milione: 1e6, milioni: 1e6, m: 1e6, billion: 1e9, billions: 1e9, billon: 1e12, billones: 1e12 };

function parseNumeros(text) {
  const nums = [];
  const re = /(\d[\d.,\u00a0\u202f]*\d|\d)\s*([\p{L}]+)?(?:\s+(?:de\s+)?([\p{L}]+))?/gu;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const raw = m[1].replace(/[\u00a0\u202f]/g, '');
    const cands = new Set();
    if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) cands.add(Number(raw.replace(/[.,]/g, '')));
    const dec = raw.replace(/[.,](?=.*[.,])/g, '').replace(',', '.');
    if (Number.isFinite(Number(dec))) cands.add(Number(dec));
    const w1 = MULT[norm(m[2])]; const w2 = MULT[norm(m[3])];
    for (const c of [...cands]) {
      nums.push(c);
      if (w1) nums.push(c * w1);
      if (w1 && w2) nums.push(c * w1 * w2);
    }
    re.lastIndex = m.index + m[1].length;
  }
  return nums;
}

// Solo se dibujan cifras que estén en el guion o en lo investigado (o números muy pequeños, que suelen ir en letra).
function cifraConocida(v, corpus) {
  const n = Math.abs(v);
  if (n <= 12 && Number.isInteger(n)) return true;
  return corpus.some((c) => c === n || (c !== 0 && Math.abs(c - n) / Math.abs(c) < 0.005));
}

function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const neg = /^[-\u2212]/.test(s);
  const all = parseNumeros(s);
  if (!all.length) return null;
  const n = Math.max(...all);
  return neg ? -n : n;
}

// ---------------------------------------------------------------- validación de escenas
function objetoDe(nombre, respaldo) {
  return buscarObjeto(nombre) || buscarObjeto(respaldo) || null;
}

const extrasDe = (raw, objeto) => (Array.isArray(raw.extras) ? raw.extras : []).map((x) => buscarObjeto(x)).filter((x) => x && x !== objeto).slice(0, 3);
const listaDe = (raw, objeto, largo, max) => (Array.isArray(raw.items) ? raw.items : []).map((p) => ({
  texto: cut(typeof p === 'string' ? p : p?.texto ?? p?.nombre, largo), objeto: buscarObjeto(p?.objeto) || objeto,
})).filter((p) => p.texto).slice(0, max);

// Titular corto de respaldo: las palabras con más peso del tramo
const FLOJAS = new Set('que como para pero por con sin los las una uno unos unas del desde hasta esta este esto ese esa hay son fue era mas muy tan asi cada todo toda sobre entre cuando donde the and with from that this are was for you your not have has'.split(' '));
function titularDe(texto) {
  const ws = String(texto).split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}$]+|[^\p{L}\p{N}%°]+$/gu, '')).filter(Boolean);
  const buenas = ws.map((w, i) => ({ w, i, v: /\d/.test(w) || MULT[norm(w)] || FLOJAS.has(norm(w)) || norm(w).length < 4 ? 0 : norm(w).length })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 2).sort((a, b) => a.i - b.i);
  return cut(buenas.map((x) => x.w).join(' '), 22);
}

function escenaSimple(beat, hero) {
  const objs = beat.keywords.map((k) => buscarObjeto(k)).filter(Boolean);
  return { tipo: 'titulo', objeto: objs[0] || hero, extras: objs.slice(1, 3) };
}

function sanitizeScene(raw, beat, hero, corpus) {
  const simple = escenaSimple(beat, hero);
  if (!raw || typeof raw !== 'object') return simple;
  const objeto = objetoDe(raw.objeto, beat.keywords[0]) || hero;
  const unidad = cut(raw.unidad, 8);
  const pares = (list, max, len) => (Array.isArray(list) ? list : []).map((p) => ({
    nombre: cut(p?.nombre ?? p?.etiqueta ?? p?.fecha, len),
    valor: toNumber(p?.valor),
    objeto: buscarObjeto(p?.objeto) || null,
  })).filter((p) => p.nombre && p.valor !== null).slice(0, max);

  switch (raw.tipo) {
    case 'dato': {
      const valor = cut(raw.valor, 12);
      const ns = parseNumeros(valor);
      if (!valor || !ns.length || !ns.some((n) => cifraConocida(n, corpus))) break;
      return { tipo: 'dato', objeto, valor, texto: cut(raw.texto, 42) };
    }
    case 'grafica': {
      const puntos = pares(raw.puntos, 5, 14);
      if (puntos.length < 2 || new Set(puntos.map((p) => p.valor)).size < 2) break;
      if (!puntos.every((p) => cifraConocida(p.valor, corpus))) break;
      return { tipo: 'grafica', objeto, unidad, puntos };
    }
    case 'barras': {
      const items = pares(raw.puntos || raw.items, 5, 22);
      if (items.length < 2 || items.some((p) => p.valor < 0) || !items.some((p) => p.valor > 0)) break;
      if (!items.every((p) => cifraConocida(p.valor, corpus))) break;
      return { tipo: 'barras', objeto, unidad, puntos: items };
    }
    case 'lista': {
      const items = (Array.isArray(raw.items) ? raw.items : []).map((p) => ({
        texto: cut(typeof p === 'string' ? p : p?.texto ?? p?.nombre, 30),
        objeto: buscarObjeto(p?.objeto) || objeto,
      })).filter((p) => p.texto).slice(0, 4);
      if (items.length < 2) break;
      return { tipo: 'lista', objeto, items };
    }
    case 'comparacion': {
      const lados = [raw.a, raw.b].map((p) => ({
        nombre: cut(p?.nombre, 16), valor: cut(p?.valor, 11), objeto: buscarObjeto(p?.objeto),
      }));
      if (lados.some((l) => !l.nombre || !l.objeto)) break;
      if (lados.some((l) => { const ns = parseNumeros(l.valor); return ns.length && !ns.some((n) => cifraConocida(n, corpus)); })) {
        lados.forEach((l) => { l.valor = ''; });
      }
      if (!lados[0].valor || !lados[1].valor) lados.forEach((l) => { l.valor = ''; });
      return { tipo: 'comparacion', objeto, a: lados[0], b: lados[1] };
    }
    case 'tiempo': {
      const items = (Array.isArray(raw.items) ? raw.items : []).map((p) => ({
        fecha: cut(p?.fecha, 10), texto: cut(p?.texto, 36), objeto: buscarObjeto(p?.objeto) || objeto,
      })).filter((p) => p.fecha && p.texto).slice(0, 4);
      if (items.length < 2) break;
      if (items.some((p) => { const ns = parseNumeros(p.fecha); return ns.length && !ns.some((n) => cifraConocida(n, corpus)); })) break;
      return { tipo: 'tiempo', objeto, items };
    }
    case 'frase': return { tipo: 'frase', objeto, extras: extrasDe(raw, objeto) };
    case 'ilustracion': {
      const dibujo = cut(raw.dibujo, 400);
      if (dibujo.length < 12) break;
      return { tipo: 'ilustracion', objeto, dibujo, marco: MARCOS.includes(raw.marco) ? raw.marco : 'libre' };
    }
    case 'multitud': {
      const valor = cut(raw.valor, 9); const ns = parseNumeros(valor);
      if (valor && (!ns.length || !ns.some((n) => cifraConocida(n, corpus)))) break;
      return { tipo: 'multitud', objeto, valor, texto: cut(raw.texto, 24) };
    }
    case 'informe': {
      const items = listaDe(raw, objeto, 30, 5); const titulo = cut(raw.titulo, 30);
      if (items.length < 2 || !titulo) break;
      return { tipo: 'informe', objeto, titulo, items };
    }
    case 'telefono': {
      const items = listaDe(raw, objeto, 44, 3);
      if (!items.length) break;
      return { tipo: 'telefono', objeto, items };
    }
    case 'fecha': {
      const fecha = cut(raw.fecha, 6); const ns = parseNumeros(fecha);
      if (!fecha || !ns.length || !ns.some((n) => cifraConocida(n, corpus))) break;
      return { tipo: 'fecha', objeto, fecha, texto: cut(raw.texto, 14) };
    }
    case 'titulo': {
      return { tipo: 'titulo', objeto, extras: extrasDe(raw, objeto) };
    }
    default:
  }
  return { ...simple, objeto: objeto || simple.objeto };
}

function sanitizeStoryboard(raw, script, facts = '') {
  const beats = buildBeats(script);
  const src = raw && typeof raw === 'object' ? raw : {};
  const all = beats.flatMap((b) => b.keywords);
  const hero = [src.protagonista, ...all, 'sparkles'].map((x) => buscarObjeto(x)).find(Boolean);
  const corpus = parseNumeros(`${beats.map((b) => b.text).join(' . ')} . ${facts}`);
  const list = Array.isArray(src.escenas) ? src.escenas : [];
  const primera = PALETAS.includes(src.paleta) ? src.paleta : 'azul';
  const giro = [primera, ...PALETAS.filter((x) => x !== primera)];
  let previa = '';
  const escenas = beats.map((b, i) => {
    const q = list[i] && typeof list[i] === 'object' ? list[i] : {};
    const s = sanitizeScene(list[i], b, hero, corpus);
    // Un titular con una cifra que no está en los datos no se muestra
    let titular = cut(q.titular, 24);
    if (!titular || parseNumeros(titular).some((n) => !cifraConocida(n, corpus))) titular = titularDe(b.text);
    // Color distinto al de la escena anterior
    let paleta = PALETAS.includes(q.paleta) ? q.paleta : giro[i % giro.length];
    if (paleta === previa) paleta = giro.find((x) => x !== previa && x !== paleta) || paleta;
    previa = paleta;
    return {
      ...s, titular, antetitulo: cut(q.antetitulo, 28), paleta, gesto: GESTOS.includes(q.gesto) ? q.gesto : i === 0 ? 'sorpresa' : i === beats.length - 1 ? 'feliz' : 'normal',
      resaltar: (Array.isArray(q.resaltar) ? q.resaltar : []).map((x) => cut(x, 24)).filter(Boolean).slice(0, 3),
    };
  });
  return {
    paleta: primera,
    protagonista: hero,
    escenas,
  };
}

// ---------------------------------------------------------------- texto <-> tiempos de la voz
// El texto de los subtítulos sale siempre del guion (con tildes y signos). Los tiempos salen de la voz:
// se emparejan las palabras iguales y las que no coinciden se reparten entre sus vecinas.
function alignWords(tokens, words, duration) {
  const n = tokens.length;
  const ws = (words || []).filter((w) => w && Number.isFinite(Number(w.start))).map((w) => ({ k: norm(w.w), s: Number(w.start), e: Number(w.end) || Number(w.start) }));
  const a = tokens.map(norm);
  const m = ws.length;
  const match = new Array(n).fill(-1);
  if (m) {
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) {
      L[i][j] = a[i] && a[i] === ws[j].k ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
    let i = 0; let j = 0;
    while (i < n && j < m) {
      if (a[i] && a[i] === ws[j].k) { match[i] = j; i += 1; j += 1; } else if (L[i + 1][j] >= L[i][j + 1]) i += 1; else j += 1;
    }
  }
  const out = tokens.map((t, i) => (match[i] >= 0 ? { s: ws[match[i]].s, e: ws[match[i]].e } : null));
  const total = Number(duration) || (m ? ws[m - 1].e : n * 0.4);
  const first = m ? ws[0].s : 0;
  const last = m ? Math.min(total, Math.max(...ws.map((w) => w.e))) : total;
  let i = 0;
  while (i < n) {
    if (out[i]) { i += 1; continue; }
    let j = i; while (j < n && !out[j]) j += 1;
    const from = i ? out[i - 1].e : first;
    const to = Math.max(from, j < n ? out[j].s : last);
    const w = tokens.slice(i, j).map((t) => t.length + 2);
    const sum = w.reduce((x, y) => x + y, 0);
    let c = from;
    for (let k = i; k < j; k += 1) { const d = ((to - from) * w[k - i]) / sum; out[k] = { s: c, e: c + d }; c += d; }
    i = j;
  }
  for (let k = 0; k < n; k += 1) {
    if (k && out[k].s < out[k - 1].s) out[k].s = out[k - 1].s;
    if (out[k].e < out[k].s) out[k].e = out[k].s;
  }
  return out;
}

function tokenize(text) {
  const raw = String(text).split(/\s+/).filter(Boolean);
  const out = [];
  for (const t of raw) {
    if (norm(t) || !out.length) out.push(t); else out[out.length - 1] += ` ${t}`; // signos sueltos
  }
  return out;
}

const COLA = 1.3; // segundos finales sin voz

function buildTimeline({ script, storyboard, words, duration, estilo = 'titulares' }) {
  const beats = buildBeats(script);
  const tokens = []; const owner = [];
  beats.forEach((b, i) => tokenize(b.text).forEach((t) => { tokens.push(t); owner.push(i); }));
  const times = alignWords(tokens, words, duration);
  const total = Number(duration) + COLA;
  const flat = tokens.map((t, i) => ({ w: t, s: times[i].s, e: times[i].e, b: owner[i] }));
  const scenes = beats.map((b, i) => {
    const mine = flat.filter((f) => f.b === i);
    return { ...(storyboard.escenas[i] || escenaSimple(b, storyboard.protagonista)), palabras: mine, voz: mine[0].s, start: 0, end: 0 };
  });
  scenes.forEach((s, i) => { s.start = i ? Math.max(scenes[i - 1].start + 0.5, s.voz - 0.12) : 0; });
  scenes.forEach((s, i) => { s.end = i < scenes.length - 1 ? scenes[i + 1].start : total; });
  scenes.forEach((s) => { s.cues = cuesFor(s); });
  marcarClaves(scenes);
  return { scenes, chunks: captionChunks(flat, estilo === 'presentador' ? 40 : 24), total };
}

// Palabras que van en color en los subtítulos: las que pide la IA y las cifras
function marcarClaves(scenes) {
  for (const s of scenes) {
    const ks = new Set((s.resaltar || []).flatMap((x) => x.split(' ').map(norm)).filter((x) => x.length > 2 && !FLOJAS.has(x)));
    let n = 0;
    s.palabras.forEach((p, i) => { const num = /\d/.test(p.w); if ((num || ks.has(norm(p.w))) && n < 4) { p.clave = true; p.calida = num; n += 1; } if (i && MULT[norm(p.w)] && s.palabras[i - 1].calida) { p.clave = true; p.calida = true; } });
  }
}

// Momento en que se nombra cada elemento; si no se nombra, se reparten por la escena.
function cuesFor(s) {
  const dur = s.end - s.start;
  const lim = s.end - Math.min(1.1, dur * 0.28);
  const keys = {
    dato: () => [[s.valor]],
    grafica: () => s.puntos.map((p) => [p.valor, p.nombre]),
    barras: () => s.puntos.map((p) => [p.nombre, p.valor]),
    lista: () => s.items.map((p) => [p.texto]),
    comparacion: () => [[s.a.nombre], [s.b.nombre]],
    tiempo: () => s.items.map((p) => [p.fecha, p.texto]),
    frase: () => (s.extras || []).map(() => []),
    multitud: () => [[s.valor || s.texto]],
    informe: () => s.items.map((p) => [p.texto]),
    telefono: () => s.items.map((p) => [p.texto]),
    fecha: () => [[s.fecha]],
    titulo: () => (s.extras || []).map(() => []),
  }[s.tipo]?.() || [];
  const n = keys.length;
  let from = 0;
  const found = keys.map((ks) => {
    for (const k of ks) {
      const num = typeof k === 'number' ? Math.abs(k) : null;
      const parts = String(k).split(' ').map(norm).filter((x) => x.length > 2 || /\d/.test(x));
      for (let i = from; i < s.palabras.length; i += 1) {
        const w = norm(s.palabras[i].w);
        const ctx = s.palabras.slice(i, i + 3).map((p) => p.w).join(' ');
        const ok = num !== null ? /^\D*\d/.test(s.palabras[i].w) && parseNumeros(ctx).slice(0, 4).includes(num) : parts.includes(w);
        if (ok) { from = i + 1; return s.palabras[i].s; }
      }
    }
    return null;
  });
  const cues = found.map((c, i) => c ?? s.start + 0.45 + ((lim - s.start - 0.45) * i) / Math.max(1, n));
  // Orden y separación mínima, siempre dentro de la escena
  const gap = Math.min(0.35, (lim - s.start) / (n + 1));
  for (let i = 0; i < n; i += 1) cues[i] = Math.max(cues[i], i ? cues[i - 1] + gap : s.start + 0.25);
  for (let i = n - 1; i >= 0; i -= 1) cues[i] = Math.min(cues[i], lim - (n - 1 - i) * gap);
  return cues.map((c) => Math.max(c, s.start + 0.1));
}

function captionChunks(flat, max) {
  // Frases (por signos o cambio de escena) y, dentro, trozos de largo parecido para no dejar palabras sueltas
  const frases = []; let cur = [];
  flat.forEach((f, i) => {
    cur.push(f); const next = flat[i + 1]; const largo = cur.reduce((a, x) => a + x.w.length + 1, 0);
    if (!next || next.b !== f.b || /[.!?\u2026]$/.test(f.w) || (/[,;:]$/.test(f.w) && largo > max * 0.5)) { frases.push(cur); cur = []; }
  });
  const out = [];
  for (const fr of frases) {
    const tot = fr.reduce((a, x) => a + x.w.length + 1, 0); const k = Math.max(1, Math.ceil(tot / max)); let ac = 0; let trozo = []; let n = 1;
    fr.forEach((x) => { const l = x.w.length + 1; if (trozo.length && n < k && ac + l / 2 > (tot * n) / k) { out.push(trozo); trozo = []; n += 1; } trozo.push(x); ac += l; });
    if (trozo.length) out.push(trozo);
  }
  return out.map((c, i) => ({ palabras: c, s: c[0].s, e: Math.min(c[c.length - 1].e + 0.9, i < out.length - 1 ? out[i + 1][0].s : Infinity) }));
}

module.exports = {
  PALETAS, ESTILOS, TIPOS, GESTOS, buildBeats, sanitizeStoryboard, buildTimeline, alignWords, parseNumeros, norm, signos,
};
