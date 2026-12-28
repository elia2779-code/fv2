const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { classifyHttpError, ProviderError, AuthError } = require('../errors');

function redact(text, secret) {
  const raw = text == null ? '' : String(text);
  if (!secret) return raw;
  return raw.split(String(secret)).join('[clave]');
}

function logSafe(ctx, message, secret) {
  if (ctx && typeof ctx.log === 'function') ctx.log(redact(message, secret));
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const found = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return found ? headers[found] : null;
}

// Traduce los fallos de red (sin respuesta HTTP) a un mensaje claro.
function describeNetworkError(err, url) {
  const cause = err?.cause || {};
  const code = cause.code || err?.code || '';
  let host = '';
  try { host = new URL(url).host; } catch { /* sin URL */ }
  const where = host ? ` (${host})` : '';
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) {
    return `El servidor no tiene acceso a internet: no puede resolver el nombre${where}. Activa el acceso a internet en los ajustes del proyecto en ARCHITECT.`;
  }
  if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_SOCKET'].includes(code)) {
    return `No se pudo conectar${where} (${code}). El servidor parece no tener salida a internet o un firewall la bloquea.`;
  }
  if (['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'].includes(code) || err?.name === 'TimeoutError') {
    return `Tiempo de espera agotado al conectar${where}. Puede que el servidor no tenga salida a internet.`;
  }
  return `Fallo de red${where}: ${cause.message || err?.message || 'sin respuesta'}${code ? ` (${code})` : ''}`;
}

// Tiempo máximo de cada llamada: si una IA no contesta, se pasa a la siguiente
const ESPERA_MS = 75000;

async function callFetch(ctx, url, options, secret) {
  const base = ctx.fetch || globalThis.fetch;
  const limite = ctx.timeoutMs || ESPERA_MS;
  const fetchImpl = (u, o = {}) => base(u, { ...o, signal: o.signal || AbortSignal.timeout(limite) });
  const lento = (err) => err?.name === 'TimeoutError' || err?.cause?.name === 'TimeoutError';
  const tarde = () => { let h = ''; try { h = ` (${new URL(url).host})`; } catch { /* sin URL */ } return new ProviderError(`No contestó en ${Math.round(limite / 1000)} segundos${h}. Se prueba con la siguiente opción.`); };
  let res;
  try {
    res = await fetchImpl(url, options);
  } catch (err) {
    if (lento(err)) throw tarde();
    const e = new ProviderError(redact(describeNetworkError(err, url), secret));
    e.network = true;
    throw e;
  }
  let text;
  try { text = await res.text(); } catch (err) { throw lento(err) ? tarde() : new ProviderError(redact(describeNetworkError(err, url), secret)); }
  if (res.status === 503) { // saturación pasajera: un segundo intento
    await sleep(Number.isFinite(ctx.pollIntervalMs) ? ctx.pollIntervalMs : 4000);
    try { res = await fetchImpl(url, options); text = await res.text(); } catch { /* se informa del 503 */ }
  }
  if (!res.ok) {
    const err = classifyHttpError(res.status, text, headerValue(res.headers, 'retry-after'));
    err.message = redact(err.message, secret).slice(0, 500);
    throw err;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function parseModelJson(text) {
  let raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) raw = fenced[1].trim();
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        /* sigue */
      }
    }
  }
  throw new ProviderError('La respuesta del modelo no es JSON v\u00e1lido');
}

function asKeywords(value) {
  if (Array.isArray(value)) return value.map((k) => String(k).trim()).filter(Boolean).slice(0, 3);
  if (typeof value === 'string') {
    return value.split(/[,;]+/).map((k) => k.trim()).filter(Boolean).slice(0, 3);
  }
  return [];
}

function normalizeScript(obj) {
  const source = obj && typeof obj === 'object' ? obj : {};
  const scenes = Array.isArray(source.scenes) ? source.scenes : [];
  const cleanScenes = scenes.map((scene) => ({
    text: String(scene?.text || '').trim(),
    keywords: asKeywords(scene?.keywords),
  })).filter((scene) => scene.text);
  let hashtags = [];
  if (Array.isArray(source.hashtags)) hashtags = source.hashtags.map((h) => String(h).trim()).filter(Boolean);
  else if (typeof source.hashtags === 'string') {
    hashtags = source.hashtags.split(/\s+/).map((h) => h.trim()).filter(Boolean);
  }
  return {
    hook: String(source.hook || '').trim(),
    scenes: cleanScenes,
    cta: String(source.cta || '').trim(),
    title: String(source.title || '').trim(),
    description: String(source.description || '').trim(),
    hashtags,
    ...(source.pronunciacion && typeof source.pronunciacion === 'object' ? { pronunciacion: source.pronunciacion } : {}),
    ...(source.insuficiente === true ? { insuficiente: true } : {}),
  };
}

function requireKey(cred) {
  if (!cred || !String(cred.secret || '').trim()) {
    throw new AuthError('Falta la clave de API');
  }
}

function pcmToWav(pcm, sampleRate = 24000) {
  const data = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function writeFileEnsured(filePath, data) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, data);
}

