class QuotaError extends Error {
  constructor(message, retryAfterSec) {
    super(message || 'Cuota agotada');
    this.name = 'QuotaError';
    this.retryAfterSec = retryAfterSec == null ? null : Number(retryAfterSec);
  }
}

class AuthError extends Error {
  constructor(message) {
    super(message || 'Clave rechazada');
    this.name = 'AuthError';
  }
}

class ProviderError extends Error {
  constructor(message) {
    super(message || 'Error del proveedor');
    this.name = 'ProviderError';
  }
}

class AllProvidersFailed extends Error {
  constructor(message, attempts) {
    super(message || 'Ningún proveedor disponible pudo completar este paso.');
    this.name = 'AllProvidersFailed';
    this.attempts = Array.isArray(attempts) ? attempts : [];
  }
}

const QUOTA_RE = /quota|rate limit|rate_limit|resource_exhausted|exceeded your|limit exceeded|insufficient credits|not enough credits|credits exhausted|quota_exceeded/i;

function parseRetryAfter(retryAfter) {
  if (retryAfter == null || retryAfter === '') return null;
  const n = Number(retryAfter);
  if (Number.isFinite(n)) return Math.max(0, n);
  const when = Date.parse(String(retryAfter));
  if (!Number.isNaN(when)) return Math.max(0, Math.round((when - Date.now()) / 1000));
  return null;
}

// Muchos servicios responden 400 (no 401) cuando la clave es mala: Gemini, Pixabay, JSON2Video…
const AUTH_RE = /api[ _-]?key not valid|invalid[ _-]?(or missing )?api[ _-]?key|api_key_invalid|invalid_api_key|missing authentication|unauthori[sz]ed|invalid token|access token is not valid|missing_permissions|detected_unusual_activity/i;

// Extrae el mensaje legible de las respuestas JSON de error más comunes.
function readableMessage(text) {
  try {
    const j = JSON.parse(text);
    const candidates = [
      j?.error?.message, j?.detail?.message, j?.errors?.[0]?.detail, j?.errors?.[0]?.message,
      j?.message, j?.hint, typeof j?.error === 'string' ? j.error : null, typeof j?.detail === 'string' ? j.detail : null,
    ];
    const found = candidates.find((c) => typeof c === 'string' && c.trim());
    if (found) return found.trim();
  } catch { /* no es JSON */ }
  return null;
}

function classifyHttpError(status, body, retryAfter) {
  const text = body == null ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  const raw = (readableMessage(text) || text).replace(/\s+/g, ' ').trim().slice(0, 400);
  const snippet = raw ? `${raw} (HTTP ${status})` : '';
  const retryAfterSec = parseRetryAfter(retryAfter);
  if (status === 429 || QUOTA_RE.test(text)) {
    // Límite por minuto de Gemini: se recupera enseguida, no hay que esperar a mañana
    if (retryAfterSec == null && /PerMinute/i.test(text) && !/PerDay/i.test(text)) return new QuotaError(snippet || 'L\u00edmite por minuto', 60);
    return new QuotaError(snippet || 'Cuota agotada', retryAfterSec);
  }
  if (status === 401 || status === 403 || AUTH_RE.test(text)) {
    return new AuthError(snippet || 'Clave rechazada');
  }
  const err = new ProviderError(snippet || `Error del proveedor (HTTP ${status})`);
  err.status = status;
  return err;
}

module.exports = {
  QuotaError,
  AuthError,
  ProviderError,
  AllProvidersFailed,
  classifyHttpError,
};
