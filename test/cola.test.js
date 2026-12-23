const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate, resetTables } = require('../src/db');
const { createVideo, createWorker } = require('../src/pipeline');
const { renderVideo } = require('../src/motor');

const espera = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('eliminar el video en curso libera la cola y el siguiente empieza', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(); await migrate(pool); await resetTables(pool);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-cola-'));
  try {
    await pool.query(`INSERT INTO credentials (provider_id, label, secret_enc) VALUES ('gemini', 'g', '')`);
    const providers = new Map([
      ['gemini', { id: 'gemini', run: async (s) => (s === 'research' ? { datos: ['a', 'b'], fuentes: [] } : s === 'script' ? { hook: 'Hola', scenes: [{ text: 'Uno.', keywords: ['sun'] }], cta: 'Fin' } : {}) }],
      ['edge_tts', { id: 'edge_tts', run: async (s, i) => ({ file: `media/${i.videoId}/v.mp3`, duration: 2, words: [{ w: 'Hola', start: 0, end: 1 }] }) }],
    ]);
    const vistos = []; let abortado = false;
    const falso = (job, _p, signal) => {
      vistos.push(job.outFile);
      if (vistos.length > 1) return Promise.resolve({ duration: 2 });
      return new Promise((_r, ko) => { signal.addEventListener('abort', () => { abortado = true; ko(new Error('x')); }); });
    };
    const worker = createWorker({ pool, dataDir, secret: 's', providers, renderVideo: falso });
    const a = await createVideo(pool, { topic: 'A' }); const b = await createVideo(pool, { topic: 'B' });
    worker.enqueue(a); worker.enqueue(b);
    while (!vistos.length) await espera(20);
    assert.equal((await pool.query('SELECT status FROM videos WHERE id = $1', [b])).rows[0].status, 'queued');
    await pool.query('DELETE FROM videos WHERE id = $1', [a]);
    worker.cancel(a);
    await worker.waitIdle();
    assert.equal(abortado, true);
    assert.equal((await pool.query('SELECT status FROM videos WHERE id = $1', [b])).rows[0].status, 'review');
  } finally { await pool.end(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('cancelar detiene el proceso de dibujo real', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-cancel-'));
  try {
    const { sanitizeStoryboard } = require('../src/motor/plan');
    const script = { hook: 'Un video largo para cancelar', scenes: [], cta: '' };
    const ac = new AbortController(); const t = Date.now();
    await assert.rejects(renderVideo({ script, storyboard: sanitizeStoryboard(null, script), words: [], duration: 60, language: 'es', outFile: path.join(dir, 'v.mp4') }, () => ac.abort(), ac.signal), /cancelado/);
    assert.ok(Date.now() - t < 30000);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('una IA que no contesta se corta a tiempo', async () => {
  const http = require('http');
  const { callFetch } = require('../src/providers/common');
  const srv = http.createServer(() => {}); await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  try {
    await assert.rejects(callFetch({ timeoutMs: 1000 }, `http://127.0.0.1:${srv.address().port}/`, {}), /No contestó en 1 segundos/);
  } finally { srv.closeAllConnections(); srv.close(); }
});
