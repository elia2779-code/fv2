const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate, resetTables } = require('../src/db');
const { createVideo, runVideo } = require('../src/pipeline');
const { encrypt, decrypt } = require('../src/crypto');
const { exportarCopia, importarCopia } = require('../src/copia');
const { limpiarSvg, validarIlustracion } = require('../src/motor/ilustracion');
const { sanitizeStoryboard, buildTimeline, TIPOS, PALETAS } = require('../src/motor/plan');
const { illustrationPrompt, scriptPrompt, storyboardPrompt } = require('../src/prompts');
const { renderVideo } = require('../src/motor');

const SVG = "<svg viewBox='0 0 1000 800'><g data-anim='fijo'><rect width='1000' height='800' fill='#123'/></g><g data-anim='sube'><path d='M0 800 L500 200 L1000 800Z' fill='#9ac'/></g><g data-anim='flota'><circle cx='300' cy='200' r='90' fill='#fff'/></g></svg>";
const script = { hook: 'El mar es salado', scenes: [{ text: 'La lluvia arranca sal de las rocas.' }, { text: 'Hay 35 gramos por litro.' }, { text: 'Viven 237 personas allí desde 1969.' }], cta: 'Sígueme.' };
const escenas = [{ tipo: 'titulo', objeto: 'water wave', titular: 'El mar' }, { tipo: 'ilustracion', objeto: 'cloud', dibujo: 'montaña con lluvia y un río azul', marco: 'pelicula', titular: 'La lluvia', paleta: 'verde' }, { tipo: 'dato', objeto: 'salt', valor: '35 g', titular: '99 gramos', paleta: 'verde' }, { tipo: 'multitud', valor: '237', texto: 'personas', titular: 'Viven', resaltar: ['personas'] }, { tipo: 'frase', objeto: 'bell', titular: 'Sígueme' }];

test('los dibujos de la IA se limpian: sin código, imágenes ni enlaces', () => {
  const s = limpiarSvg(`hola <svg viewBox="0 0 10 10" onload="x()"><script>alert(1)</script><image href="http://a/b.png"/><use href="http://malo/x#a"/><g onclick="y()"><rect fill="url(http://a/b)" width="5" height="5"/></g><text>hola</text></svg>`);
  assert.ok(s.startsWith('<svg')); assert.doesNotMatch(s, /script|onload|onclick|http:|<image|<text/);
  assert.equal(limpiarSvg('nada'), null);
});

test('solo se aceptan dibujos con varias piezas y buen tamaño', async () => {
  assert.ok(await validarIlustracion(SVG));
  assert.equal(await validarIlustracion("<svg viewBox='0 0 1000 800'><g><rect width='10' height='10'/></g><g><rect x='20' width='10' height='10'/></g></svg>"), null);
  assert.equal(await validarIlustracion('<svg><g></svg>'), null);
});

test('colores distintos seguidos y titulares sin cifras inventadas', () => {
  const b = sanitizeStoryboard({ paleta: 'verde', escenas }, script, '');
  assert.deepEqual(b.escenas.map((e) => e.tipo), ['titulo', 'ilustracion', 'dato', 'multitud', 'frase']);
  b.escenas.forEach((e, i) => { assert.ok(PALETAS.includes(e.paleta)); assert.ok(e.titular); if (i) assert.notEqual(e.paleta, b.escenas[i - 1].paleta); });
  assert.doesNotMatch(b.escenas[2].titular, /99/);
  const t = buildTimeline({ script, storyboard: b, words: [], duration: 12 });
  assert.ok(t.scenes[3].palabras.find((p) => p.w === '237').clave);
  assert.ok(t.chunks.every((c) => c.palabras.map((p) => p.w).join(' ').length <= 34));
  for (const tipo of ['multitud', 'telefono', 'informe', 'fecha']) assert.ok(TIPOS.includes(tipo));
});

test('las instrucciones piden escenas cortas, dibujos y no inventar', () => {
  assert.match(scriptPrompt({ topic: 'x', duration: 90, facts: 'a' }), /unas 19|unas 18/);
  assert.match(storyboardPrompt({ beats: [{ role: 'gancho', text: 'a', keywords: [] }] }), /ilustracion/);
  assert.match(illustrationPrompt({ topic: 'x', dibujos: [{ dibujo: 'a', texto: 'b', color: 'azul', marco: 'libre' }] }), /transparente/);
});

