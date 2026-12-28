const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate, resetTables } = require('../src/db');
const { encrypt } = require('../src/crypto');
const { createVideo, runVideo } = require('../src/pipeline');
const { ProviderError } = require('../src/errors');

const SECRET = 'credencial-secret';

test('mientras un paso trabaja se ve la credencial en uso y los intentos anteriores', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(); await migrate(pool);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-cred-'));
  try {
    await resetTables(pool);
    for (const [i, l] of ['Uno', 'Dos'].entries()) await pool.query(`INSERT INTO credentials (provider_id, label, secret_enc, position) VALUES ('gemini', $1, $2, $3)`, [l, encrypt('k', SECRET), i]);
    const id = await createVideo(pool, { topic: 'x', language: 'es', duration: 30 }); const visto = [];
    const gemini = { id: 'gemini', run: async (step, _i, cred) => {
      const paso = ['storyboard', 'illustration'].includes(step) ? 'visuals' : step;
      const { rows: [r] } = await pool.query(`SELECT * FROM video_steps WHERE video_id = $1 AND step = $2`, [id, paso]);
      visto.push([step, r.status, r.provider_id, r.credential_label, (r.attempts || []).length]);
      if (cred.label === 'Uno' || step === 'script') throw new ProviderError('saturado');
      if (step === 'research') return { datos: ['uno dos tres'], fuentes: [] };
      return {};
    } };
    await runVideo(id, { pool, dataDir, secret: SECRET, providers: new Map([['gemini', gemini]]), renderVideo: async () => ({}) });
    assert.deepEqual(visto, [
      ['research', 'running', 'gemini', 'Uno', 0], ['research', 'running', 'gemini', 'Dos', 1],
      ['script', 'running', 'gemini', 'Uno', 0], ['script', 'running', 'gemini', 'Dos', 1],
    ]);
    const { rows: [f] } = await pool.query(`SELECT * FROM video_steps WHERE video_id = $1 AND step = 'script'`, [id]);
    assert.deepEqual([f.status, f.credential_label, f.attempts.length], ['error', null, 2]);
  } finally { await pool.end(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
