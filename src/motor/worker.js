// Proceso aparte que dibuja y codifica el video, para que la web siga respondiendo mientras tanto.
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync } = require('child_process');
const { buildTimeline } = require('./plan');
const { crear } = require('./dibujo');
const { mezclar, SR } = require('./audio');

const FF = process.env.FFMPEG_PATH || require('@ffmpeg-installer/ffmpeg').path;
const FPS = 30;

function leerVoz(file) {
  const r = spawnSync(FF, ['-v', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 200 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout?.length) throw new Error(`No se pudo leer el audio de la voz: ${String(r.stderr || r.error?.message || '').slice(0, 200)}`);
  const n = Math.floor(r.stdout.length / 2); const o = new Float32Array(n);
  for (let i = 0; i < n; i += 1) o[i] = r.stdout.readInt16LE(i * 2) / 32768;
  return o;
}

// Miles con coma en América y con punto en España y buena parte de Europa
function formateador(language, voice) {
  const loc = language === 'es' ? (/^es-ES/.test(voice || '') ? 'de-DE' : 'en-US') : { pt: 'de-DE', de: 'de-DE', it: 'de-DE', fr: 'fr-FR' }[language] || 'en-US';
  return (v, final, unidad) => {
    const dec = Number.isInteger(final) ? 0 : Math.min(2, (String(final).split('.')[1] || '').length);
    // Los años no llevan separador
    const s = !unidad && Number.isInteger(final) && final >= 1000 && final <= 2100 ? String(Math.round(v)) : v.toLocaleString(loc, { minimumFractionDigits: dec, maximumFractionDigits: dec });
    if (!unidad) return s;
    return /^[$€£¥]/.test(unidad) ? (/^\$/.test(unidad) ? `${unidad}${s}` : `${s} ${unidad}`) : unidad === '%' ? `${s}%` : `${s} ${unidad}`;
  };
}

// Apertura de la boca por cuadro, según el volumen de la voz
function bocaDe(voz) {
  const n = Math.ceil((voz.length / SR) * FPS) + 60; const o = new Float32Array(n); const paso = SR / FPS; let mx = 1e-6;
  for (let i = 0; i < n; i += 1) { let e = 0; const a = Math.floor(i * paso); const b = Math.min(voz.length, Math.floor(a + paso)); for (let j = a; j < b; j += 4) e += voz[j] * voz[j]; o[i] = b > a ? Math.sqrt((e * 4) / (b - a)) : 0; if (o[i] > mx) mx = o[i]; }
  let v = 0; for (let i = 0; i < n; i += 1) { const x = Math.min(1, (o[i] / mx) * 1.7); v += (x - v) * (x > v ? 0.7 : 0.45); o[i] = v; }
  return o;
}

async function main(job) {
  try { os.setPriority(10); } catch { /* sin permiso: no importa */ }
  const voz = job.voiceFile ? leerVoz(job.voiceFile) : null;
  const dur = voz ? voz.length / SR : job.duration;
  const tl = buildTimeline({ script: job.script, storyboard: job.storyboard, words: job.words, duration: dur, estilo: job.estilo });
  const plan = { ...tl, estilo: job.estilo === 'presentador' ? 'presentador' : 'titulares', paleta: job.storyboard.paleta, protagonista: job.storyboard.protagonista, boca: voz ? bocaDe(voz) : null, marca: job.marca || '', num: formateador(job.language, job.voice) };
  const m = crear({ escala: job.escala || 1 });
  await m.cargar(plan); m.preparar(plan);

  if (job.fotos) {
    for (const f of job.fotos) { const t = typeof f === 'number' ? f : 0; await m.prepararEscena(plan, t); m.cuadro(plan, t); fs.writeFileSync(`${job.outFile}-${t.toFixed(2)}.jpg`, m.lienzo.toBuffer('image/jpeg', 90)); }
    return { scenes: plan.scenes.map((s) => ({ tipo: s.tipo, start: s.start, end: s.end, cues: s.cues })), total: plan.total };
  }

  const wav = `${job.outFile}.pcm`; const tmp = `${job.outFile}.tmp.mp4`;
  fs.writeFileSync(wav, mezclar({ total: plan.total, voz, scenes: plan.scenes, musica: job.musica !== false, alegre: ['dorado', 'verde', 'turquesa'].includes(plan.paleta) }));
  const N = Math.round(plan.total * FPS);
  const ff = spawn(FF, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${m.lienzo.width}x${m.lienzo.height}`, '-r', String(FPS), '-i', '-',
    '-f', 's16le', '-ar', String(SR), '-ac', '2', '-i', wav, '-map', '0:v', '-map', '1:a',
    ...(job.escala && job.escala !== 1 ? ['-vf', 'scale=1080:1920:flags=lanczos'] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-maxrate', '12M', '-bufsize', '24M', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', String(N / FPS), tmp], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; ff.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  const fin = new Promise((ok, ko) => { ff.on('error', ko); ff.on('close', (c) => (c === 0 ? ok() : ko(new Error(`ffmpeg terminó con código ${c}: ${err}`)))); });
  fin.catch(() => {}); ff.stdin.on('error', () => {});
  let ult = 0;
  for (let i = 0; i < N; i += 1) {
    await m.prepararEscena(plan, i / FPS); m.cuadro(plan, i / FPS);
    if (ff.exitCode !== null) break;
    const libre = ff.stdin.write(Buffer.from(m.lienzo.data()));
    if (!libre) await Promise.race([new Promise((r) => { ff.stdin.once('drain', r); }), fin]);
    const pct = Math.floor((i / N) * 100); if (pct >= ult + 2) { ult = pct; process.send?.({ progress: pct }); await new Promise((r) => setImmediate(r)); }
  }
  ff.stdin.end();
  try { await fin; } finally { fs.rmSync(wav, { force: true }); }
  fs.renameSync(tmp, job.outFile);
  return { duration: Math.round((N / FPS) * 100) / 100, scenes: plan.scenes.map((s) => ({ tipo: s.tipo, start: Math.round(s.start * 100) / 100, end: Math.round(s.end * 100) / 100 })) };
}

process.on('message', (job) => {
  main(job).then((r) => { process.send({ done: r }, () => process.exit(0)); }, (e) => { process.send({ error: e?.message || String(e) }, () => process.exit(1)); });
});