async function downloadToFile(fetchImpl, url, dest) {
  let res;
  try {
    res = await fetchImpl(url);
  } catch (err) {
    throw new ProviderError(describeNetworkError(err, url));
  }
  if (!res.ok) {
    throw new ProviderError(`No se pudo descargar el video renderizado (HTTP ${res.status})`);
  }
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  if (res.body && typeof Readable.fromWeb === 'function') {
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
    return;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.promises.writeFile(dest, buf);
}

function sleep(ms) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUntil(ctx, read) {
  const interval = Number.isFinite(ctx.pollIntervalMs) ? ctx.pollIntervalMs : 2000;
  const timeoutMs = ctx.pollTimeoutMs || 15 * 60 * 1000;
  const started = Date.now();
  for (;;) {
    const snapshot = await read();
    if (snapshot.failed) throw new ProviderError(snapshot.error || 'El montaje fall\u00f3 en el proveedor.');
    if (snapshot.done) return snapshot;
    if (Date.now() - started > timeoutMs) {
      throw new ProviderError('El montaje super\u00f3 el tiempo m\u00e1ximo de espera (15 min).');
    }
    await sleep(interval);
  }
}

function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function sceneTimings(scenes, duration) {
  const list = Array.isArray(scenes) ? scenes : [];
  const weights = list.map((scene) => Math.max(countWords(scene.text), 1));
  const total = weights.reduce((sum, n) => sum + n, 0) || 1;
  const span = Number(duration) > 0 ? Number(duration) : list.length;
  let cursor = 0;
  return list.map((scene, index) => {
    const length = index === list.length - 1 ? Math.max(0.05, span - cursor) : (span * weights[index]) / total;
    const start = cursor;
    cursor += length;
    return { start, length, scene };
  });
}

function groupCaptions(words, size = 3) {
  const list = Array.isArray(words) ? words : [];
  const groups = [];
  for (let i = 0; i < list.length; i += size) {
    const chunk = list.slice(i, i + size);
    const start = Number(chunk[0].start) || 0;
    const end = Number(chunk[chunk.length - 1].end);
    groups.push({
      text: chunk.map((w) => w.w).join(' '),
      start,
      end: Number.isFinite(end) ? end : start,
    });
  }
  return groups;
}

function planRender(input) {
  const audioUrl = input?.audio?.url;
  if (!audioUrl) throw new ProviderError('No hay URL de audio para el montaje.');
  const duration = Number(input.audio?.duration || input.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new ProviderError('La duraci\u00f3n del audio no es v\u00e1lida.');
  }
  const scenes = Array.isArray(input.scenes) ? input.scenes : [];
  if (!scenes.length) throw new ProviderError('No hay escenas para montar.');
  return {
    width: 1080,
    height: 1920,
    duration,
    audioUrl,
    timings: sceneTimings(scenes, duration),
    captions: groupCaptions(input.words || [], 3),
  };
}

function alignmentToWords(alignment) {
  if (!alignment) return [];
  const chars = alignment.characters || alignment.chars || [];
  const starts = alignment.character_start_times_seconds || alignment.characterStartTimesSeconds || [];
  const ends = alignment.character_end_times_seconds || alignment.characterEndTimesSeconds || [];
  const words = [];
  let current = '';
  let start = null;
  let end = null;
  const flush = () => {
    if (!current) return;
    words.push({ w: current, start: Number(start) || 0, end: Number(end) || Number(start) || 0 });
    current = '';
    start = null;
    end = null;
  };
  for (let i = 0; i < chars.length; i += 1) {
    const ch = String(chars[i]);
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    if (!current) start = starts[i];
    current += ch;
    end = ends[i];
  }
  flush();
  return words;
}

function estimateWords(text, duration) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const span = Number(duration);
  if (!words.length) return [];
  if (!Number.isFinite(span) || span <= 0) {
    throw new ProviderError('Falta la duraci\u00f3n del audio para estimar subt\u00edtulos.');
  }
  const weights = words.map((w) => Math.max(w.length, 1));
  const total = weights.reduce((sum, n) => sum + n, 0);
  let cursor = 0;
  return words.map((w, index) => {
    const length = index === words.length - 1 ? span - cursor : (span * weights[index]) / total;
    const start = cursor;
    const end = index === words.length - 1 ? span : cursor + length;
    cursor = end;
    return { w, start, end };
  });
}

function voiceFileRel(videoId, ext) {
  return `media/${videoId}/voice.${ext}`;
}

function signedOrNull(ctx, rel) {
  if (!ctx || typeof ctx.signUrl !== 'function') return null;
  return ctx.signUrl(rel);
}

module.exports = {
  describeNetworkError,
  redact,
  logSafe,
  callFetch,
  parseModelJson,
  normalizeScript,
  requireKey,
  pcmToWav,
  writeFileEnsured,
  downloadToFile,
  pollUntil,
  planRender,
  alignmentToWords,
  estimateWords,
  voiceFileRel,
  signedOrNull,
  sceneTimings,
  groupCaptions,
};