test('se pintan los dos estilos', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv2-'));
  try {
    for (const estilo of ['titulares', 'presentador']) {
      const storyboard = sanitizeStoryboard({ paleta: 'azul', escenas }, script, ''); storyboard.escenas[1].svg = SVG;
      const r = await renderVideo({ script, storyboard, estilo, words: [], duration: 12, language: 'es', outFile: path.join(dir, estilo), escala: 0.25, fotos: [0.5, 3, 6, 9, 11.5] });
      assert.equal(r.scenes.length, 5);
    }
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).length, 10);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('flujo con ilustraciones: guarda las buenas y sustituye las malas', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(); await migrate(pool); await resetTables(pool); await migrate(pool);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv2-p-'));
  try {
    await pool.query(`INSERT INTO credentials (provider_id, label, secret_enc) VALUES ('gemini', 'g', '')`);
    const dos = escenas.map((e, i) => (i === 3 ? { ...escenas[1], paleta: 'rojo' } : e)); let peticiones = 0; let job;
    const providers = new Map([
      ['gemini', { id: 'gemini', run: async (s) => { if (s === 'illustration') { peticiones += 1; return { dibujos: [SVG, 'roto'] }; } return s === 'research' ? { datos: ['Hay 35 gramos', 'b'], fuentes: [] } : s === 'script' ? script : { paleta: 'azul', escenas: dos }; } }],
      ['edge_tts', { id: 'edge_tts', run: async (s, i) => ({ file: `media/${i.videoId}/v.mp3`, duration: 9, words: [{ w: 'Hola', start: 0, end: 1 }] }) }],
    ]);
    const id = await createVideo(pool, { topic: 'mar', estilo: 'presentador', duration: 80 });
    await runVideo(id, { pool, dataDir, secret: 's', providers, renderVideo: async (j) => { job = j; return { duration: 9 }; } });
    const { rows: [v] } = await pool.query('SELECT status, estilo, duration FROM videos WHERE id = $1', [id]);
    assert.deepEqual(v, { status: 'review', estilo: 'presentador', duration: 80 });
    assert.equal(peticiones, 1); assert.equal(job.estilo, 'presentador');
    assert.ok(job.storyboard.escenas[1].svg); assert.equal(job.storyboard.escenas[3].tipo, 'titulo');
    assert.deepEqual(job.storyboard.ilustraciones, { pedidas: 2, hechas: 1 });
  } finally { await pool.end(); fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('copia de claves: cifrada, con contraseña, sin repetir', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(); await migrate(pool); await resetTables(pool); await migrate(pool);
  try {
    await pool.query(`INSERT INTO credentials (provider_id, label, secret_enc, options, position) VALUES ('groq', 'mía', $1, '{"model":"m"}', 3)`, [encrypt('clave-larga-123', 'vieja')]);
    await pool.query(`INSERT INTO settings (key, value) VALUES ('buffer_token', $1), ('watermark', '"@yo"'), ('public_url', '"https://a.b"')`, [JSON.stringify(encrypt('tok', 'vieja'))]);
    const copia = JSON.parse(JSON.stringify(await exportarCopia(pool, 'vieja', 'contraseña1')));
    assert.doesNotMatch(JSON.stringify(copia), /clave-larga|tok"/);
    await resetTables(pool); await migrate(pool);
    await assert.rejects(importarCopia(pool, 'nueva', 'otra', copia), /contraseña/);
    await assert.rejects(importarCopia(pool, 'nueva', 'x', { a: 1 }), /no es una copia/);
    await assert.rejects(importarCopia(pool, 'nueva', 'p', await exportarCopia(pool, 'nueva', 'p')), /no tiene ninguna clave/);
    assert.deepEqual(await importarCopia(pool, 'nueva', 'contraseña1', copia), { ok: true, claves: 1, total: 1, buffer: true });
    assert.equal((await importarCopia(pool, 'nueva', 'contraseña1', copia)).claves, 0);
    const { rows: [c] } = await pool.query(`SELECT * FROM credentials WHERE provider_id = 'groq'`);
    assert.equal(decrypt(c.secret_enc, 'nueva'), 'clave-larga-123'); assert.deepEqual([c.label, c.position, c.options.model], ['mía', 3, 'm']);
    const { rows } = await pool.query(`SELECT key, value FROM settings`); const m = new Map(rows.map((r) => [r.key, r.value]));
    assert.equal(decrypt(m.get('buffer_token'), 'nueva'), 'tok'); assert.equal(m.get('watermark'), '@yo'); assert.equal(m.has('public_url'), false);
  } finally { await pool.end(); }
});
