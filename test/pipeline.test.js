const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate, resetTables } = require('../src/db');
const { encrypt } = require('../src/crypto');
const {
  createVideo,
  runVideo,
  resetFromStep,
  approveAndPublish,
  createWorker,
} = require('../src/pipeline');

const SECRET = 'pipeline-test-secret';

function makeFakeProviders() {
  const calls = [];
  const make = (id, handler) => ({
    id,
    name: id,
    needsKey: true,
    async run(step, input, cred, ctx) {
      calls.push({ id, step });
      return handler(step, input, cred, ctx);
    },
  });

  const map = new Map([
    ['gemini', make('gemini', async (step, input) => {
      if (step === 'research') return { datos: ['El rayo llega a 30000 grados.', 'El Sol tiene 5500 grados.'], fuentes: [{ titulo: 'Fuente', url: 'https://fuente.test' }] };
      if (step === 'script') {
        assert.match(input.facts, /30000 grados/);
        return {
          hook: 'Gancho inicial',
          scenes: [{ text: 'El rayo llega a 30000 grados.', keywords: ['lightning'] }],
          cta: 'Sígueme ya',
          title: 'Título base',
          description: 'Descripción base',
          hashtags: ['#viral'],
        };
      }
      assert.equal(step, 'storyboard');
      assert.equal(input.beats.length, 3);
      return { paleta: 'rojo', fondo: 'tormenta', protagonista: 'lightning', escenas: [{ tipo: 'titulo', objeto: 'lightning' }, { tipo: 'dato', objeto: 'fire', valor: '30000 °C', texto: 'un rayo' }, { tipo: 'frase', texto: 'Sígueme ya' }] };
    })],
    ['elevenlabs', make('elevenlabs', async (_s, input, _c, ctx) => {
      const rel = `media/${input.videoId}/voice.mp3`;
      fs.mkdirSync(path.join(ctx.dataDir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(ctx.dataDir, rel), 'MP3');
      return {
        file: rel,
        url: ctx.signUrl(rel),
        duration: 5,
        words: [{ w: 'Gancho', start: 0, end: 1 }, { w: 'pulido', start: 1, end: 2 }],
      };
    })],
  ]);

  return { providers: map, calls };
}

// Montaje simulado: el real se prueba en motor.test.js
function fakeRender(jobs) {
  return async (job, onProgress) => {
    jobs.push(job);
    onProgress(50);
    fs.mkdirSync(path.dirname(job.outFile), { recursive: true });
    fs.writeFileSync(job.outFile, 'MP4');
    return { duration: 6.3, escala: 1 };
  };
}

async function seedCreds(pool) {
  for (const p of ['gemini', 'elevenlabs']) {
    await pool.query(
      `INSERT INTO credentials (provider_id, label, secret_enc, options, position, enabled)
       VALUES ($1, 'Principal', $2, '{}'::jsonb, 0, true)`,
      [p, encrypt('fake-key', SECRET)],
    );
  }
}

async function setSetting(pool, key, value) {
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );
}

