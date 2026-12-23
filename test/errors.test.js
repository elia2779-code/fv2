const test = require('node:test');
const assert = require('node:assert/strict');
const {
  QuotaError,
  AuthError,
  ProviderError,
  classifyHttpError,
} = require('../src/errors');

test('classifyHttpError: 429 devuelve QuotaError con Retry-After numérico', () => {
  const err = classifyHttpError(429, { message: 'Too many requests' }, '120');
  assert.ok(err instanceof QuotaError);
  assert.equal(err.retryAfterSec, 120);
});

test('classifyHttpError: 429 con Retry-After en fecha HTTP', () => {
  const future = new Date(Date.now() + 90_000).toUTCString();
  const err = classifyHttpError(429, 'rate limited', future);
  assert.ok(err instanceof QuotaError);
  assert.ok(err.retryAfterSec >= 60 && err.retryAfterSec <= 120);
});

test('classifyHttpError: textos de cuota aunque el estado sea 400/500', () => {
  for (const body of [
    'Daily quota exceeded for project',
    'Rate limit reached',
    'You have exceeded your current usage',
    'Insufficient credits remaining',
  ]) {
    const err = classifyHttpError(400, body);
    assert.ok(err instanceof QuotaError, `Debería ser QuotaError para: ${body}`);
  }
});

test('classifyHttpError: 401 y 403 devuelven AuthError', () => {
  assert.ok(classifyHttpError(401, 'Invalid API key') instanceof AuthError);
  assert.ok(classifyHttpError(403, 'Forbidden') instanceof AuthError);
});

test('classifyHttpError: 500 y otros errores devuelven ProviderError', () => {
  const err = classifyHttpError(500, 'Internal server error');
  assert.ok(err instanceof ProviderError);
  assert.match(err.message, /Internal server error/);
});
