const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createPool, migrate, resetTables } = require('../src/db');
const { createApp } = require('../src/app');
const { sign } = require('../src/crypto');

const SECRET = 'api-test-secret-123456';

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, base: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('API HTTP: setup único, login, cookies, cabeceras, CRUD de credenciales, orden, ajustes, /pub firmado, /health y /', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool();
  await migrate(pool);
  await resetTables(pool);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-api-'));
  const app = createApp({ pool, dataDir, secret: SECRET, autoStartWorker: false });
  const { server, base } = await listen(app);

  try {
    // /health y GET /
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });
    assert.equal(healthRes.headers.get('x-frame-options'), null);

    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /<!doctype html>/i);
    assert.equal(homeRes.headers.get('x-frame-options'), null);

    // auth/state antes de setup
    const st0 = await (await fetch(`${base}/api/auth/state`)).json();
    assert.equal(st0.setupNeeded, true);
    assert.equal(st0.user, null);

    // Rutas protegidas -> 401 sin cookie
    assert.equal((await fetch(`${base}/api/videos`)).status, 401);
    assert.equal((await fetch(`${base}/api/ai`)).status, 401);
    assert.equal((await fetch(`${base}/api/settings`)).status, 401);

    // Setup inicial -> cookie HttpOnly, SameSite=Lax, sin Secure
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'password123' }),
    });
    assert.equal(setupRes.status, 201);
    const setCookie = setupRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.ok(!/;\s*Secure\b/i.test(setCookie), `Cookie no debe tener Secure: ${setCookie}`);
    const cookie = setCookie.split(';')[0];

    // Segundo setup -> 4xx
    const setup2 = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'otro@test.local', password: 'password123' }),
    });
    assert.ok(setup2.status >= 400 && setup2.status < 500);

    // Login con contraseña incorrecta -> 401
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'mal' }),
    });
    assert.equal(badLogin.status, 401);

    // Login correcto -> 200
    const goodLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@test.local', password: 'password123' }),
    });
    assert.equal(goodLogin.status, 200);

    const authHeaders = { Cookie: cookie, 'Content-Type': 'application/json' };

    // CRUD de credenciales: secreto nunca en claro
    const c1 = await (await fetch(`${base}/api/credentials`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider_id: 'groq', label: 'Cuenta 1', secret: 'gsk_secret_value_1111', options: {} }),
    })).json();
    assert.equal(c1.masked, '••••1111');
    assert.equal(c1.secret, undefined);

    const c2 = await (await fetch(`${base}/api/credentials`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider_id: 'groq', label: 'Cuenta 2', secret: 'gsk_secret_value_2222', options: {} }),
    })).json();

    // Ordenar credenciales
    const ordRes = await fetch(`${base}/api/credentials/order`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ provider_id: 'groq', ids: [c2.id, c1.id] }),
    });
    assert.equal(ordRes.status, 200);

    // Ordenar proveedores de sección
    const secOrdRes = await fetch(`${base}/api/ai/script/order`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ providers: [{ id: 'groq', enabled: true }, { id: 'gemini', enabled: false }] }),
    });
    assert.equal(secOrdRes.status, 200);

    const aiData = await (await fetch(`${base}/api/ai`, { headers: { Cookie: cookie } })).json();
    const aiText = JSON.stringify(aiData);
    assert.ok(!aiText.includes('gsk_secret_value_1111'));
    assert.ok(!aiText.includes('gsk_secret_value_2222'));
    const scriptSec = aiData.sections.find((s) => s.key === 'script');
    assert.equal(scriptSec.providers[0].id, 'groq');
    assert.equal(scriptSec.providers[1].enabled, false);
    assert.equal(scriptSec.providers[0].credentials[0].id, c2.id);

    // Actualizar y borrar credencial
    const patchRes = await (await fetch(`${base}/api/credentials/${c1.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ label: 'Cuenta 1 editada', enabled: false }),
    })).json();
    assert.equal(patchRes.label, 'Cuenta 1 editada');
    assert.equal(patchRes.enabled, false);
    assert.equal(patchRes.masked, '••••1111');

    assert.equal((await fetch(`${base}/api/credentials/${c1.id}`, { method: 'DELETE', headers: { Cookie: cookie } })).status, 200);

    // Settings nunca devuelve buffer_token
    const putSet = await (await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ public_url: 'https://videos.test', buffer_token: 'buf-secret-token-999' }),
    })).json();
    assert.equal(putSet.hasBufferToken, true);
    assert.equal(putSet.buffer_token, undefined);
    assert.ok(!JSON.stringify(putSet).includes('buf-secret-token-999'));

    const getSet = await (await fetch(`${base}/api/settings`, { headers: { Cookie: cookie } })).json();
    assert.equal(getSet.hasBufferToken, true);
    assert.ok(!JSON.stringify(getSet).includes('buf-secret-token-999'));

    // Borrar buffer_token con cadena vacía
    const delTok = await (await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ buffer_token: '' }),
    })).json();
    assert.equal(delTok.hasBufferToken, false);

    // /pub firmado: válido vs manipulado vs caducado
    fs.mkdirSync(path.join(dataDir, 'media', '9'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'media', '9', 'voice.mp3'), '0123456789');

    const expValid = Math.floor(Date.now() / 1000) + 300;
    const sigValid = sign('media/9/voice.mp3', expValid, SECRET);
    const pubOk = await fetch(`${base}/pub/media/9/voice.mp3?exp=${expValid}&sig=${sigValid}`);
    assert.equal(pubOk.status, 200);
    assert.equal(await pubOk.text(), '0123456789');

    const pubRange = await fetch(`${base}/pub/media/9/voice.mp3?exp=${expValid}&sig=${sigValid}`, {
      headers: { Range: 'bytes=2-5' },
    });
    assert.equal(pubRange.status, 206);
    assert.equal(await pubRange.text(), '2345');

    const pubBad = await fetch(`${base}/pub/media/9/voice.mp3?exp=${expValid}&sig=bad`);
    assert.equal(pubBad.status, 403);

    const expOld = Math.floor(Date.now() / 1000) - 60;
    const sigOld = sign('media/9/voice.mp3', expOld, SECRET);
    const pubExp = await fetch(`${base}/pub/media/9/voice.mp3?exp=${expOld}&sig=${sigOld}`);
    assert.equal(pubExp.status, 403);
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    await pool.end();
  }
});
