// Prepara el guion para la voz. En pantalla se ve "1986" y la voz recibe "mil novecientos ochenta y seis":
// así ninguna voz lee cifras dígito a dígito, junta números con nombres ni se salta símbolos.
const { comoSuena } = require('./pronunciacion');
const { alignWords, parseNumeros, signos } = require('./motor/plan');

const UNI = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const DEC = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const CEN = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

function menorDeMil(n) {
  if (n < 30) return UNI[n];
  if (n < 100) return DEC[Math.floor(n / 10)] + (n % 10 ? ` y ${UNI[n % 10]}` : '');
  if (n === 100) return 'cien';
  return CEN[Math.floor(n / 100)] + (n % 100 ? ` ${menorDeMil(n % 100)}` : '');
}
// "uno" se acorta delante de lo que cuenta: un, veintiún, treinta y un
const corto = (s) => s.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');
const femenino = (s) => s.replace(/uno$/, 'una').replace(/uno mil/, 'una mil').replace(/cientos/g, 'cientas').replace(/quinientos/g, 'quinientas');

function menorDeMillon(n) {
  const m = Math.floor(n / 1000); const r = n % 1000;
  if (!m) return menorDeMil(r);
  return `${m === 1 ? 'mil' : `${corto(menorDeMil(m))} mil`}${r ? ` ${menorDeMil(r)}` : ''}`;
}
function enLetras(n) {
  if (n < 1e6) return menorDeMillon(n);
  if (n >= 1e12) {
    const b = Math.floor(n / 1e12); const r = n % 1e12;
    return `${b === 1 ? 'un billón' : `${corto(enLetras(b))} billones`}${r ? ` ${enLetras(r)}` : ''}`;
  }
  const m = Math.floor(n / 1e6); const r = n % 1e6;
  return `${m === 1 ? 'un millón' : `${corto(menorDeMillon(m))} millones`}${r ? ` ${menorDeMillon(r)}` : ''}`;
}

const limpiarSignos = (s) => signos(s).replace(/[\u00a0\u2007\u2009\u200a\u202f]/g, ' ');

