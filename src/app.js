const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { STEPS, SECTIONS, LANGUAGES, STEP_ORDER } = require('./catalog');
const { encrypt, decrypt, verify, maskSecret } = require('./crypto');
const {
  hashPassword, verifyPassword, createSession, userFromRequest, requireAuth, sessionCookie, parseCookies, hashToken,
} = require('./auth');
const { listProviders, getProvider } = require('./providers');
const bufferApi = require('./buffer');
const { listarVoces, muestraEdge, esElevenLabs, esEdge } = require('./voces');
const { exportarCopia, importarCopia } = require('./copia');
const { synthesizeWithEdge } = require('./providers/edge_tts');
const {
  normalizePublicUrl, getPublicSettings, getBufferToken, createVideo, resetFromStep, approveAndPublish, createWorker, ESTILOS, MAX_DURACION,
} = require('./pipeline');

const { crearHorario, leerConfig, guardarConfig } = require('./horario');

function sendFileWithRange(req, res, filePath, contentType) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.status(404).json({ error: 'Archivo no encontrado.' });
    return;
  }
  if (!stat.isFile()) {
    res.status(404).json({ error: 'Archivo no encontrado.' });
    return;
  }
  const total = stat.size;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');

  const range = req.headers.range;
  if (range) {
    const match = String(range).match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
    if (start >= total || start > end || Number.isNaN(start) || Number.isNaN(end)) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(total));
  fs.createReadStream(filePath).pipe(res);
}

function guessContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

function safeResolve(baseDir, relPath) {
  const resolvedBase = path.resolve(baseDir);
  const full = path.resolve(resolvedBase, relPath);
  if (full !== resolvedBase && !full.startsWith(resolvedBase + path.sep)) return null;
  return full;
}

function asObj(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return value;
}

