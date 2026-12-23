// Pruebas de las correcciones de integración con APIs reales (respuestas copiadas de los servicios).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { classifyHttpError, AuthError, QuotaError, ProviderError } = require('../src/errors');
const buffer = require('../src/buffer');
const gemini = require('../src/providers/gemini');
const groq = require('../src/providers/groq');
const openrouter = require('../src/providers/openrouter');
const shotstack = require('../src/providers/shotstack');
const creatomate = require('../src/providers/creatomate');
const json2video = require('../src/providers/json2video');
const elevenlabs = require('../src/providers/elevenlabs');
const { getProvider } = require('../src/providers');

function res(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
  };
}

test('clave mala con HTTP 400 se clasifica como AuthError (Gemini, Pixabay, JSON2Video)', () => {
  const gem = classifyHttpError(400, JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }));
  assert.ok(gem instanceof AuthError);
  assert.match(gem.message, /API key not valid/);
  assert.ok(classifyHttpError(400, '[ERROR 400] Invalid or missing API key (https://pixabay.com/api/docs/).') instanceof AuthError);
  assert.ok(classifyHttpError(400, JSON.stringify({ success: false, message: 'Error: Invalid API Key' })) instanceof AuthError);
  const q = classifyHttpError(401, JSON.stringify({ detail: { status: 'quota_exceeded', message: 'This request exceeds your quota.' } }));
  assert.ok(q instanceof QuotaError);
  const other = classifyHttpError(404, JSON.stringify({ hint: 'The requested API endpoint does not exist.' }));
  assert.ok(other instanceof ProviderError);
  assert.equal(other.status, 404);
});

test('proveedores derivados comparten la clave del principal', () => {
  assert.equal(getProvider('gemini_tts').keyFrom, 'gemini');
  assert.equal(getProvider('gemini_image').keyFrom, 'gemini');
  assert.equal(getProvider('groq_whisper').keyFrom, 'groq');
});

