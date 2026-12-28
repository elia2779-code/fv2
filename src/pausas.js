// Las voces de Edge apenas paran en las comas y no aceptan etiquetas de pausa:
// se añade silencio justo en el hueco entre las dos palabras.
const fs = require('fs');
const { spawn } = require('child_process');
const { alignWords } = require('./motor/plan');

const SR = 24000;
const MINIMO = { ',': 0.45, ';': 0.6, ':': 0.55 };

// Huecos que hay que alargar: [{ desde, hasta, extra }]
function huecos(texto, words) {
  const toks = String(texto).split(/\s+/).filter(Boolean); const out = [];
  const ts = alignWords(toks, words, words.at(-1).end);
  for (let i = 0; i < toks.length - 1; i += 1) {
    const min = MINIMO[toks[i].match(/([,;:])["'»”’)\]]*$/)?.[1]]; const hay = ts[i + 1].s - ts[i].e;
    // Sin un hueco real no se corta: podría partir una palabra
    if (min && hay >= 0.08 && hay < min) out.push({ desde: ts[i].e, hasta: ts[i + 1].s, extra: min - hay });
  }
  return out;
}

const mover = (words, hs) => words.map((w) => { const d = hs.reduce((a, h) => a + (Number(w.start) >= h.hasta - 0.01 ? h.extra : 0), 0); return { ...w, start: Number(w.start) + d, end: Number(w.end) + d }; });

function insertar(pcm, hs) {
  const partes = []; let ini = 0; const v = Math.round(SR * 0.01); const f = Math.round(SR * 0.004);
  for (const h of hs) {
    // El punto más callado del hueco
    let mejor = Math.round(((h.desde + h.hasta) / 2) * SR); let min = Infinity;
    for (let p = Math.round(h.desde * SR); p + v <= Math.min(pcm.length, h.hasta * SR); p += Math.round(v / 2)) { let e = 0; for (let i = p; i < p + v; i += 1) e += pcm[i] * pcm[i]; if (e < min) { min = e; mejor = p + Math.round(v / 2); } }
    mejor = Math.max(ini, Math.min(mejor, pcm.length));
    for (let i = 0; i < f; i += 1) { if (mejor - 1 - i >= ini) pcm[mejor - 1 - i] *= i / f; if (mejor + i < pcm.length) pcm[mejor + i] *= i / f; }
    partes.push(pcm.subarray(ini, mejor), new Int16Array(Math.round(h.extra * SR))); ini = mejor;
  }
  partes.push(pcm.subarray(ini));
  return Buffer.concat(partes.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
}

function ff(args, entrada) {
  const bin = process.env.FFMPEG_PATH || require('@ffmpeg-installer/ffmpeg').path;
  return new Promise((ok, ko) => {
    const p = spawn(bin, ['-v', 'error', ...args], { stdio: ['pipe', 'pipe', 'pipe'] }); const o = []; let err = '';
    const reloj = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.stdout.on('data', (d) => o.push(d)); p.stderr.on('data', (d) => { err = (err + d).slice(-300); }); p.stdin.on('error', () => {});
    p.on('error', (e) => { clearTimeout(reloj); ko(e); }); p.on('close', (c) => { clearTimeout(reloj); if (c === 0) ok(Buffer.concat(o)); else ko(new Error(err || `ffmpeg ${c}`)); });
    p.stdin.end(entrada);
  });
}

async function alargarPausas(file, texto, words) {
  if (!words?.length) return words;
  const hs = huecos(texto, words); if (!hs.length) return words;
  const b = await ff(['-i', file, '-f', 's16le', '-ac', '1', '-ar', String(SR), '-']); if (!b.length) throw new Error('audio vacío');
  const pcm = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 2)));
  const tmp = `${file}.pausas.mp3`;
  try {
    await ff(['-y', '-f', 's16le', '-ar', String(SR), '-ac', '1', '-i', '-', '-b:a', '96k', tmp], insertar(pcm, hs));
    await fs.promises.rename(tmp, file);
  } finally { await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
  return mover(words, hs);
}

module.exports = { alargarPausas, huecos };