test('pipeline: tema -> investigación -> video en revisión, reintento, publicación, fallos y reanudación', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool();
  await migrate(pool);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-pipe-'));

  try {
    // 1) Ejecución completa hasta review (captions omitido porque elevenlabs devuelve words)
    await resetTables(pool);
    await seedCreds(pool);
    await setSetting(pool, 'public_url', 'https://videos.test');
    await setSetting(pool, 'buffer_token', encrypt('buf-token', SECRET));

    const { providers } = makeFakeProviders();
    const jobs = [];
    const renderVideo = fakeRender(jobs);
    const id1 = await createVideo(pool, { topic: 'Espacio', language: 'es', duration: 30 });
    await runVideo(id1, { pool, dataDir, secret: SECRET, providers, renderVideo });

    const v1 = (await pool.query(`SELECT status, title, video_file FROM videos WHERE id = $1`, [id1])).rows[0];
    assert.equal(v1.status, 'review');
    assert.equal(v1.title, 'Título base');
    assert.equal(jobs[0].storyboard.escenas[1].tipo, 'dato');
    // La voz dijo la cifra con palabras; al video llegan las del guion
    assert.ok(jobs[0].words.some((x) => x.w === '30000'));
    assert.equal(jobs[0].words.length, 10);
    assert.ok(jobs[0].voiceFile.endsWith('voice.mp3'));
    assert.equal(v1.video_file, `videos/${id1}.mp4`);

    const steps1 = new Map((await pool.query(`SELECT step, status FROM video_steps WHERE video_id = $1`, [id1])).rows.map((r) => [r.step, r.status]));
    assert.equal(steps1.get('research'), 'done');
    assert.equal(steps1.get('script'), 'done');
    assert.equal(steps1.get('visuals'), 'done');
    assert.equal(steps1.get('voice'), 'done');
    assert.equal(steps1.get('captions'), 'skipped');
    assert.equal(steps1.get('render'), 'done');
    assert.equal(steps1.get('review'), 'waiting');

    // 2) Retry desde voice reinicia voice, captions, render, review, publish
    await resetFromStep(pool, id1, 'voice');
    const afterReset = new Map((await pool.query(`SELECT step, status FROM video_steps WHERE video_id = $1`, [id1])).rows.map((r) => [r.step, r.status]));
    assert.equal(afterReset.get('script'), 'done');
    assert.equal(afterReset.get('visuals'), 'done');
    assert.equal(afterReset.get('voice'), 'pending');
    assert.equal(afterReset.get('captions'), 'pending');
    assert.equal(afterReset.get('render'), 'pending');
    assert.equal(afterReset.get('review'), 'pending');

    await runVideo(id1, { pool, dataDir, secret: SECRET, providers, renderVideo });

    // 3) Approve -> published con Buffer simulado
    const publishedUrls = [];
    const pubOut = await approveAndPublish({
      pool,
      videoId: id1,
      channels: ['ch-1', 'ch-2'],
      text: 'Texto final',
      secret: SECRET,
      bufferClient: {
        publishVideo: async ({ channelIds, videoUrl, filePath }) => {
          publishedUrls.push(videoUrl);
          assert.ok(filePath.endsWith('.mp4'));
          return channelIds.map((channelId) => ({ channelId, ok: true, postId: `post-${channelId}` }));
        },
      },
    });
    assert.equal(pubOut.results.length, 2);
    assert.ok(pubOut.results.every((r) => r.ok));
    assert.ok(publishedUrls.every((u) => u.includes('/pub/videos/')));
    const v1Pub = (await pool.query(`SELECT status FROM videos WHERE id = $1`, [id1])).rows[0];
    assert.equal(v1Pub.status, 'published');

    // 4) Sin URL pública también funciona; si la IA no puede diseñar escenas, usa escenas sencillas
    await setSetting(pool, 'public_url', '');
    const sinEscenas = new Map(providers);
    const base = providers.get('gemini');
    sinEscenas.set('gemini', { ...base, run: async (step, ...a) => { if (step === 'storyboard') throw new Error('sin cuota'); return base.run(step, ...a); } });
    const id2 = await createVideo(pool, { topic: 'Ciencia', language: 'es', duration: 30 });
    await runVideo(id2, { pool, dataDir, secret: SECRET, providers: sinEscenas, renderVideo });
    assert.equal((await pool.query(`SELECT status FROM videos WHERE id = $1`, [id2])).rows[0].status, 'review');
    const esc = (await pool.query(`SELECT output FROM video_steps WHERE video_id = $1 AND step = 'visuals'`, [id2])).rows[0].output;
    assert.equal(esc.sencillo, true);
    assert.equal(esc.escenas.length, 3);

    // 4b) Publicación automática: publica una vez y no repite al regenerar
    await setSetting(pool, 'steps_enabled', { music: true, auto_publish: true });
    await setSetting(pool, 'buffer_channels', ['ch-1']);
    let envios = 0;
    const bufferClient = { publishVideo: async ({ channelIds }) => { envios += 1; return channelIds.map((channelId) => ({ channelId, ok: true, postId: 'p' })); } };
    const idA = await createVideo(pool, { topic: 'Auto', language: 'es', duration: 30 });
    await runVideo(idA, { pool, dataDir, secret: SECRET, providers, renderVideo, bufferClient });
    assert.equal((await pool.query(`SELECT status FROM videos WHERE id = $1`, [idA])).rows[0].status, 'published');
    await resetFromStep(pool, idA, 'render');
    await runVideo(idA, { pool, dataDir, secret: SECRET, providers, renderVideo, bufferClient });
    assert.equal((await pool.query(`SELECT status FROM videos WHERE id = $1`, [idA])).rows[0].status, 'review');
    assert.equal(envios, 1);
    await setSetting(pool, 'steps_enabled', { music: true, auto_publish: false });

    // 4d) Si los datos no responden al tema, se detiene en el guion en vez de inventar
    const sinDatos = new Map(providers);
    sinDatos.set('gemini', { ...base, run: async (step, ...x) => (step === 'script' ? { insuficiente: true, scenes: [] } : base.run(step, ...x)) });
    const idD = await createVideo(pool, { topic: 'Raro', language: 'es', duration: 30 });
    await runVideo(idD, { pool, dataDir, secret: SECRET, providers: sinDatos, renderVideo });
    const vd = (await pool.query(`SELECT status, current_step, error FROM videos WHERE id = $1`, [idD])).rows[0];
    assert.equal(vd.current_step, 'script');
    assert.match(vd.error, /para no inventar/);

    // 4c) Si el dibujo falla, el error queda en su paso
    const idF = await createVideo(pool, { topic: 'Falla', language: 'es', duration: 30 });
    await runVideo(idF, { pool, dataDir, secret: SECRET, providers, renderVideo: async () => { throw new Error('sin memoria'); } });
    const vf = (await pool.query(`SELECT status, current_step, error FROM videos WHERE id = $1`, [idF])).rows[0];
    assert.deepEqual(vf, { status: 'failed', current_step: 'render', error: 'sin memoria' });

    // 5) Reinicio reanuda un video en estado 'running'
    await setSetting(pool, 'public_url', 'https://videos.test');
    const id3 = await createVideo(pool, { topic: 'Historia', language: 'es', duration: 30 });
    await pool.query(`UPDATE videos SET status = 'running', current_step = 'script' WHERE id = $1`, [id3]);
    await pool.query(`UPDATE video_steps SET status = 'running' WHERE video_id = $1 AND step = 'script'`, [id3]);

    const worker = createWorker({ pool, dataDir, secret: SECRET, providers, renderVideo });
    const resumed = await worker.resumePending();
    assert.ok(resumed.includes(id3));
    await worker.waitIdle();

    const v3 = (await pool.query(`SELECT status FROM videos WHERE id = $1`, [id3])).rows[0];
    assert.equal(v3.status, 'review');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    await pool.end();
  }
});
