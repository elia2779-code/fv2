const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const SESSION_DAYS = 30;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

async function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

function sessionExpiry() {
  return new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function sessionCookie(token, { maxAge = SESSION_DAYS * 24 * 60 * 60 } = {}) {
  const value = token ? encodeURIComponent(token) : '';
  return `fv2sid=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

async function createSession(pool, userId) {
  const token = newToken();
  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
    [hashToken(token), userId, sessionExpiry()],
  );
  return token;
}

async function userFromRequest(pool, req) {
  const token = parseCookies(req).fv2sid;
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.email
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)],
  );
  return rows[0] || null;
}

function requireAuth(pool) {
  return async function requireAuthMiddleware(req, res, next) {
    try {
      const user = await userFromRequest(pool, req);
      if (!user) {
        res.status(401).json({ error: 'Necesitas iniciar sesi\u00f3n.' });
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  userFromRequest,
  requireAuth,
  sessionCookie,
  parseCookies,
  hashToken,
};