const NUM = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?`;
function leerNumero(raw) {
  let s = raw; let sep = '';
  const miles = s.match(/^(\d{1,3}(?:([.,])\d{3})(?:\2\d{3})*)(?:([.,])(\d{1,2}))?$/);
  if (miles && miles[1][0] !== '0' && miles[3] !== miles[2]) return { ent: Number(miles[1].replace(/[.,]/g, '')), dec: miles[4] || '', sep: miles[3] || '' };
  const m = s.match(/^(\d+)(?:([.,])(\d+))?$/); if (!m) return null;
  sep = m[2] || ''; s = m[1];
  if (s.length > 15 || (s.length > 1 && s[0] === '0')) return null;
  return { ent: Number(s), dec: m[3] || '', sep };
}
function decir(raw) {
  const n = leerNumero(raw);
  // "007" se dice cifra a cifra
  if (!n) return /^0\d+$/.test(raw) ? [...raw].map((d) => UNI[d]).join(' ') : null;
  if (!n.dec) return enLetras(n.ent);
  const ceros = n.dec.match(/^0*/)[0]; const resto = n.dec.slice(ceros.length);
  const cola = [...ceros].map(() => 'cero').concat(resto ? [resto.length > 3 ? [...resto].map((d) => UNI[d]).join(' ') : enLetras(Number(resto))] : []).join(' ');
  return `${enLetras(n.ent)} ${n.sep === ',' ? 'coma' : 'punto'} ${cola}`;
}

const MONEDA = { $: ['dólar', 'dólares'], 'US$': ['dólar', 'dólares'], '€': ['euro', 'euros'], '£': ['libra', 'libras'] };
const ES_MONEDA = /^(d[oó]lar(es)?|pesos?|euros?|libras?|usd|reales|soles|yenes)$/i;
const MULT = /^(mil|mill[oó]n|millones|bill[oó]n|billones)$/i;
const MESES = /^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre)$/i;
const UNIDADES = {
  km: ['kilómetro', 'kilómetros'], m: ['metro', 'metros'], cm: ['centímetro', 'centímetros'], mm: ['milímetro', 'milímetros'], kg: ['kilo', 'kilos'], g: ['gramo', 'gramos'], mg: ['miligramo', 'miligramos'],
  'km/h': ['kilómetro por hora', 'kilómetros por hora'], 'm/s': ['metro por segundo', 'metros por segundo'], '°C': ['grado Celsius', 'grados Celsius'], 'ºC': ['grado Celsius', 'grados Celsius'],
  '°F': ['grado Fahrenheit', 'grados Fahrenheit'], '°': ['grado', 'grados'], s: ['segundo', 'segundos'], min: ['minuto', 'minutos'], h: ['hora', 'horas'], '%': ['por ciento', 'por ciento'],
};
const SUFIJO = { K: 'mil', M: 'millones', B: 'mil millones' };
const MASC_A = /^(d[ií]as?|planetas?|problemas?|sistemas?|programas?|mapas?|kilogramas?|idiomas?|temas?|climas?|poemas?|astronautas?|atletas?|artistas?|cient[ií]fic[oa]s?|turistas?|especialistas?|cometas?|dilemas?|s[ií]ntomas?|a|la|las|para|hasta|hacia|contra|era|cada)$/i;
const FEM = /(as|a|ci[oó]n|ciones|si[oó]n|siones|dad|dades|tud|tudes)$/i;
const FEM_E = /^(veces|vez|naves|noches|partes|clases|torres|series|muertes|redes|flores|im[aá]genes|mujeres|calles|fases)$/i;
const esFem = (w) => Boolean(w) && !MASC_A.test(w) && (FEM.test(w) || FEM_E.test(w));

const partir = (t) => { const m = t.match(/^([¿¡"'«“‘([]*)(.*?)([.,;:!?…"'»”’)\]]*)$/su); return { pre: m[1], x: m[2], post: m[3] }; };

// Devuelve [{ o: palabra del guion, d: lo que se dice }]
function prepararEs(texto, pron) {
  const toks = limpiarSignos(texto).split(/\s+/).filter(Boolean).map((t) => ({ o: t, ...partir(t) }));
  const w = (i) => toks[i]?.x || '';
  // Mientras no haya un signo entre medias, dos palabras van seguidas
  const sigue = (i) => (toks[i] && !toks[i].post && /[\p{L}\p{N}°%]/u.test(w(i + 1)) ? w(i + 1) : '');
  toks.forEach((t) => { t.d = t.x; });

  toks.forEach((t, i) => {
    if (/^[—–-]+$/.test(t.o)) { t.d = ''; if (i && !toks[i - 1].post) toks[i - 1].post = ','; return; }
    const x = t.x; let m;
    const suena = comoSuena(x, pron); if (suena) { t.d = suena; return; }
    const sig = sigue(i);
    // Rangos y marcadores: 4-5, 1981-2011, 10-12%
    if ((m = x.match(/^(\d+)[-–](\d+)(%?)$/)) && decir(m[1]) && decir(m[2])) {
      const a = Number(m[1]); const b = Number(m[2]);
      const f = esFem(sig) && !m[3] ? femenino : m[3] || !sig || /^(a|al|de|en|por|y|o)$/i.test(sig) ? (s) => s : corto;
      t.d = `${f(decir(m[1]))} ${/^entre$/i.test(w(i - 1)) ? 'y' : b === a + 1 ? 'o' : 'a'} ${f(decir(m[2]))}${m[3] ? ' por ciento' : ''}`; return;
    }
    // Siglas con número: STS-135, F-16, A320
    if ((m = x.match(/^(\p{L}+)-?(\d+)$/u)) && decir(m[2])) { t.d = `${m[1]} ${decir(m[2])}`; return; }
    if ((m = x.match(/^#(\d+)$/)) && decir(m[1])) { t.d = `número ${decir(m[1])}`; return; }
    m = x.match(new RegExp(String.raw`^([-+]?)(US\$|[$€£])?([-+]?)(${NUM})(US\$|[$€£])?([KMB]|km\/h|m\/s|[°º][CF]|°|%|km|cm|mm|kg|mg|min|[mgshGD])?$`, 'u'));
    if (!m) return;
    const signo = m[1] || m[3]; const mon = MONEDA[m[2] || m[5]]; let suf = m[6] || '';
    let dicho = decir(m[4]); if (!dicho) return;
    const uno = m[4] === '1'; const n = leerNumero(m[4]);
    const antes = signo === '-' ? 'menos ' : signo === '+' ? 'más ' : '';
    if (/^[GD]$/.test(suf) || (suf === 'K' && !mon && n.ent <= 16)) { t.d = `${antes}${dicho} ${suf}`; return; } // 5G, 3D, 4K
    // Dinero con céntimos: $1.50
    if (mon && n && n.dec.length === 2 && !suf && !MULT.test(sig)) { t.d = `${antes}${corto(enLetras(n.ent))} ${mon[n.ent === 1 ? 0 : 1]} con ${corto(enLetras(Number(n.dec)))}`; return; }
    if (SUFIJO[suf]) {
      dicho = suf === 'K' && uno ? 'mil' : `${corto(dicho)} ${suf === 'M' && uno ? 'millón' : SUFIJO[suf]}`;
      t.d = antes + dicho + (mon && !ES_MONEDA.test(sig) ? `${suf === 'K' ? '' : ' de'} ${mon[1]}` : ''); return;
    }
    if (suf && UNIDADES[suf]) { t.d = `${antes}${suf === '%' ? dicho : corto(dicho)} ${UNIDADES[suf][uno ? 0 : 1]}`; return; }
    // Lo contado va detrás: 135 misiones, 200 mil personas, $15 millones
    let j = i; while (!toks[j].post && MULT.test(w(j + 1))) j += 1;
    const conMult = j > i; const conMillon = conMult && /^(mill|bill)/i.test(w(j)); const contado = sigue(j);
    if (mon) {
      dicho = corto(dicho);
      const moneda = mon[uno && !conMult ? 0 : 1]; const ya = ES_MONEDA.test(contado) || (contado === 'de' && ES_MONEDA.test(w(j + 2)));
      if (!ya) { if (conMult) toks[j].cola = `${conMillon ? 'de ' : ''}${moneda}`; else dicho += ` ${moneda}`; }
    } else if (!conMult && uno && sig === 'de' && MESES.test(w(i + 2))) dicho = 'primero';
    else if (!conMult && UNIDADES[sig] && !/^[aeyo]$/.test(sig)) { dicho = corto(dicho); toks[i + 1].unidad = UNIDADES[sig][uno ? 0 : 1]; }
    else if (!conMillon && esFem(contado)) dicho = conMult && n.ent % 10 === 1 ? femenino(corto(dicho)) : femenino(dicho);
    else if (conMult || (sig && !/^(de|del|al?|en|y|o|por|se|fue|es|la|el|los|las|con|para|que|más|hasta)$/i.test(sig))) dicho = corto(dicho);
    t.d = antes + dicho;
    // "En 2003 Columbia…" necesita su coma; si no, la voz lo dice de un tirón
    const inicio = i === 1 || /[.!?…]/.test(toks[i - 2]?.post || '');
    if (inicio && /^En$/.test(w(i - 1)) && /^(1\d|20)\d\d$/.test(x) && !t.post && sig && !MULT.test(sig) && !/^(y|o|a|al|hasta|de|euros|dólares|pesos)$/i.test(sig) && !UNIDADES[sig]) t.post = ',';
  });

  return toks.map((t) => {
    const cuerpo = [t.unidad || t.d, t.cola].filter(Boolean).join(' ');
    return { o: t.o, d: cuerpo ? `${t.pre}${cuerpo}${t.post}` : '' };
  });
}

// Texto para la voz + cómo volver al guion. En otros idiomas solo se limpian los signos.
function prepararVoz(texto, language = 'es', pron = {}) {
  const partes = language === 'es' ? prepararEs(texto, pron) : limpiarSignos(texto).split(/\s+/).filter(Boolean).map((t) => ({ o: t, d: t }));
  return { texto: partes.map((p) => p.d).filter(Boolean).join(' '), partes };
}

// La voz devuelve tiempos de lo que dijo; aquí pasan a las palabras del guion, que son las de los subtítulos
function tiemposDelGuion(partes, words, duration) {
  if (!Array.isArray(words) || !words.length || partes.every((p) => p.o === p.d)) return words;
  const sueltas = words.flatMap((x) => {
    const ps = String(x.w).split(/\s+/).filter(Boolean); if (ps.length < 2) return [x];
    const tot = ps.reduce((a, p) => a + p.length, 0); let c = Number(x.start); const largo = Number(x.end) - c;
    return ps.map((p) => { const d = (largo * p.length) / tot; const r = { w: p, start: c, end: c + d }; c += d; return r; });
  });
  const dichas = []; const dueno = [];
  partes.forEach((p, i) => p.d.split(/\s+/).filter(Boolean).forEach((t) => { dichas.push(t); dueno.push(i); }));
  const ts = alignWords(dichas, sueltas, duration); const out = [];
  partes.forEach((p, i) => {
    const a = dueno.indexOf(i); if (a < 0) return;
    out.push({ w: p.o, start: ts[a].s, end: ts[dueno.lastIndexOf(i)].e });
  });
  return out;
}

// La IA a veces "quita el separador" de un decimal: 1.5 mil millones acaba como 15 millones.
// Si la cifra del guion no está en los datos pero sí esa misma sin el punto, se recupera la original.
function corregirCifras(texto, facts) {
  const limpio = limpiarSignos(texto); const datos = limpiarSignos(facts); const corpus = parseNumeros(datos);
  const originales = new Map();
  for (const m of datos.matchAll(/(\d+)([.,])(\d{1,2})(?!\d)(?:\s+(mil millones|millones|mil))?/gi)) {
    const k = m[1] + m[3]; const v = `${m[1]}${m[2]}${m[3]}${m[4] ? ` ${m[4].toLowerCase()}` : ''}`;
    originales.set(k, originales.has(k) && originales.get(k) !== v ? null : v); // dos posibles: no se toca
  }
  const factor = { 'mil millones': 1e9, millones: 1e6, mil: 1e3 };
  return limpio.replace(/(\$?)(?<![\d.,-])(\d{2,})(?![\d]|[.,-]\d)(?:\s+(mil millones|millones|mil)(?!\p{L}))?/giu, (todo, signo, n, mult) => {
    const bien = originales.get(n);
    // Solo cantidades grandes o de dinero: "12 personas" no tiene nada que ver con "1.2 mil millones"
    return !bien || !(signo || mult) || corpus.includes(Number(n) * (factor[mult?.toLowerCase()] || 1)) ? todo : signo + bien;
  });
}

// Antes de publicar sin que nadie lo revise: cifras del guion que no aparecen en lo investigado
function cifrasSinRespaldo(texto, facts) {
  const corpus = parseNumeros(limpiarSignos(facts)); const factor = { mil: 1e3, millon: 1e6, millones: 1e6, 'mil millones': 1e9, billon: 1e12, billones: 1e12 }; const out = [];
  for (const m of limpiarSignos(texto).matchAll(new RegExp(String.raw`(?<![\d.,])(${NUM})(?:\s+(mil millones|mil|mill[oó]n|millones|bill[oó]n|billones)(?!\p{L}))?`, 'giu'))) {
    const n = leerNumero(m[1]); if (!n) continue;
    const v = Number(`${n.ent}${n.dec ? `.${n.dec}` : ''}`) * (factor[(m[2] || '').toLowerCase().replace('ó', 'o')] || 1);
    if (v <= 12 && Number.isInteger(v)) continue; // suelen venir en letra
    if (!corpus.some((c) => c === v || Math.abs(c - v) / Math.max(Math.abs(c), 1e-9) < 0.005 && !(Number.isInteger(v) && v >= 1000 && v <= 2100))) out.push(m[0]);
  }
  return [...new Set(out)];
}

module.exports = { cifrasSinRespaldo, prepararVoz, tiemposDelGuion, corregirCifras, limpiarSignos, enLetras };
