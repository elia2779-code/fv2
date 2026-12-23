const test = require('node:test');
const assert = require('node:assert/strict');
const gemini = require('../src/providers/gemini');
const groq = require('../src/providers/groq');
const wikipedia = require('../src/providers/wikipedia');
const { classifyHttpError } = require('../src/errors');

const cred = { id: 1, label: 'X', secret: 'clave', options: {} };
const LISTA = 'Aquí van:\n- **Dato uno** con la cifra 30000 grados [1].\n- Dato dos con la fecha 1990.\n- Dato tres sobre el tema pedido.';
function ctxCon(body, seen = []) {
  return { log: () => {}, fetch: async (url, o = {}) => { seen.push({ url: String(url), body: o.body ? JSON.parse(o.body) : null }); const t = JSON.stringify(body); return { ok: true, status: 200, headers: new Headers(), text: async () => t }; } };
}

test('Gemini investiga con la búsqueda de Google y devuelve datos y fuentes', async () => {
  const seen = [];
  const out = await gemini.run('research', { topic: 'rayos', language: 'es' }, cred, ctxCon({ candidates: [{ content: { parts: [{ text: LISTA }] }, groundingMetadata: { webSearchQueries: ['rayos'], groundingChunks: [{ web: { uri: 'https://a.test', title: 'A' } }] } }] }, seen));
  assert.deepEqual(seen[0].body.tools, [{ google_search: {} }]);
  assert.equal(out.datos.length, 3);
  assert.equal(out.datos[0], 'Dato uno con la cifra 30000 grados.');
  assert.deepEqual(out.fuentes, [{ titulo: 'A', url: 'https://a.test' }]);
  await assert.rejects(gemini.run('research', { topic: 'x' }, cred, ctxCon({ candidates: [{ content: { parts: [{ text: LISTA }] } }] })), /sin buscar/);
});

test('Groq investiga con browser_search y exige que haya buscado', async () => {
  const seen = [];
  const content = `${LISTA.replace('grados [1]', 'grados\u30101\u2020L2-L5\u3011')}\n\nFUENTES:\nhttps://b.test/a\nhttps://b.test/a`;
  const out = await groq.run('research', { topic: 'rayos', language: 'es' }, cred, ctxCon({ choices: [{ message: { content } }] }, seen));
  assert.equal(seen[0].body.model, 'openai/gpt-oss-120b');
  assert.deepEqual(seen[0].body.tools, [{ type: 'browser_search' }]);
  assert.equal(out.datos.length, 3);
  assert.deepEqual(out.fuentes, [{ titulo: 'b.test/a', url: 'https://b.test/a' }]);
  seen.length = 0;
  await assert.rejects(groq.run('research', { topic: 'x' }, cred, ctxCon({ choices: [{ message: { content: LISTA } }] }, seen)), /sin buscar/);
  assert.equal(seen.length, 2); // probó los dos modelos
});

test('Wikipedia limpia la pregunta y devuelve frases con su artículo', async () => {
  assert.deepEqual(wikipedia._consulta('sabias cuanto gana el campeon mundial de clash royale?? investiga sobre ese tema y crea el video'), ['campeon', 'mundial', 'clash', 'royale']);
  const out = await wikipedia.run('research', { topic: 'La Luna', language: 'es' }, {}, ctxCon({ query: { pages: [{ index: 1, title: 'Luna', fullurl: 'https://es.wikipedia.org/wiki/Luna', extract: 'La Luna es el único satélite natural de la Tierra. Está a unos 384400 kilómetros de distancia.' }] } }));
  assert.equal(out.datos.length, 2);
  assert.match(out.datos[0], /^Luna: /);
  assert.equal(out.fuentes[0].url, 'https://es.wikipedia.org/wiki/Luna');
  // Un artículo que no habla del tema se descarta
  await assert.rejects(wikipedia.run('research', { topic: 'campeón mundial de Clash Royale', language: 'es' }, {}, ctxCon({ query: { pages: [{ index: 1, title: 'Steve Austin', extract: 'Steve Austin ha sido seis veces campeón mundial de lucha libre profesional.' }] } })), /no tiene artículos/);
});

test('el límite por minuto de Gemini no agota la clave hasta mañana', () => {
  const porMinuto = classifyHttpError(429, '{"error":{"message":"quota","details":[{"quotaId":"GenerateRequestsPerMinutePerProject"}]}}');
  assert.equal(porMinuto.retryAfterSec, 60);
  const porDia = classifyHttpError(429, '{"error":{"message":"quota","details":[{"quotaId":"GenerateRequestsPerDayPerProject"}]}}');
  assert.equal(porDia.retryAfterSec, null);
});
