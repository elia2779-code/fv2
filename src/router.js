const { QuotaError, AuthError, AllProvidersFailed } = require('./errors');
const { decrypt } = require('./crypto');
const { getProvider } = require('./providers');

function nextUtcMidnight(from = new Date()) {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 1));
}

function exhaustionUntil(retryAfterSec, now = new Date()) {
  let until = nextUtcMidnight(now);
  const seconds = Number(retryAfterSec);
  if (Number.isFinite(seconds) && seconds > 0) {
    const retryAt = new Date(now.getTime() + seconds * 1000);
    if (retryAt > until) until = retryAt;
  }
  return until;
}

function asObject(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return value;
}

function clip(message) {
  return String(message || '').slice(0, 500);
}

function redact(message, secret) {
  if (!secret) return clip(message);
  return clip(String(message || '').split(String(secret)).join('[clave]'));
}

async function bumpUsage(pool, credentialId, step, field) {
  const uses = field === 'uses' ? 1 : 0;
  const failures = field === 'failures' ? 1 : 0;
  await pool.query(
    `INSERT INTO credential_usage (credential_id, step, day, uses, failures)
     VALUES ($1, $2, (now() AT TIME ZONE 'utc')::date, $3, $4)
     ON CONFLICT (credential_id, step, day)
     DO UPDATE SET uses = credential_usage.uses + EXCLUDED.uses,
                   failures = credential_usage.failures + EXCLUDED.failures`,
    [credentialId, step, uses, failures],
  );
}

async function markExhausted(pool, credentialId, step, until) {
  await pool.query(
    `INSERT INTO credential_state (credential_id, step, exhausted_until)
     VALUES ($1, $2, $3)
     ON CONFLICT (credential_id, step)
     DO UPDATE SET exhausted_until = EXCLUDED.exhausted_until`,
    [credentialId, step, until],
  );
}

async function markFailure(pool, credentialId, step, message) {
  await pool.query(
    `INSERT INTO credential_state (credential_id, step, last_error, last_error_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (credential_id, step)
     DO UPDATE SET last_error = EXCLUDED.last_error, last_error_at = now()`,
    [credentialId, step, message],
  );
  await bumpUsage(pool, credentialId, step, 'failures');
}

async function runWithFallback({ pool, step, call, secret, providers, prefer = null, alProbar = null }) {
  if (!secret) throw new Error('Falta la clave de cifrado');
  const registry = providers || null;
  const known = (id) => {
    if (registry) {
      if (registry instanceof Map) return registry.get(id) || null;
      const found = registry.find((p) => p.id === id);
      return found || null;
    }
    return getProvider(id);
  };

  const { rows: providerRows } = await pool.query(
    `SELECT provider_id, enabled FROM step_providers WHERE step = $1 ORDER BY position ASC, provider_id ASC`,
    [step],
  );

  // El proveedor preferido (por ejemplo, el de la voz elegida) va primero aunque esté más abajo en la lista
  const orden = prefer ? [...providerRows].sort((a, b) => Number(b.provider_id === prefer) - Number(a.provider_id === prefer)) : providerRows;

  const attempts = [];
  for (const row of orden) {
    if (!row.enabled) continue;
    const provider = known(row.provider_id);
    if (!provider) continue;

    const { rows: creds } = await pool.query(
      `SELECT c.id, c.label, c.secret_enc, c.options, c.position
       FROM credentials c
       LEFT JOIN credential_state s
         ON s.credential_id = c.id AND s.step = $2
       WHERE c.provider_id = $1
         AND c.enabled = true
         AND (s.exhausted_until IS NULL OR s.exhausted_until <= now())
       ORDER BY c.position ASC, c.id ASC`,
      [provider.keyFrom || row.provider_id, step],
    );

    for (const credRow of creds) {
      let plain = '';
      try {
        plain = decrypt(credRow.secret_enc, secret);
      } catch (err) {
        const message = 'No se pudo descifrar la clave';
        const started = Date.now();
        await markFailure(pool, credRow.id, step, message);
        attempts.push({
          provider: provider.id,
          credential: credRow.label,
          outcome: 'error',
          message,
          ms: Date.now() - started,
        });
        continue;
      }
      const cred = {
        id: credRow.id,
        label: credRow.label,
        secret: plain,
        options: asObject(credRow.options),
      };
      // Avisa de qué credencial se va a usar, para verla en pantalla mientras trabaja
      if (alProbar) await alProbar({ provider: provider.id, credential: cred.label, attempts });
      const started = Date.now();
      try {
        const result = await call(provider, cred);
        const ms = Date.now() - started;
        await bumpUsage(pool, cred.id, step, 'uses');
        attempts.push({
          provider: provider.id,
          credential: cred.label,
          outcome: 'ok',
          message: '',
          ms,
        });
        return { result, provider, credential: cred, attempts };
      } catch (err) {
        const ms = Date.now() - started;
        const message = redact(err && err.message, plain);
        if (err instanceof QuotaError || err?.name === 'QuotaError') {
          // Un límite por minuto (espera corta) no agota la clave hasta mañana
          const corta = err.retryAfterSec > 0 && err.retryAfterSec <= 600;
          const until = corta ? new Date(Date.now() + (err.retryAfterSec + 2) * 1000) : exhaustionUntil(err.retryAfterSec);
          await markExhausted(pool, cred.id, step, until);
          attempts.push({ provider: provider.id, credential: cred.label, outcome: 'quota', message, ms });
        } else if (err instanceof AuthError || err?.name === 'AuthError') {
          await markFailure(pool, cred.id, step, message);
          attempts.push({ provider: provider.id, credential: cred.label, outcome: 'auth', message, ms });
        } else {
          await markFailure(pool, cred.id, step, message);
          attempts.push({ provider: provider.id, credential: cred.label, outcome: 'error', message, ms });
        }
      }
    }
  }

  if (!attempts.length) {
    throw new AllProvidersFailed(
      'No hay credenciales activas para este paso (o todas est\u00e1n agotadas hasta ma\u00f1ana). A\u00f1ade una clave gratuita en el panel de IA.',
      attempts,
    );
  }
  const quotaOnly = attempts.every((a) => a.outcome === 'quota');
  throw new AllProvidersFailed(
    quotaOnly
      ? 'Todas las credenciales de este paso agotaron su cuota gratuita de hoy. A\u00f1ade m\u00e1s credenciales o reint\u00e9ntalo ma\u00f1ana.'
      : 'Ning\u00fan proveedor disponible pudo completar este paso. Abre la caja del paso para ver los errores de cada intento.',
    attempts,
  );
}

module.exports = { runWithFallback, exhaustionUntil, nextUtcMidnight };