test('Gemini: si el modelo por defecto ya no existe, busca otro en la lista y reintenta', async () => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.includes('/models?')) {
      return res({ models: [
        { name: 'models/gemini-9.0-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-9.0-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-9.0-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      ] });
    }
    if (url.includes('gemini-2.5-flash:generateContent')) {
      return res({ error: { code: 404, message: 'models/gemini-2.5-flash is not found for API version v1beta', status: 'NOT_FOUND' } }, 404);
    }
    return res({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  };
  const out = await gemini.test({ id: 1, secret: 'AIzaTEST', options: {} }, { fetch, log() {} });
  assert.ok(out.ok);
  assert.match(out.message, /gemini-9\.0-flash\)/);
  assert.ok(calls.some((u) => u.includes('gemini-9.0-flash:generateContent')));
  assert.equal(gemini.pickModel('tts', [
    { name: 'models/gemini-9.0-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-9.0-flash', supportedGenerationMethods: ['generateContent'] },
  ]), 'gemini-9.0-flash-preview-tts');
});

test('Groq: modelo retirado -> elige otro de la lista', async () => {
  const bodies = [];
  const fetch = async (url, opts = {}) => {
    if (url.endsWith('/models')) return res({ data: [{ id: 'whisper-large-v3' }, { id: 'openai/gpt-oss-120b' }] });
    const body = JSON.parse(opts.body);
    bodies.push(body.model);
    if (body.model === 'llama-3.3-70b-versatile') {
      return res({ error: { message: 'The model `llama-3.3-70b-versatile` has been decommissioned', code: 'model_decommissioned' } }, 400);
    }
    return res({ choices: [{ message: { content: '{"hook":"h","scenes":[{"text":"a","keywords":["sea"]}],"cta":"c"}' } }] });
  };
  const out = await groq.run('script', { topic: 't', language: 'es', duration: 30 }, { id: 1, secret: 'gsk', options: {} }, { fetch, log() {} });
  assert.equal(out.hook, 'h');
  assert.deepEqual(bodies, ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b']);
});

test('OpenRouter: usa openrouter/free por defecto y prueba la clave con /api/v1/key', async () => {
  const urls = [];
  const fetch = async (url, opts = {}) => {
    urls.push(url);
    if (url.endsWith('/api/v1/key')) {
      assert.equal(opts.headers.Authorization, 'Bearer sk-or');
      return res({ data: { label: 'x', is_free_tier: true } });
    }
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'openrouter/free');
    return res({ choices: [{ message: { content: '```json\n{"hook":"h","scenes":[{"text":"a","keywords":["x"]}],"cta":"c"}\n```' } }] });
  };
  const t = await openrouter.test({ secret: 'sk-or', options: {} }, { fetch, log() {} });
  assert.match(t.message, /gratuito/);
  const out = await openrouter.run('script', { topic: 't' }, { secret: 'sk-or', options: {} }, { fetch, log() {} });
  assert.equal(out.scenes.length, 1);
});

test('Shotstack detecta clave Production cuando la Sandbox la rechaza', async () => {
  const fetch = async (url) => {
    if (url.includes('/edit/stage/')) return res({ errors: [{ status: '403', detail: 'Invalid or disabled API key for the Sandbox API.' }] }, 403);
    return res({ success: false, message: 'Not found' }, 404);
  };
  const out = await shotstack.test({ id: 77, secret: 'prod-key', options: {} }, { fetch, log() {} });
  assert.match(out.message, /Production/);
});

test('Creatomate usa la API v2 y JSON2Video acepta clave válida', async () => {
  const seen = [];
  const fetch = async (url) => {
    seen.push(url);
    if (url.includes('creatomate')) return res({ hint: 'Render not found' }, 404);
    return res({ success: false, message: 'Project not found' }, 400);
  };
  assert.ok((await creatomate.test({ secret: 'k', options: {} }, { fetch, log() {} })).ok);
  assert.ok(seen[0].startsWith('https://api.creatomate.com/v2/'));
  assert.ok((await json2video.test({ secret: 'k', options: {} }, { fetch, log() {} })).ok);
  const bad = async () => res({ success: false, message: 'Error: Invalid API Key' }, 400);
  await assert.rejects(json2video.test({ secret: 'k', options: {} }, { fetch: bad, log() {} }), (e) => e instanceof AuthError);
});

test('ElevenLabs: clave con permisos limitados se considera válida', async () => {
  const fetch = async () => res({ detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission user_read' } }, 401);
  const out = await elevenlabs.test({ secret: 'xi', options: {} }, { fetch, log() {} });
  assert.ok(out.ok);
});

test('Buffer: sube el MP4 por organización y crea posts con metadatos por red', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-buf-'));
  const file = path.join(dir, '5.mp4');
  fs.writeFileSync(file, Buffer.from('MP4DATA'));
  const uploads = [];
  const posts = [];
  const fetch = async (url, opts = {}) => {
    if (url === 'https://uploads.buffer.com/uploads') {
      assert.equal(opts.headers['Tus-Resumable'], '1.0.0');
      assert.equal(opts.headers['Upload-Length'], '7');
      assert.match(opts.headers['Upload-Metadata'], /^filename [A-Za-z0-9+/=]+,organizationId [A-Za-z0-9+/=]+$/);
      const meta = Object.fromEntries(opts.headers['Upload-Metadata'].split(',').map((p) => {
        const [k, v] = p.split(' ');
        return [k, Buffer.from(v, 'base64').toString()];
      }));
      uploads.push(meta.organizationId);
      return res({ id: `asset-${meta.organizationId}`, status: 'ready', type: 'video' }, 201);
    }
    const body = JSON.parse(opts.body);
    if (body.query.includes('organizations')) return res({ data: { account: { organizations: [{ id: 'org1' }] } } });
    if (body.query.includes('channels(')) {
      return res({ data: { channels: [
        { id: 'ig', name: 'ig', service: 'instagram' },
        { id: 'yt', name: 'yt', service: 'youtube' },
        { id: 'tt', name: 'tt', service: 'tiktok' },
      ] } });
    }
    posts.push(body.variables.input);
    return res({ data: { createPost: { post: { id: `p-${body.variables.input.channelId}` } } } });
  };
  const results = await buffer.publishVideo({
    token: 't', channelIds: ['ig', 'yt', 'tt', 'nope'], filePath: file, text: 'Hola <b>', title: 'Título <x>', fetchImpl: fetch,
  });
  assert.deepEqual(uploads, ['org1']);
  assert.deepEqual(results.map((r) => r.ok), [true, true, true, false]);
  const ig = posts.find((p) => p.channelId === 'ig');
  assert.deepEqual(ig.assets, [{ video: { id: 'asset-org1' } }]);
  assert.deepEqual(ig.metadata, { instagram: { type: 'reel', shouldShareToFeed: true } });
  const yt = posts.find((p) => p.channelId === 'yt');
  assert.equal(yt.metadata.youtube.title, 'Título x');
  assert.equal(yt.metadata.youtube.categoryId, '22');
  assert.equal(yt.text, 'Hola b');
  assert.equal(posts.find((p) => p.channelId === 'tt').metadata, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Buffer: sin permiso de subida explica cómo crear una clave con assets:write', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-buf-'));
  const file = path.join(dir, '5.mp4');
  fs.writeFileSync(file, 'x');
  const fetch = async (url, opts = {}) => {
    if (url.startsWith('https://uploads.buffer.com')) return res({ error: 'forbidden' }, 403);
    const body = JSON.parse(opts.body);
    if (body.query.includes('organizations')) return res({ data: { account: { organizations: [{ id: 'o' }] } } });
    return res({ data: { channels: [{ id: 'tt', service: 'tiktok' }] } });
  };
  const results = await buffer.publishVideo({ token: 't', channelIds: ['tt'], filePath: file, text: 'x', title: 'x', fetchImpl: fetch });
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /assets:write/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fallo de red sin internet da un mensaje claro en español', async () => {
  const { callFetch } = require('../src/providers/common');
  const fetch = async () => {
    const e = new TypeError('fetch failed');
    e.cause = { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND api.groq.com' };
    throw e;
  };
  await assert.rejects(callFetch({ fetch }, 'https://api.groq.com/x', {}, 'k'), (e) => {
    assert.match(e.message, /no tiene acceso a internet/);
    assert.match(e.message, /api\.groq\.com/);
    return true;
  });
});