function createApp({
  pool,
  dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data'),
  secret,
  fetch: fetchImpl,
  providers,
  bufferClient,
  edgeSynthesize,
  pollIntervalMs,
  renderVideo,
  autoStartWorker = true,
} = {}) {
  if (!pool) throw new Error('createApp requiere pool');
  if (!secret) throw new Error('createApp requiere secret');

  const app = express();
  const appFetch = fetchImpl || globalThis.fetch;
  const bufClient = bufferClient || bufferApi;
  const worker = createWorker({
    pool,
    dataDir,
    secret,
    fetch: appFetch,
    providers,
    edgeSynthesize,
    pollIntervalMs,
    bufferClient: bufClient,
    ...(renderVideo ? { renderVideo } : {}),
  });
  app.locals.worker = worker;
  const horario = crearHorario({ pool, secret, providers, worker, fetch: appFetch, dataDir });
  app.locals.horario = horario;

  const findProvider = (id) => {
    if (providers) {
      if (providers instanceof Map) return providers.get(id) || null;
      return providers.find((p) => p.id === id) || null;
    }
    return getProvider(id);
  };

  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Salud sin login
  app.get('/health', (_req, res) => {
    // «ocupado» evita que una actualización corte un video a medias
    res.json({ ok: true, ...(worker.ocupado() ? { ocupado: true } : {}) });
  });

  // Archivos públicos firmados (para render en la nube y Buffer)
  app.get('/pub/*', (req, res) => {
    const raw = req.params[0] || '';
    const relPath = raw.split('/').map((seg) => {
      try { return decodeURIComponent(seg); } catch { return seg; }
    }).join('/');
    const exp = Number(req.query.exp);
    const sig = String(req.query.sig || '');
    if (!relPath || !Number.isFinite(exp) || !sig) {
      res.status(403).json({ error: 'Firma no v\u00e1lida.' });
      return;
    }
    if (Math.floor(Date.now() / 1000) > exp) {
      res.status(403).json({ error: 'El enlace firmado ha caducado.' });
      return;
    }
    if (!verify(relPath, exp, sig, secret)) {
      res.status(403).json({ error: 'Firma no v\u00e1lida.' });
      return;
    }
    const abs = safeResolve(dataDir, relPath);
    if (!abs) {
      res.status(403).json({ error: 'Ruta no permitida.' });
      return;
    }
    sendFileWithRange(req, res, abs, guessContentType(abs));
  });

  // --- Auth (público) ---
  app.get('/api/auth/state', async (req, res, next) => {
    try {
      const { rows } = await pool.query(`SELECT COUNT(*)::int AS count FROM users`);
      const setupNeeded = rows[0].count === 0;
      const user = setupNeeded ? null : await userFromRequest(pool, req);
      res.json({ setupNeeded, user: user ? { email: user.email } : null });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/setup', async (req, res, next) => {
    try {
      const { rows } = await pool.query(`SELECT COUNT(*)::int AS count FROM users`);
      if (rows[0].count > 0) {
        res.status(409).json({ error: 'La configuraci\u00f3n inicial ya se ha completado.' });
        return;
      }
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Introduce un correo electr\u00f3nico v\u00e1lido.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'La contrase\u00f1a debe tener al menos 8 caracteres.' });
        return;
      }
      const passwordHash = await hashPassword(password);
      const inserted = await pool.query(
        `INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email`,
        [email, passwordHash],
      );
      const token = await createSession(pool, inserted.rows[0].id);
      res.setHeader('Set-Cookie', sessionCookie(token));
      res.status(201).json({ user: { email: inserted.rows[0].email } });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const { rows } = await pool.query(
        `SELECT id, email, password_hash FROM users WHERE email = $1`,
        [email],
      );
      const user = rows[0];
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        res.status(401).json({ error: 'Correo o contrase\u00f1a incorrectos.' });
        return;
      }
      const token = await createSession(pool, user.id);
      res.setHeader('Set-Cookie', sessionCookie(token));
      res.json({ user: { email: user.email } });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', async (req, res, next) => {
    try {
      const token = parseCookies(req).fv2sid;
      if (token) {
        await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(token)]);
      }
      res.setHeader('Set-Cookie', sessionCookie('', { maxAge: 0 }));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Todo lo demás bajo /api y /files requiere sesión
  const auth = requireAuth(pool);

  // Videos privados (con sesión y Range)
  app.get('/files/videos/:id.mp4', auth, async (req, res, next) => {
    try {
      const videoId = Number(req.params.id);
      if (!Number.isInteger(videoId)) {
        res.status(400).json({ error: 'ID de video no v\u00e1lido.' });
        return;
      }
      const { rows } = await pool.query(`SELECT video_file FROM videos WHERE id = $1`, [videoId]);
      const rel = rows[0]?.video_file;
      if (!rel) {
        res.status(404).json({ error: 'Archivo de video no encontrado.' });
        return;
      }
      const abs = safeResolve(dataDir, rel);
      if (!abs) {
        res.status(403).json({ error: 'Ruta no permitida.' });
        return;
      }
      sendFileWithRange(req, res, abs, 'video/mp4');
    } catch (err) {
      next(err);
    }
  });

  // --- Catálogo ---
  app.get('/api/catalog', auth, (_req, res) => {
    const providerList = (providers ? (providers instanceof Map ? Array.from(providers.values()) : providers) : listProviders())
      .map((p) => ({
        id: p.id,
        name: p.name,
        steps: p.steps,
        needsKey: Boolean(p.needsKey),
        signupUrl: p.signupUrl || '',
        help: p.help || '',
        options: Array.isArray(p.options) ? p.options : [],
        keyFrom: p.keyFrom || null,
      }));
    res.json({
      steps: STEPS,
      sections: SECTIONS,
      providers: providerList,
      languages: LANGUAGES,
    });
  });

  // --- Voces: lista y muestras para escuchar ---
  app.get('/api/voices', auth, async (req, res, next) => {
    try {
      res.json(await listarVoces({ pool, secret, fetch: appFetch, language: String(req.query.language || 'es') }));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/voices/sample', auth, async (req, res) => {
    try {
      const file = await muestraEdge(String(req.query.voice || ''), { dataDir, synthesize: edgeSynthesize || synthesizeWithEdge });
      if (!file) {
        res.status(404).json({ error: 'Voz no encontrada.' });
        return;
      }
      sendFileWithRange(req, res, file, 'audio/mpeg');
    } catch (err) {
      res.status(502).json({ error: `No se pudo crear la muestra: ${err?.message || 'sin respuesta'}` });
    }
  });

  // --- Panel de IA ---
  app.get('/api/ai', auth, async (_req, res, next) => {
    try {
      const { rows: spRows } = await pool.query(
        `SELECT step, provider_id, position, enabled FROM step_providers ORDER BY step ASC, position ASC, provider_id ASC`,
      );
      const { rows: credRows } = await pool.query(
        `SELECT id, provider_id, label, secret_enc, options, position, enabled
         FROM credentials ORDER BY provider_id ASC, position ASC, id ASC`,
      );
      const { rows: stateRows } = await pool.query(
        `SELECT credential_id, step, exhausted_until, last_error FROM credential_state`,
      );
      const { rows: usageRows } = await pool.query(
        `SELECT credential_id, step, uses, failures
         FROM credential_usage
         WHERE day = (now() AT TIME ZONE 'utc')::date`,
      );

      const stateMap = new Map(stateRows.map((r) => [`${r.credential_id}:${r.step}`, r]));
      const usageMap = new Map(usageRows.map((r) => [`${r.credential_id}:${r.step}`, r]));
      const credsByProv = new Map();
      for (const c of credRows) {
        if (!credsByProv.has(c.provider_id)) credsByProv.set(c.provider_id, []);
        credsByProv.get(c.provider_id).push(c);
      }

      const sections = SECTIONS.map((sec) => {
        const provRows = spRows.filter((r) => r.step === sec.key && findProvider(r.provider_id));
        const provList = provRows.map((pr) => {
          const def = findProvider(pr.provider_id);
          const owner = def?.keyFrom || pr.provider_id;
          const rawCreds = credsByProv.get(owner) || [];
          const credentials = rawCreds.map((c) => {
            let masked = '';
            if (c.secret_enc) {
              try {
                masked = maskSecret(decrypt(c.secret_enc, secret));
              } catch {
                masked = '\u2022\u2022\u2022\u2022';
              }
            }
            const st = stateMap.get(`${c.id}:${sec.key}`);
            const us = usageMap.get(`${c.id}:${sec.key}`);
            return {
              id: c.id,
              label: c.label,
              masked,
              options: asObj(c.options),
              enabled: Boolean(c.enabled),
              position: c.position,
              usesToday: us?.uses || 0,
              failuresToday: us?.failures || 0,
              exhaustedUntil: st?.exhausted_until ? new Date(st.exhausted_until).toISOString() : null,
              lastError: st?.last_error || null,
            };
          });
          return {
            id: pr.provider_id,
            name: def?.name || pr.provider_id,
            enabled: Boolean(pr.enabled),
            position: pr.position,
            needsKey: def ? Boolean(def.needsKey) : true,
            keyFrom: def?.keyFrom || null,
            keyFromName: def?.keyFrom ? (findProvider(def.keyFrom)?.name || def.keyFrom) : null,
            credentials,
          };
        });
        return { key: sec.key, name: sec.name, providers: provList };
      });

      res.json({ sections });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/ai/:section/order', auth, async (req, res, next) => {
    try {
      const section = req.params.section;
      if (!SECTIONS.some((s) => s.key === section)) {
        res.status(400).json({ error: 'Secci\u00f3n no v\u00e1lida.' });
        return;
      }
      const list = req.body?.providers;
      if (!Array.isArray(list)) {
        res.status(400).json({ error: 'Falta la lista de proveedores.' });
        return;
      }
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        await pool.query(
          `INSERT INTO step_providers (step, provider_id, position, enabled)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (step, provider_id)
           DO UPDATE SET position = EXCLUDED.position, enabled = EXCLUDED.enabled`,
          [section, String(item.id), i, Boolean(item.enabled)],
        );
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Credenciales ---
  app.post('/api/credentials', auth, async (req, res, next) => {
    try {
      const requested = String(req.body?.provider_id || '').trim();
      const provider_id = findProvider(requested)?.keyFrom || requested;
      const label = String(req.body?.label || '').trim();
      const plainSecret = req.body?.secret == null ? '' : String(req.body.secret);
      const options = asObj(req.body?.options);
      if (!provider_id || !label) {
        res.status(400).json({ error: 'Falta el proveedor o la etiqueta.' });
        return;
      }
      const secret_enc = plainSecret ? encrypt(plainSecret, secret) : '';
      const posRes = await pool.query(
        `SELECT COALESCE(MAX(position), -1)::int + 1 AS next_pos FROM credentials WHERE provider_id = $1`,
        [provider_id],
      );
      const { rows } = await pool.query(
        `INSERT INTO credentials (provider_id, label, secret_enc, options, position, enabled)
         VALUES ($1, $2, $3, $4::jsonb, $5, true)
         RETURNING id, provider_id, label, options, position, enabled`,
        [provider_id, label, secret_enc, JSON.stringify(options), posRes.rows[0].next_pos],
      );
      res.status(201).json({
        ...rows[0],
        masked: plainSecret ? maskSecret(plainSecret) : '',
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/credentials/order', auth, async (req, res, next) => {
    try {
      const requestedOrder = String(req.body?.provider_id || '').trim();
      const provider_id = findProvider(requestedOrder)?.keyFrom || requestedOrder;
      const ids = req.body?.ids;
      if (!provider_id || !Array.isArray(ids)) {
        res.status(400).json({ error: 'Faltan provider_id o ids.' });
        return;
      }
      for (let i = 0; i < ids.length; i += 1) {
        await pool.query(
          `UPDATE credentials SET position = $1 WHERE id = $2 AND provider_id = $3`,
          [i, Number(ids[i]), provider_id],
        );
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/credentials/:id', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const { rows } = await pool.query(`SELECT * FROM credentials WHERE id = $1`, [id]);
      if (!rows.length) {
        res.status(404).json({ error: 'Credencial no encontrada.' });
        return;
      }
      const existing = rows[0];
      const label = req.body?.label !== undefined ? String(req.body.label).trim() : existing.label;
      const secret_enc = req.body?.secret !== undefined && req.body.secret !== ''
        ? encrypt(String(req.body.secret), secret)
        : existing.secret_enc;
      const options = req.body?.options !== undefined ? asObj(req.body.options) : asObj(existing.options);
      const enabled = req.body?.enabled !== undefined ? Boolean(req.body.enabled) : existing.enabled;

      const updated = await pool.query(
        `UPDATE credentials
         SET label = $2, secret_enc = $3, options = $4::jsonb, enabled = $5
         WHERE id = $1
         RETURNING id, provider_id, label, secret_enc, options, position, enabled`,
        [id, label, secret_enc, JSON.stringify(options), enabled],
      );
      const row = updated.rows[0];
      let masked = '';
      if (row.secret_enc) {
        try { masked = maskSecret(decrypt(row.secret_enc, secret)); } catch { masked = '\u2022\u2022\u2022\u2022'; }
      }
      res.json({
        id: row.id,
        provider_id: row.provider_id,
        label: row.label,
        masked,
        options: asObj(row.options),
        position: row.position,
        enabled: row.enabled,
      });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/credentials/:id', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const { rowCount } = await pool.query(`DELETE FROM credentials WHERE id = $1`, [id]);
      if (!rowCount) {
        res.status(404).json({ error: 'Credencial no encontrada.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/credentials/:id/test', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const { rows } = await pool.query(`SELECT * FROM credentials WHERE id = $1`, [id]);
      if (!rows.length) {
        res.status(404).json({ error: 'Credencial no encontrada.' });
        return;
      }
      const row = rows[0];
      const provider = findProvider(row.provider_id);
      if (!provider) {
        res.status(400).json({ error: 'Proveedor no disponible.' });
        return;
      }
      let plain = '';
      if (row.secret_enc) {
        try { plain = decrypt(row.secret_enc, secret); } catch {
          res.json({ ok: false, message: 'No se pudo descifrar la clave.', ms: 0 });
          return;
        }
      }
      const started = Date.now();
      try {
        const result = await provider.test(
          { id: row.id, label: row.label, secret: plain, options: asObj(row.options) },
          { fetch: appFetch, dataDir, log: () => {} },
        );
        res.json({
          ok: true,
          message: result?.message || 'Conexi\u00f3n correcta.',
          ms: Date.now() - started,
        });
      } catch (err) {
        res.json({
          ok: false,
          message: err?.message || 'Error al probar la credencial.',
          ms: Date.now() - started,
        });
      }
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/credentials/:id/reset', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const section = req.body?.section ? String(req.body.section) : null;
      if (section) {
        await pool.query(
          `UPDATE credential_state SET exhausted_until = NULL, last_error = NULL WHERE credential_id = $1 AND step = $2`,
          [id, section],
        );
      } else {
        await pool.query(
          `UPDATE credential_state SET exhausted_until = NULL, last_error = NULL WHERE credential_id = $1`,
          [id],
        );
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Ajustes ---
  app.get('/api/settings', auth, async (_req, res, next) => {
    try {
      res.json(await getPublicSettings(pool));
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/settings', auth, async (req, res, next) => {
    try {
      const upsert = async (key, value) => {
        await pool.query(
          `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [key, JSON.stringify(value)],
        );
      };
      if (req.body?.public_url !== undefined) {
        await upsert('public_url', normalizePublicUrl(req.body.public_url));
      }
      if (req.body?.buffer_channels !== undefined) {
        const ch = Array.isArray(req.body.buffer_channels) ? req.body.buffer_channels.map(String) : [];
        await upsert('buffer_channels', ch);
      }
      if (req.body?.steps_enabled !== undefined) {
        const se = asObj(req.body.steps_enabled);
        await upsert('steps_enabled', {
          music: se.music !== false,
          auto_publish: se.auto_publish === true,
        });
      }
      if (req.body?.watermark !== undefined) {
        await upsert('watermark', String(req.body.watermark || '').trim().slice(0, 40));
      }
      if (req.body?.default_voices !== undefined) {
        const dv = asObj(req.body.default_voices);
        await upsert('default_voices', Object.fromEntries(Object.entries(dv).filter(([k, v]) => /^[a-z]{2}$/.test(k) && (esEdge(v) || esElevenLabs(v))).map(([k, v]) => [k, String(v).slice(0, 80)])));
      }
      if (req.body?.default_language !== undefined) {
        await upsert('default_language', String(req.body.default_language || 'es'));
      }
      if (req.body?.buffer_token !== undefined) {
        const rawTok = String(req.body.buffer_token);
        if (rawTok === '') {
          await pool.query(`DELETE FROM settings WHERE key = 'buffer_token'`);
        } else {
          await upsert('buffer_token', encrypt(rawTok, secret));
        }
      }
      res.json(await getPublicSettings(pool));
    } catch (err) {
      next(err);
    }
  });

  // --- Videos automáticos ---
  app.get('/api/programacion', auth, async (_req, res, next) => {
    try { res.json({ config: await leerConfig(pool), ultimos: await horario.ultimos() }); } catch (err) { next(err); }
  });
  app.put('/api/programacion', auth, async (req, res, next) => {
    try { res.json({ config: await guardarConfig(pool, asObj(req.body)), ultimos: await horario.ultimos() }); } catch (err) {
      if (err?.usuario) { res.status(400).json({ error: err.message }); return; }
      next(err);
    }
  });
  app.post('/api/programacion/probar', auth, async (_req, res) => {
    try { res.status(201).json({ id: await horario.probar() }); } catch (err) { res.status(502).json({ error: err?.message || 'No se pudo elegir un tema.' }); }
  });

  // --- Copia de claves y ajustes ---
  // El archivo va cifrado con la contraseña de la cuenta: sin ella no se puede leer.
  app.post('/api/backup/export', auth, async (req, res, next) => {
    try {
      const password = String(req.body?.password || '');
      const { rows } = await pool.query(`SELECT password_hash FROM users WHERE id = $1`, [req.user.id]);
      if (!rows.length || !(await verifyPassword(password, rows[0].password_hash))) {
        res.status(400).json({ error: 'La contraseña no es correcta.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(await exportarCopia(pool, secret, password));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/backup/import', auth, async (req, res, next) => {
    try {
      res.json(await importarCopia(pool, secret, String(req.body?.password || ''), req.body?.copia));
    } catch (err) {
      if (err?.copia) { res.status(400).json({ error: err.message }); return; }
      next(err);
    }
  });

  // --- Buffer canales ---
  app.get('/api/buffer/channels', auth, async (_req, res) => {
    try {
      const token = await getBufferToken(pool, secret);
      if (!token) {
        res.status(400).json({ error: 'Falta el token de Buffer en Ajustes.' });
        return;
      }
      const channels = await bufClient.listChannels(token, appFetch);
      res.json({ channels });
    } catch (err) {
      res.status(502).json({ error: err?.message || 'Error al obtener canales de Buffer.' });
    }
  });

  // --- Diagnóstico de conexión ---
  // Comprueba desde el servidor si llega a cada servicio (cualquier respuesta HTTP = hay conexión).
  app.get('/api/diagnostics', auth, async (_req, res, next) => {
    try {
      const { describeNetworkError } = require('./providers/common');
      const targets = [
        ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/models'],
        ['Groq', 'https://api.groq.com/openai/v1/models'],
        ['OpenRouter', 'https://openrouter.ai/api/v1/models'],
        ['Wikipedia', 'https://es.wikipedia.org/w/api.php'],
        ['ElevenLabs', 'https://api.elevenlabs.io/v1/models'],
        ['Edge TTS (Microsoft)', 'https://speech.platform.bing.com/'],
        ['Buffer', 'https://api.buffer.com'],
      ];
      const settings = await getPublicSettings(pool);
      const publicUrl = String(settings.public_url || '').trim();
      if (publicUrl) targets.push(['Tu dominio p\u00fablico', `${publicUrl}/health`]);

      const check = async ([name, url]) => {
        const started = Date.now();
        try {
          const r = await appFetch(url, { method: 'GET', signal: AbortSignal.timeout(10000), redirect: 'manual' });
          await r.text().catch(() => '');
          const isOwn = name === 'Tu dominio p\u00fablico';
          if (isOwn && !(r.status >= 200 && r.status < 400)) {
            return { name, url, ok: false, ms: Date.now() - started, message: `Tu dominio respondi\u00f3 HTTP ${r.status}. Revisa nginx/Cloudflare: debe llegar a esta app.` };
          }
          return { name, url, ok: true, ms: Date.now() - started, message: `Responde (HTTP ${r.status})` };
        } catch (err) {
          return { name, url, ok: false, ms: Date.now() - started, message: describeNetworkError(err, url) };
        }
      };
      const results = await Promise.all(targets.map(check));
      const proxy = Boolean(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy);
      const external = results.filter((r) => r.name !== 'Tu dominio p\u00fablico');
      let summary;
      if (external.every((r) => !r.ok)) {
        summary = 'El servidor no tiene salida a internet. Activa el acceso a internet en los ajustes del proyecto en ARCHITECT y vuelve a desplegar. Esto no depende de tener dominio.';
      } else if (external.some((r) => !r.ok)) {
        summary = 'Hay conexi\u00f3n a internet, pero algunos servicios no responden (ver lista).';
      } else {
        summary = 'El servidor llega a todos los servicios. Si una clave falla, el problema es la clave o su cuota: mira el mensaje del bot\u00f3n Probar.';
      }
      res.json({ summary, proxy, publicUrl: publicUrl || null, results });
    } catch (err) {
      next(err);
    }
  });

  // --- Videos ---
  app.post('/api/videos', auth, async (req, res, next) => {
    try {
      const topic = String(req.body?.topic || '').trim();
      if (!topic) {
        res.status(400).json({ error: 'El tema es obligatorio.' });
        return;
      }
      const language = String(req.body?.language || 'es');
      const voice = req.body?.voice ? String(req.body.voice).trim() : null;
      const duration = Math.max(30, Math.min(MAX_DURACION, Number(req.body?.duration) || 45));
      const id = await createVideo(pool, { topic, language, voice, duration, estilo: req.body?.estilo });
      if (autoStartWorker) worker.enqueue(id);
      res.status(201).json({ id });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/videos', auth, async (_req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, topic, language, voice, duration, estilo, status, current_step, title, error, created_at, updated_at
         FROM videos ORDER BY id DESC`,
      );
      res.json(rows);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/videos/:id', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'ID de video no v\u00e1lido.' });
        return;
      }
      const { rows } = await pool.query(`SELECT * FROM videos WHERE id = $1`, [id]);
      const video = rows[0];
      if (!video) {
        res.status(404).json({ error: 'Video no encontrado.' });
        return;
      }
      const { rows: stepRows } = await pool.query(
        `SELECT * FROM video_steps WHERE video_id = $1`,
        [id],
      );
      const map = new Map(stepRows.map((s) => [s.step, s]));
      // «polish» solo existe en videos antiguos: se envía para poder editar su guion
      const ordered = [...STEP_ORDER, 'polish'].map((k) => map.get(k)).filter((x) => x && (x.step !== 'polish' || x.output));
      const videoUrl = video.video_file ? `/files/videos/${video.id}.mp4` : null;
      res.json({
        ...video,
        steps: ordered,
        videoUrl,
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/videos/:id', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const { rows } = await pool.query(`SELECT * FROM videos WHERE id = $1`, [id]);
      const video = rows[0];
      if (!video) {
        res.status(404).json({ error: 'Video no encontrado.' });
        return;
      }
      if (video.status !== 'review' && video.status !== 'failed') {
        res.status(409).json({ error: 'Solo se puede editar el video cuando est\u00e1 en revisi\u00f3n o en error.' });
        return;
      }
      const title = req.body?.title !== undefined ? String(req.body.title) : video.title;
      const description = req.body?.description !== undefined ? String(req.body.description) : video.description;
      const hashtags = req.body?.hashtags !== undefined
        ? (Array.isArray(req.body.hashtags) ? req.body.hashtags.map(String) : [])
        : video.hashtags;

      const voz = req.body?.voice !== undefined ? (String(req.body.voice || '').trim().slice(0, 80) || null) : video.voice;

      await pool.query(
        `UPDATE videos SET title = $2, description = $3, hashtags = $4::jsonb, voice = $5, estilo = $6, updated_at = now() WHERE id = $1`,
        [id, title, description, hashtags ? JSON.stringify(hashtags) : null, voz, ESTILOS.includes(req.body?.estilo) ? req.body.estilo : video.estilo],
      );

      if (req.body?.script !== undefined && typeof req.body.script === 'object' && req.body.script !== null) {
        const polishRes = await pool.query(
          `SELECT status FROM video_steps WHERE video_id = $1 AND step = 'polish'`,
          [id],
        );
        // La pantalla de edición no envía la pronunciación: se conserva la que había
        const { rows: [antes] } = await pool.query(`SELECT output->'pronunciacion' AS p FROM video_steps WHERE video_id = $1 AND step = 'script'`, [id]);
        if (antes?.p && !req.body.script.pronunciacion) req.body.script.pronunciacion = antes.p;
        const targetStep = polishRes.rows[0]?.status === 'done' ? 'polish' : 'script';
        await pool.query(
          `UPDATE video_steps SET output = $3::jsonb WHERE video_id = $1 AND step = $2`,
          [id, targetStep, JSON.stringify(req.body.script)],
        );
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/videos/:id/retry', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const step = String(req.body?.step || '');
      if (!STEP_ORDER.includes(step)) {
        res.status(400).json({ error: 'Paso no v\u00e1lido.' });
        return;
      }
      const { rowCount } = await pool.query(`SELECT id FROM videos WHERE id = $1`, [id]);
      if (!rowCount) {
        res.status(404).json({ error: 'Video no encontrado.' });
        return;
      }
      worker.cancel(id);
      await resetFromStep(pool, id, step);
      if (autoStartWorker) worker.enqueue(id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/videos/:id/approve', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const channels = Array.isArray(req.body?.channels) ? req.body.channels.map(String) : [];
      const text = req.body?.text !== undefined ? String(req.body.text) : undefined;
      const result = await approveAndPublish({
        pool,
        videoId: id,
        channels,
        text,
        secret,
        fetch: appFetch,
        bufferClient: bufClient,
        dataDir,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err?.message || 'No se pudo publicar el video.' });
    }
  });

  app.delete('/api/videos/:id', auth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const { rows } = await pool.query(`DELETE FROM videos WHERE id = $1 RETURNING video_file`, [id]);
      if (!rows.length) {
        res.status(404).json({ error: 'Video no encontrado.' });
        return;
      }
      worker.cancel(id);
      const mediaDir = safeResolve(dataDir, path.join('media', String(id)));
      if (mediaDir) await fs.promises.rm(mediaDir, { recursive: true, force: true }).catch(() => {});
      if (rows[0].video_file) {
        const videoAbs = safeResolve(dataDir, rows[0].video_file);
        if (videoAbs) await fs.promises.rm(videoAbs, { force: true }).catch(() => {});
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Archivos estáticos del frontend
  const publicDir = path.join(__dirname, '..', 'public');
  // Cloudflare guarda app.js y styles.css durante horas: con su huella en la dirección, cada versión nueva se ve al momento
  const huella = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(publicDir, f))).digest('hex').slice(0, 12);
  const portada = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8').replace(/(["'])\/(app\.js|styles\.css)\1/g, (_t, c, f) => `${c}/${f}?v=${huella(f)}${c}`);
  app.get(['/', '/index.html'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(portada);
  });
  app.use(express.static(publicDir));

  // 404 para rutas /api desconocidas
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada.' });
  });

  // Manejador global de errores
  app.use((err, _req, res, _next) => {
    console.error('Error HTTP:', err?.message || err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}

module.exports = { createApp };
