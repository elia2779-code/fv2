const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  encrypt,
  decrypt,
  sign,
  verify,
  loadSecret,
  maskSecret,
  buildSignedUrl,
} = require('../src/crypto');

test('encrypt / decrypt roundtrip con clave correcta', () => {
  const key = 'clave-secreta-de-prueba';
  const plain = 'sk-super-secret-123456';
  const blob = encrypt(plain, key);
  assert.notEqual(blob, plain);
  assert.ok(!blob.includes(plain));
  assert.equal(decrypt(blob, key), plain);
});

test('decrypt falla con clave incorrecta o blob alterado', () => {
  const blob = encrypt('secreto-valioso', 'clave-A');
  assert.throws(() => decrypt(blob, 'clave-B'));
  const tampered = blob.slice(0, -4) + 'AAAA';
  assert.throws(() => decrypt(tampered, 'clave-A'));
});

test('sign / verify acepta firma válida y rechaza manipulada o ruta/exp distintos', () => {
  const key = 'firma-clave';
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sig = sign('media/1/voice.mp3', exp, key);
  assert.equal(verify('media/1/voice.mp3', exp, sig, key), true);
  assert.equal(verify('media/2/voice.mp3', exp, sig, key), false);
  assert.equal(verify('media/1/voice.mp3', exp + 1, sig, key), false);
  assert.equal(verify('media/1/voice.mp3', exp, sig.slice(0, -2) + '00', key), false);
  assert.equal(verify('media/1/voice.mp3', exp, sig, 'otra-clave'), false);
});

test('buildSignedUrl genera URL verificable y maskSecret oculta la clave', () => {
  const key = 'secret-url-key';
  const url = buildSignedUrl('https://videos.test/', 'media/7/voice.mp3', key, 60);
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://videos.test');
  const exp = Number(parsed.searchParams.get('exp'));
  const sig = parsed.searchParams.get('sig');
  assert.equal(verify('media/7/voice.mp3', exp, sig, key), true);
  assert.equal(maskSecret('abcdef1234'), '••••1234');
  assert.equal(maskSecret('ab'), '••••');
  assert.equal(maskSecret(''), '');
});

test('loadSecret persiste secret.key cuando no existe APP_SECRET', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-secret-'));
  const prev = process.env.APP_SECRET;
  delete process.env.APP_SECRET;
  try {
    const s1 = loadSecret(dir);
    const s2 = loadSecret(dir);
    assert.ok(s1.length >= 32);
    assert.equal(s1, s2);
    assert.ok(fs.existsSync(path.join(dir, 'secret.key')));
  } finally {
    if (prev !== undefined) process.env.APP_SECRET = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
