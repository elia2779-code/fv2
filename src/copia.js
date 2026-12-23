// Pasa las claves y ajustes de una instalación a otra en un archivo cifrado con la contraseña de la cuenta.
const crypto = require('crypto');
const { promisify } = require('util');
const { encrypt, decrypt } = require('./crypto');

const scrypt = promisify(crypto.scrypt);
const N = 2 ** 15;
const llave = (password, sal) => scrypt(password, sal, 32, { N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
// La dirección pública no se copia: apunta a la otra instalación
const AJUSTES = ['watermark', 'buffer_channels', 'steps_enabled', 'default_language', 'default_voices'];
const fallo = (m) => Object.assign(new Error(m), { copia: true });

async function exportarCopia(pool, secret, password) {
  const abrir = (v) => { try { return v ? decrypt(v, secret) : ''; } catch { return ''; } };
  const { rows: creds } = await pool.query(`SELECT provider_id, label, secret_enc, options, position, enabled FROM credentials WHERE secret_enc <> '' ORDER BY provider_id, position, id`);
  const { rows: ajustes } = await pool.query(`SELECT key, value FROM settings`);
  const { rows: orden } = await pool.query(`SELECT step, provider_id, position, enabled FROM step_providers ORDER BY step, position`);
  const mapa = new Map(ajustes.map((r) => [r.key, r.value]));
  const datos = {
    credenciales: creds.map(({ secret_enc, ...c }) => ({ ...c, clave: abrir(secret_enc) })).filter((c) => c.clave),
    ajustes: Object.fromEntries(AJUSTES.filter((k) => mapa.has(k)).map((k) => [k, mapa.get(k)])),
    buffer_token: abrir(mapa.get('buffer_token')),
    orden,
  };
  const sal = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await llave(password, sal), iv);
  const cuerpo = Buffer.concat([c.update(JSON.stringify(datos), 'utf8'), c.final()]);
  return { tipo: 'fabrica-viral-copia', version: 1, sal: sal.toString('base64'), iv: iv.toString('base64'), sello: c.getAuthTag().toString('base64'), cuerpo: cuerpo.toString('base64') };
}

async function importarCopia(pool, secret, password, copia) {
  if (copia?.tipo !== 'fabrica-viral-copia' || copia.version !== 1) throw fallo('Ese archivo no es una copia de claves de Fábrica Viral.');
  let datos;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', await llave(password, Buffer.from(String(copia.sal), 'base64')), Buffer.from(String(copia.iv), 'base64'), { authTagLength: 16 });
    d.setAuthTag(Buffer.from(String(copia.sello), 'base64'));
    datos = JSON.parse(Buffer.concat([d.update(Buffer.from(String(copia.cuerpo), 'base64')), d.final()]).toString('utf8'));
  } catch { throw fallo('No se pudo abrir la copia. Escribe la contraseña de la Fábrica Viral donde la creaste.'); }

  if (!(datos.credenciales || []).length) throw fallo('Esa copia no tiene ninguna clave. Seguramente la descargaste desde fv2: descárgala desde la Fábrica Viral vieja (puerto 8501).');

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // No se repiten las claves que ya están
    const { rows } = await db.query(`SELECT provider_id, secret_enc FROM credentials WHERE secret_enc <> ''`);
    const ya = new Set(rows.map((r) => { try { return `${r.provider_id}:${decrypt(r.secret_enc, secret)}`; } catch { return ''; } }));
    let claves = 0;
    for (const c of datos.credenciales || []) {
      if (ya.has(`${c.provider_id}:${c.clave}`)) continue;
      await db.query(
        `INSERT INTO credentials (provider_id, label, secret_enc, options, position, enabled) VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
        [String(c.provider_id), String(c.label), encrypt(String(c.clave), secret), JSON.stringify(c.options || {}), Number(c.position) || 0, c.enabled !== false],
      );
      claves += 1;
    }
    const poner = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
    for (const k of AJUSTES) if (datos.ajustes?.[k] !== undefined) await poner(k, datos.ajustes[k]);
    if (datos.buffer_token) await poner('buffer_token', encrypt(datos.buffer_token, secret));
    for (const o of datos.orden || []) {
      await db.query(
        `INSERT INTO step_providers (step, provider_id, position, enabled) VALUES ($1, $2, $3, $4) ON CONFLICT (step, provider_id) DO UPDATE SET position = EXCLUDED.position, enabled = EXCLUDED.enabled`,
        [String(o.step), String(o.provider_id), Number(o.position) || 0, o.enabled !== false],
      );
    }
    await db.query('COMMIT');
    return { ok: true, claves, total: datos.credenciales.length, buffer: Boolean(datos.buffer_token) };
  } catch (err) { await db.query('ROLLBACK').catch(() => {}); throw err; } finally { db.release(); }
}

module.exports = { exportarCopia, importarCopia };
