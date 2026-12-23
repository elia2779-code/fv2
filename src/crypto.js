const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function normalizeKey(key) {
  if (Buffer.isBuffer(key) && key.length === 32) return key;
  return crypto.createHash('sha256').update(String(key), 'utf8').digest();
}

function encrypt(text, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', normalizeKey(key), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, data]).toString('base64');
}

function decrypt(blob, key) {
  if (blob == null || blob === '') return '';
  const buf = Buffer.from(String(blob), 'base64');
  if (buf.length < 28) {
    const err = new Error('No se pudo descifrar');
    err.name = 'DecryptError';
    throw err;
  }
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', normalizeKey(key), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function sign(relPath, exp, key) {
  return crypto.createHmac('sha256', normalizeKey(key)).update(`${relPath}|${exp}`).digest('hex');
}

function verify(relPath, exp, sig, key) {
  const expected = sign(relPath, exp, key);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(sig || ''));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function loadSecret(dataDir) {
  const fromEnv = process.env.APP_SECRET;
  if (fromEnv && String(fromEnv).trim()) return String(fromEnv).trim();
  const file = path.join(dataDir, 'secret.key');
  if (fs.existsSync(file)) {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing) return existing;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

function maskSecret(secret) {
  const s = String(secret || '');
  if (!s) return '';
  if (s.length <= 4) return '\u2022\u2022\u2022\u2022';
  return `\u2022\u2022\u2022\u2022${s.slice(-4)}`;
}

function buildSignedUrl(publicUrl, relPath, key, ttlSec = 48 * 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = sign(relPath, exp, key);
  const base = String(publicUrl || '').replace(/\/$/, '');
  const encoded = String(relPath).split('/').map(encodeURIComponent).join('/');
  return `${base}/pub/${encoded}?exp=${exp}&sig=${sig}`;
}

module.exports = {
  encrypt,
  decrypt,
  sign,
  verify,
  loadSecret,
  maskSecret,
  buildSignedUrl,
  normalizeKey,
};
