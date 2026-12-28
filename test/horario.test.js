const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate, resetTables } = require('../src/db');
const { encrypt } = require('../src/crypto');
const { createWorker } = require('../src/pipeline');
const { crearHorario, guardarConfig, limpiarConfig, turnos } = require('../src/horario');
const { prepararVoz, cifrasSinRespaldo } = require('../src/habla');
const { limpiarPronunciacion } = require('../src/pronunciacion');
const { createPost } = require('../src/buffer');

const SECRET = 'horario-secret';

test('los nombres en inglés se dicen como los dice un latino y se ven igual', () => {
  const texto = 'En 1986, el Challenger y el Skylab.';
  const p = limpiarPronunciacion({ Skylab: 'Escáilab', Marte: 'xx', 'Challenger': '<b>', Otra: 'otra' }, texto);
  assert.deepEqual(p, { skylab: 'escáilab' });
  const r = prepararVoz(texto, 'es', p);
  assert.equal(r.texto, 'En mil novecientos ochenta y seis, el chálenyer y el escáilab.');
  assert.equal(r.partes[3].o, 'Challenger');
  assert.equal(prepararVoz('The Challenger', 'en', p).texto, 'The Challenger');
});

test('Buffer publica de inmediato', async () => {
  let input;
  await createPost({ token: 't', channelId: 'c', service: 'tiktok', text: 'x', assetId: 'a', fetchImpl: async (_u, o) => { input = JSON.parse(o.body).variables.input; return { ok: true, status: 200, text: async () => '{"data":{"createPost":{"post":{"id":"p"}}}}' }; } });
  assert.equal(input.mode, 'shareNow'); assert.equal(input.schedulingType, 'automatic');
});

test('cifrasSinRespaldo detecta cifras que no están en la investigación', () => {
  const f = '- costó $1.5 mil millones en 2011, 135 misiones';
  assert.deepEqual(cifrasSinRespaldo('costó 1.5 mil millones en 2011 y 135 misiones, 7 murieron', f), []);
  assert.deepEqual(cifrasSinRespaldo('costó $15 millones en 2012', f), ['15 millones', '2012']);
});

test('turnos: solo las horas que ya tocan, en la zona elegida y después de activar', () => {
  const c = { ...limpiarConfig({ activo: true, horas: ['18:00', '09:00', '99:00'], zona: 'America/New_York' }), desde: '2026-12-28T00:00:00Z' };
  assert.deepEqual(c.horas, ['09:00', '18:00']);
  assert.deepEqual(turnos(c, new Date('2026-12-28T13:59:00Z')), []);
  assert.deepEqual(turnos(c, new Date('2026-12-28T14:00:30Z')), [{ dia: '2026-12-28', hora: '09:00' }]);
  assert.deepEqual(turnos(c, new Date('2026-12-28T17:30:00Z')), []);
  assert.deepEqual(turnos({ ...c, desde: '2026-12-28T14:10:00Z' }, new Date('2026-12-28T14:20:00Z')), []);
  assert.deepEqual(turnos({ ...c, activo: false }, new Date('2026-12-28T14:01:00Z')), []);
});

test('el horario crea y publica un solo video por turno, y frena si hay cifras sin respaldo', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(); await migrate(pool); const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-hora-'));
  try {
    await resetTables(pool);
    const set = (k, v) => pool.query(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
    const antes = new Date('2026-12-28T10:00:00Z'); const conf = { activo: true, horas: ['09:00', '18:00'], zona: 'America/New_York', publicar: true };
    await assert.rejects(guardarConfig(pool, conf, antes), /Buffer/);
    await set('buffer_token', encrypt('b', SECRET)); await set('buffer_channels', ['c1']);
    await guardarConfig(pool, conf, antes);
    await pool.query(`INSERT INTO credentials (provider_id, label, secret_enc) VALUES ('gemini', 'G', $1)`, [encrypt('k', SECRET)]);
    let anio = '1969'; let n = 0; const usados = [];
    const gemini = { id: 'gemini', run: async (s, i) => {
      if (s === 'tema') { n += 1; usados.push(i.usados.length); return { tema: `Un dato curioso número ${n}` }; }
      if (s === 'research') return { datos: ['El hombre llegó a la Luna en 1969'], fuentes: [] };
      if (s === 'script') return { hook: `Pasó en ${anio}`, scenes: [{ text: 'Fue en la Luna.', keywords: ['moon'] }], cta: 'Sígueme', title: 'Luna' };
      return {};
    } };
    const edge = { id: 'edge_tts', run: async (_s, i) => ({ file: `media/${i.videoId}/v.mp3`, duration: 3, words: [{ w: 'Pasó', start: 0, end: 1 }] }) };
    const providers = new Map([['gemini', gemini], ['edge_tts', edge]]); const publicados = [];
    const worker = createWorker({ pool, dataDir, secret: SECRET, providers, renderVideo: async () => ({ duration: 3 }), bufferClient: { publishVideo: async (x) => { publicados.push(x.channelIds); return [{ channelId: 'c1', ok: true, postId: 'p' }]; } } });
    const h = crearHorario({ pool, secret: SECRET, providers, worker, dataDir });
    assert.equal((await h.revisar(new Date('2026-12-28T13:00:00Z'))).length, 0);
    const [id] = await h.revisar(new Date('2026-12-28T14:00:10Z')); assert.ok(id);
    assert.equal((await h.revisar(new Date('2026-12-28T14:01:00Z'))).length, 0);
    const esperar = async (x) => { for (let k = 0; k < 300; k += 1) { const { rows: [v] } = await pool.query(`SELECT status FROM videos WHERE id = $1`, [x]); if (['published', 'review', 'failed'].includes(v.status)) { await new Promise((r) => setTimeout(r, 50)); return (await pool.query(`SELECT status, error FROM videos WHERE id = $1`, [x])).rows[0]; } await new Promise((r) => setTimeout(r, 20)); } return null; };
    assert.equal((await esperar(id)).status, 'published'); assert.deepEqual(publicados, [['c1']]);
    anio = '1975';
    const [id2] = await h.revisar(new Date('2026-12-28T23:00:10Z'));
    assert.equal((await esperar(id2)).status, 'review'); assert.equal(publicados.length, 1); assert.ok(usados[1] > 0);
    const { rows: [rev] } = await pool.query(`SELECT output FROM video_steps WHERE video_id = $1 AND step = 'review'`, [id2]); assert.match(rev.output.aviso, /1975/);
    // Uno de cada estilo: el primero en Titulares y el segundo en Presentador 3D
    const estilo = async (x) => (await pool.query(`SELECT estilo FROM videos WHERE id = $1`, [x])).rows[0].estilo;
    assert.deepEqual([await estilo(id), await estilo(id2)], ['titulares', 'presentador']);
    // «Crear uno ahora» nunca publica
    anio = '1969'; const id3 = await h.probar(); assert.equal((await esperar(id3)).status, 'review'); assert.equal(publicados.length, 1);
    assert.equal(await estilo(id3), 'titulares');
    await worker.waitIdle();
  } finally { await pool.end(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});
