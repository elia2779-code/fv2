const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPool, migrate, resetTables } = require('../src/db');
const { encrypt } = require('../src/crypto');
const { listarVoces, muestraEdge, proveedorDeVoz } = require('../src/voces');
const { runWithFallback } = require('../src/router');
const elevenlabs = require('../src/providers/elevenlabs');
const edge = require('../src/providers/edge_tts');

const SECRET = 'voces-secret';

test('la voz elegida decide el proveedor y llega al servicio correcto', async () => {
  assert.equal(proveedorDeVoz('es-MX-DaliaNeural'), 'edge_tts');
  assert.equal(proveedorDeVoz('elevenlabs:abc'), 'elevenlabs');
  assert.equal(proveedorDeVoz(''), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-voz-'));
  try {
    let url = '';
    await elevenlabs.run('voice', { text: 'hola', videoId: 1, voice: 'elevenlabs:abc' }, { secret: 'k', options: { voice_id: 'otra' } }, { dataDir: dir, log: () => {}, fetch: async (u) => { url = u; const t = JSON.stringify({ audio_base64: 'AAAA' }); return { ok: true, status: 200, headers: new Headers(), text: async () => t }; } });
    assert.match(url, /text-to-speech\/abc\//);
    let usada = '';
    const ctx = { dataDir: dir, log: () => {}, edgeSynthesize: async (_t, v) => { usada = v; return { words: [] }; } };
    await edge.run('voice', { text: 'hola', videoId: 1, language: 'es', voice: 'es-CO-GonzaloNeural' }, {}, ctx);
    assert.equal(usada, 'es-CO-GonzaloNeural');
    await edge.run('voice', { text: 'hola', videoId: 1, language: 'es', voice: 'elevenlabs:abc' }, {}, ctx);
    assert.match(usada, /^es-/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('muestraEdge crea la muestra una sola vez y rechaza voces desconocidas', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-muestra-'));
  try {
    let n = 0; const synthesize = async (_t, _v, out) => { n += 1; fs.writeFileSync(out, 'MP3'); };
    const [a, b] = await Promise.all([muestraEdge('es-MX-DaliaNeural', { dataDir: dir, synthesize }), muestraEdge('es-MX-DaliaNeural', { dataDir: dir, synthesize })]);
    assert.equal(a, b); await muestraEdge('es-MX-DaliaNeural', { dataDir: dir, synthesize });
    assert.equal(n, 1); assert.equal(fs.readFileSync(a, 'utf8'), 'MP3');
    assert.equal(await muestraEdge('../../secret', { dataDir: dir, synthesize }), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('lista de voces con ElevenLabs y orden preferido', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool(); await migrate(pool);
  try {
    await resetTables(pool);
    await pool.query(`INSERT INTO credentials (provider_id, label, secret_enc) VALUES ('elevenlabs', 'E', $1)`, [encrypt('clave', SECRET)]);
    const ok = JSON.stringify({ voices: [{ voice_id: 'v1', name: 'Ana', labels: { gender: 'female' }, preview_url: 'https://a.test/en.mp3', verified_languages: [{ language: 'es', preview_url: 'https://a.test/es.mp3' }] }] });
    const r = await listarVoces({ pool, secret: SECRET, language: 'es', fetch: async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => ok }) });
    const v = r.voices.find((x) => x.provider === 'elevenlabs');
    assert.deepEqual(v, { id: 'elevenlabs:v1', name: 'Ana', detail: 'Mujer', provider: 'elevenlabs', sample: 'https://a.test/es.mp3' });
    assert.ok(r.voices.filter((x) => x.provider === 'edge_tts').length > 10);
    const malo = await listarVoces({ pool, secret: SECRET, language: 'es', fetch: async () => ({ ok: false, status: 401, headers: new Headers(), text: async () => '{"detail":{"status":"missing_permissions","message":"missing the permission voices_read"}}' }) });
    assert.match(malo.warning, /permiso/);
    const orden = [];
    await runWithFallback({ pool, step: 'voice', secret: SECRET, prefer: 'edge_tts', call: async (p) => { orden.push(p.id); return {}; } });
    assert.deepEqual(orden, ['edge_tts']);
  } finally { await pool.end(); }
});
