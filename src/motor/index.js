// Lanza el dibujo del video en un proceso aparte y vigila que termine.
const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');

const LIMITE_MS = 45 * 60 * 1000;
const activos = new Set();
process.once('exit', () => { for (const c of activos) c.kill('SIGKILL'); });

function lanzar(job, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('Dibujo cancelado.')); return; }
    const child = fork(path.join(__dirname, 'worker.js'), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], execArgv: [] });
    activos.add(child);
    let err = ''; let fin = false;
    child.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    const cerrar = (fn, v) => { if (fin) return; fin = true; clearTimeout(reloj); signal?.removeEventListener('abort', cancelar); activos.delete(child); fn(v); };
    const cancelar = () => { child.kill('SIGKILL'); cerrar(reject, new Error('Dibujo cancelado.')); };
    signal?.addEventListener('abort', cancelar);
    const reloj = setTimeout(() => { child.kill('SIGKILL'); cerrar(reject, new Error('El video tardó más de 45 minutos en dibujarse y se canceló.')); }, LIMITE_MS);
    child.on('message', (m) => {
      if (m.progress !== undefined) onProgress?.(m.progress);
      if (m.done) cerrar(resolve, m.done);
      if (m.error) cerrar(reject, new Error(m.error));
    });
    child.on('error', (e) => cerrar(reject, e));
    child.on('exit', (code, signal) => {
      const e = new Error(signal === 'SIGKILL' || /heap out of memory|ENOMEM/.test(err)
        ? 'El servidor se quedó sin memoria al dibujar el video.'
        : `El proceso de dibujo se cerró (${signal || code}). ${err.trim()}`.trim());
      e.memoria = signal === 'SIGKILL' || /heap out of memory|ENOMEM/.test(err);
      cerrar(reject, e);
    });
    child.send(job);
  });
}

async function renderVideo(job, onProgress, signal) {
  fs.mkdirSync(path.dirname(job.outFile), { recursive: true });
  try {
    return { ...(await lanzar({ escala: 1, ...job }, onProgress, signal)), escala: 1 };
  } catch (err) {
    if (!err.memoria || job.escala) throw err;
    // Poca memoria: se dibuja a dos tercios y se amplía a 1080x1920
    return { ...(await lanzar({ ...job, escala: 2 / 3 }, onProgress, signal)), escala: 2 / 3 };
  } finally {
    for (const s of ['.pcm', '.tmp.mp4']) fs.rmSync(`${job.outFile}${s}`, { force: true });
  }
}

module.exports = { renderVideo };
