const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

test('la portada pide app.js y styles.css con la huella de su versión', async () => {
  const app = createApp({ pool: { query: async () => ({ rows: [] }) }, secret: 'x' });
  const server = app.listen(0); await new Promise((r) => server.once('listening', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const r = await fetch(`${base}/`); const html = await r.text();
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    const urls = html.match(/\/(app\.js|styles\.css)\?v=[0-9a-f]{12}/g);
    assert.equal(urls.length, 2);
    for (const u of urls) assert.equal((await fetch(base + u)).status, 200);
  } finally { server.close(); }
});
