const path = require('path');
const { STEP_ORDER } = require('./catalog');
const { runWithFallback } = require('./router');
const { decrypt, buildSignedUrl } = require('./crypto');
const bufferApi = require('./buffer');
const { AllProvidersFailed, ProviderError } = require('./errors');
const { buildBeats, sanitizeStoryboard } = require('./motor/plan');
const motor = require('./motor');
const { validarIlustracion } = require('./motor/ilustracion');
const { prepararVoz, tiemposDelGuion, corregirCifras, cifrasSinRespaldo } = require('./habla');
const { limpiarPronunciacion } = require('./pronunciacion');

const ESTILOS = ['titulares', 'presentador'];
const MAX_DURACION = 90;
const { proveedorDeVoz } = require('./voces');

const DEFAULT_STEPS_ENABLED = { music: true, auto_publish: false };

// Acepta "midominio.com" y lo guarda como "https://midominio.com"
function normalizePublicUrl(value) {
  const v = String(value || '').trim().replace(/\/+$/, '');
  if (!v) return '';
  return /^https?:\/\//i.test(v) ? v : `https://${v.replace(/^\/+/, '')}`;
}

async function getRawSetting(pool, key, fallback = null) {
  const { rows } = await pool.query(`SELECT value FROM settings WHERE key = $1`, [key]);
  if (!rows.length) return fallback;
  return rows[0].value;
}

async function getPublicSettings(pool) {
  const { rows } = await pool.query(`SELECT key, value FROM settings`);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawSteps = map.get('steps_enabled');
  const steps_enabled = {
    music: rawSteps?.music !== false,
    auto_publish: rawSteps?.auto_publish === true,
  };
  return {
    public_url: normalizePublicUrl(map.get('public_url')),
    watermark: String(map.get('watermark') || ''),
    hasBufferToken: Boolean(map.get('buffer_token')),
    buffer_channels: Array.isArray(map.get('buffer_channels')) ? map.get('buffer_channels') : [],
    steps_enabled,
    default_language: String(map.get('default_language') || 'es'),
    default_voices: map.get('default_voices') && typeof map.get('default_voices') === 'object' ? map.get('default_voices') : {},
  };
}

async function getBufferToken(pool, secret) {
  const enc = await getRawSetting(pool, 'buffer_token', '');
  if (!enc) return '';
  return decrypt(enc, secret);
}

function buildNarration(scriptData) {
  const parts = [];
  if (scriptData?.hook) parts.push(String(scriptData.hook).trim());
  for (const sc of scriptData?.scenes || []) {
    if (sc?.text) parts.push(String(sc.text).trim());
  }
  if (scriptData?.cta) parts.push(String(scriptData.cta).trim());
  return parts.filter(Boolean).join(' ');
}

function factsText(stepsMap) {
  const datos = stepsMap.get('research')?.output?.datos;
  return Array.isArray(datos) ? datos.map((d) => `- ${d}`).join('\n') : '';
}

function getEffectiveScript(stepsMap) {
  const polish = stepsMap.get('polish');
  if (polish && polish.output && Array.isArray(polish.output.scenes) && polish.output.scenes.length) {
    return polish.output;
  }
  const script = stepsMap.get('script');
  return script?.output || {};
}

async function setStep(pool, videoId, step, patch) {
  const fields = [];
  const values = [videoId, step];
  let idx = 3;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'started_now') {
      fields.push('started_at = now()');
      continue;
    }
    if (k === 'finished_now') {
      fields.push('finished_at = now()');
      continue;
    }
    if (k === 'output' || k === 'attempts') {
      fields.push(`${k} = $${idx++}::jsonb`);
      values.push(v === null ? null : JSON.stringify(v));
    } else {
      fields.push(`${k} = $${idx++}`);
      values.push(v);
    }
  }
  if (!fields.length) return;
  await pool.query(
    `UPDATE video_steps SET ${fields.join(', ')} WHERE video_id = $1 AND step = $2`,
    values,
  );
}

async function loadStepsMap(pool, videoId) {
  const { rows } = await pool.query(
    `SELECT * FROM video_steps WHERE video_id = $1`,
    [videoId],
  );
  return new Map(rows.map((r) => [r.step, r]));
}

async function createVideo(pool, { topic, language = 'es', voice = null, duration = 45, estilo = 'titulares', automatico = null }) {
  const dur = Math.max(30, Math.min(MAX_DURACION, Number(duration) || 45));
  const { rows } = await pool.query(
    `INSERT INTO videos (topic, language, voice, duration, status, current_step, estilo, automatico)
     VALUES ($1, $2, $3, $4, 'queued', $5, $6, $7)
     RETURNING id`,
    [String(topic).trim(), String(language || 'es'), voice ? String(voice).trim() : null, dur, STEP_ORDER[0], ESTILOS.includes(estilo) ? estilo : ESTILOS[0], automatico],
  );
  const videoId = rows[0].id;
  for (const step of STEP_ORDER) {
    await pool.query(
      `INSERT INTO video_steps (video_id, step, status) VALUES ($1, $2, 'pending')
       ON CONFLICT (video_id, step) DO NOTHING`,
      [videoId, step],
    );
  }
  return videoId;
}

async function resetFromStep(pool, videoId, stepKey) {
  const idx = STEP_ORDER.indexOf(stepKey);
  if (idx === -1) throw new Error('Paso no v\u00e1lido.');
  const toReset = STEP_ORDER.slice(idx);
  // Videos antiguos: el paso «Pulido» ya no existe y no debe tapar un guion nuevo
  if (idx <= STEP_ORDER.indexOf('script')) toReset.push('polish');
  for (const step of toReset) {
    await pool.query(
      `UPDATE video_steps
       SET status = 'pending',
           provider_id = NULL,
           credential_label = NULL,
           output = NULL,
           error = NULL,
           attempts = NULL,
           started_at = NULL,
           finished_at = NULL
       WHERE video_id = $1 AND step = $2`,
      [videoId, step],
    );
  }
  await pool.query(
    `UPDATE videos
     SET status = 'queued',
         current_step = $2,
         error = NULL,
         updated_at = now()
     WHERE id = $1`,
    [videoId, stepKey],
  );
}

// Pide a la IA los dibujos de las escenas de tipo «ilustracion», de dos en dos para gastar menos cuota.
// Si un dibujo no llega o no sirve, esa escena usa su objeto en 3D.
async function dibujarIlustraciones(board, beats, { video, pedir }) {
  const pend = board.escenas.map((e, i) => ({ e, i })).filter((x) => x.e.tipo === 'ilustracion');
  const activas = pend.slice(0, 6);
  let seguir = true;
  for (let k = 0; k < activas.length && seguir; k += 2) {
    const par = activas.slice(k, k + 2);
    try {
      const out = await pedir({ topic: video.topic, language: video.language, dibujos: par.map(({ e, i }) => ({ dibujo: e.dibujo, marco: e.marco, color: e.paleta, texto: beats[i].text })) });
      for (let j = 0; j < par.length; j += 1) {
        const svg = await validarIlustracion(out.result?.dibujos?.[j]);
        if (svg) par[j].e.svg = svg;
      }
    } catch (err) {
      if (!(err instanceof AllProvidersFailed)) throw err;
      seguir = false;
    }
  }
  let hechas = 0;
  for (const { e, i } of pend) {
    if (e.svg) hechas += 1;
    else { const { marco, dibujo, ...resto } = e; board.escenas[i] = { ...resto, tipo: 'titulo', extras: [], sinDibujo: true }; }
  }
  return { pedidas: pend.length, hechas };
}

async function runVideo(videoId, {
  pool: db, dataDir, secret, fetch: fetchImpl, providers, edgeSynthesize, pollIntervalMs, bufferClient, renderVideo = motor.renderVideo, signal,
}) {
  // Si el video se elimina o se reinicia, este recorrido deja de escribir en la base de datos y termina
  const pool = signal ? { query: async (...a) => { if (signal.aborted) throw new Error('Video cancelado.'); return db.query(...a); } } : db;
  const { rows } = await pool.query(`SELECT * FROM videos WHERE id = $1`, [videoId]);
  const video = rows[0];
  if (!video) return;

  const settings = await getPublicSettings(pool);
  const signUrl = (relPath) => {
    if (!settings.public_url) return null;
    return buildSignedUrl(settings.public_url, relPath, secret);
  };
  const makeCtx = () => ({
    fetch: fetchImpl || globalThis.fetch,
    dataDir,
    videoId,
    signUrl,
    log: () => {},
    ...(edgeSynthesize ? { edgeSynthesize } : {}),
    ...(pollIntervalMs !== undefined ? { pollIntervalMs } : {}),
  });

  await pool.query(
    `UPDATE videos SET status = 'running', error = NULL, updated_at = now() WHERE id = $1`,
    [videoId],
  );

  // Si se reanuda tras reinicio, cualquier paso en "running" vuelve a "pending"
  await pool.query(
    `UPDATE video_steps SET status = 'pending' WHERE video_id = $1 AND status = 'running'`,
    [videoId],
  );

  const stepsMap = await loadStepsMap(pool, videoId);
  // Deja escrito qué proveedor y credencial se están usando en este momento
  const enUso = (paso, previos = [], tarea = '') => ({ provider, credential, attempts }) => setStep(pool, videoId, paso, {
    provider_id: provider, credential_label: credential, attempts: [...previos, ...attempts.map((a) => (tarea ? { ...a, tarea } : a))],
  });

  for (const stepKey of STEP_ORDER) {
    const stepRow = stepsMap.get(stepKey);
    if (!stepRow) continue;
    if (stepRow.status === 'done' || stepRow.status === 'skipped') continue;

    if (stepKey === 'review') {
      await setStep(pool, videoId, 'review', { status: 'waiting', started_now: true });
      await pool.query(
        `UPDATE videos SET status = 'review', current_step = 'review', updated_at = now() WHERE id = $1`,
        [videoId],
      );
      // Publicación automática: solo la primera vez, para no duplicar al regenerar un video ya publicado
      let publicar = settings.steps_enabled.auto_publish || video.automatico === 'publicar';
      // Un video del horario no lo ha visto nadie: si una cifra no está en lo investigado, espera tu revisión
      if (publicar && video.automatico) {
        const guion = getEffectiveScript(stepsMap);
        const dudosas = cifrasSinRespaldo([buildNarration(guion), guion.title, guion.description].filter(Boolean).join(' . '), factsText(stepsMap));
        if (dudosas.length) { publicar = false; await setStep(pool, videoId, 'review', { output: { aviso: `No se publicó solo: revisa estas cifras, no aparecen en la investigación: ${dudosas.join(', ')}.` } }); }
      }
      if (publicar && !video.published_at && settings.hasBufferToken && settings.buffer_channels.length) {
        await approveAndPublish({ pool: db, videoId, channels: settings.buffer_channels, secret, fetch: fetchImpl, bufferClient, dataDir });
      }
      return;
    }

    if (stepKey === 'publish') {
      return;
    }

    await pool.query(
      `UPDATE videos SET current_step = $2, updated_at = now() WHERE id = $1`,
      [videoId, stepKey],
    );

    try {
      if (stepKey === 'research') {
        await setStep(pool, videoId, 'research', { status: 'running', error: null, started_now: true });
        const out = await runWithFallback({
          pool,
          step: 'research',
          alProbar: enUso('research'),
          secret,
          providers,
          call: (provider, cred) => provider.run('research', { topic: video.topic, language: video.language }, cred, makeCtx()),
        });
        await setStep(pool, videoId, 'research', {
          status: 'done',
          provider_id: out.provider.id,
          credential_label: out.credential.label,
          output: out.result,
          attempts: out.attempts,
          error: null,
          finished_now: true,
        });
        stepsMap.set('research', { ...stepRow, status: 'done', output: out.result });
      } else if (stepKey === 'script') {
        await setStep(pool, videoId, 'script', { status: 'running', error: null, started_now: true });
        const out = await runWithFallback({
          pool,
          step: 'script',
          alProbar: enUso('script'),
          secret,
          providers,
          call: (provider, cred) => provider.run('script', {
            topic: video.topic,
            language: video.language,
            duration: video.duration,
            facts: factsText(stepsMap),
          }, cred, makeCtx()),
        });
        if (out.result?.insuficiente) {
          throw new ProviderError('Los datos encontrados no responden al tema, así que no se escribió el guion para no inventar. Reintenta desde «Investigación» más tarde o escribe el tema con más detalle.');
        }
        if (!out.result?.scenes?.length) throw new ProviderError('La IA devolvi\u00f3 un guion vac\u00edo. Reintenta este paso.');
        const datos = factsText(stepsMap);
        const bien = (s) => (s ? corregirCifras(s, datos) : s);
        out.result = {
          ...out.result, hook: bien(out.result.hook), cta: bien(out.result.cta), title: bien(out.result.title), description: bien(out.result.description),
          scenes: out.result.scenes.map((s) => ({ ...s, text: bien(s.text) })),
        };
        await setStep(pool, videoId, 'script', {
          status: 'done',
          provider_id: out.provider.id,
          credential_label: out.credential.label,
          output: out.result,
          attempts: out.attempts,
          error: null,
          finished_now: true,
        });
        await pool.query(
          `UPDATE videos
           SET title = COALESCE(NULLIF($2, ''), title),
               description = COALESCE(NULLIF($3, ''), description),
               hashtags = COALESCE($4::jsonb, hashtags),
               updated_at = now()
           WHERE id = $1`,
          [videoId, out.result?.title || '', out.result?.description || '', out.result?.hashtags ? JSON.stringify(out.result.hashtags) : null],
        );
        stepsMap.set('script', { ...stepRow, status: 'done', output: out.result });
      } else if (stepKey === 'visuals') {
        await setStep(pool, videoId, 'visuals', { status: 'running', error: null, started_now: true });
        const effectiveScript = getEffectiveScript(stepsMap);
        const beats = buildBeats(effectiveScript);
        if (!beats.length) throw new ProviderError('El guion no tiene texto para animar.');
        const facts = factsText(stepsMap);
        let out = null;
        let attempts = [];
        try {
          out = await runWithFallback({
            pool,
            step: 'storyboard',
            alProbar: enUso('visuals'),
            secret,
            providers,
            call: (provider, cred) => provider.run('storyboard', { beats, facts, topic: video.topic, language: video.language }, cred, makeCtx()),
          });
          attempts = out.attempts;
        } catch (err) {
          // Sin IA disponible el video sale igual, con escenas sencillas a partir de los objetos del guion
          if (!(err instanceof AllProvidersFailed)) throw err;
          attempts = err.attempts;
        }
        const board = { ...sanitizeStoryboard(out?.result, effectiveScript, facts), textos: beats.map((b) => b.text), ...(out ? {} : { sencillo: true }) };
        board.ilustraciones = await dibujarIlustraciones(board, beats, {
          video,
          pedir: async (input) => {
            const previos = attempts;
            const anotar = (lista) => { attempts = [...previos, ...lista.map((a) => ({ ...a, tarea: 'Dibujos' }))]; };
            try {
              const r = await runWithFallback({
                pool, step: 'illustration', secret, providers, alProbar: enUso('visuals', previos, 'Dibujos'), call: (provider, cred) => provider.run('illustration', input, cred, makeCtx()),
              });
              anotar(r.attempts); return r;
            } catch (err) { anotar(err?.attempts || []); throw err; }
          },
        });
        await setStep(pool, videoId, 'visuals', {
          status: 'done',
          provider_id: out?.provider.id || null,
          credential_label: out?.credential.label || null,
          output: board,
          attempts,
          error: null,
          finished_now: true,
        });
        stepsMap.set('visuals', { ...stepRow, status: 'done', output: board });
      } else if (stepKey === 'voice') {
        await setStep(pool, videoId, 'voice', { status: 'running', error: null, started_now: true });
        const effectiveScript = getEffectiveScript(stepsMap);
        const { texto: text, partes } = prepararVoz(buildNarration(effectiveScript), video.language, limpiarPronunciacion(effectiveScript.pronunciacion, buildNarration(effectiveScript)));
        if (!text) throw new ProviderError('No hay texto narrado en el guion.');
        const out = await runWithFallback({
          pool,
          step: 'voice',
          alProbar: enUso('voice'),
          prefer: proveedorDeVoz(video.voice),
          secret,
          providers,
          call: (provider, cred) => provider.run('voice', {
            videoId,
            text,
            language: video.language,
            voice: video.voice,
            duration: video.duration,
          }, cred, makeCtx()),
        });
        if (out.result?.words) out.result.words = tiemposDelGuion(partes, out.result.words, out.result.duration);
        await setStep(pool, videoId, 'voice', {
          status: 'done',
          provider_id: out.provider.id,
          credential_label: out.credential.label,
          output: out.result,
          attempts: out.attempts,
          error: null,
          finished_now: true,
        });
        stepsMap.set('voice', { ...stepRow, status: 'done', output: out.result });
      } else if (stepKey === 'captions') {
        const voiceOut = stepsMap.get('voice')?.output || {};
        if (Array.isArray(voiceOut.words) && voiceOut.words.length > 0) {
          const capOut = { words: voiceOut.words };
          await setStep(pool, videoId, 'captions', {
            status: 'skipped',
            provider_id: null,
            credential_label: null,
            output: capOut,
            error: null,
            started_now: true,
            finished_now: true,
          });
          stepsMap.set('captions', { ...stepRow, status: 'skipped', output: capOut });
          continue;
        }
        await setStep(pool, videoId, 'captions', { status: 'running', error: null, started_now: true });
        const effectiveScript = getEffectiveScript(stepsMap);
        const text = buildNarration(effectiveScript);
        const out = await runWithFallback({
          pool,
          step: 'captions',
          alProbar: enUso('captions'),
          secret,
          providers,
          call: (provider, cred) => provider.run('captions', {
            videoId,
            text,
            language: video.language,
            audio: voiceOut,
            duration: voiceOut.duration || video.duration,
          }, cred, makeCtx()),
        });
        await setStep(pool, videoId, 'captions', {
          status: 'done',
          provider_id: out.provider.id,
          credential_label: out.credential.label,
          output: out.result,
          attempts: out.attempts,
          error: null,
          finished_now: true,
        });
        stepsMap.set('captions', { ...stepRow, status: 'done', output: out.result });
      } else if (stepKey === 'render') {
        await setStep(pool, videoId, 'render', { status: 'running', error: null, started_now: true });
        const effectiveScript = getEffectiveScript(stepsMap);
        const visualsOut = stepsMap.get('visuals')?.output || {};
        const voiceOut = stepsMap.get('voice')?.output || {};
        const captionsOut = stepsMap.get('captions')?.output || {};
        if (!voiceOut.file) throw new ProviderError('Falta el audio de la voz. Reintenta desde el paso \u00abVoz\u00bb.');
        const beats = buildBeats(effectiveScript);
        // Videos creados con la versión anterior no traen escenas animadas
        const storyboard = Array.isArray(visualsOut.escenas) && visualsOut.escenas.length === beats.length
          ? visualsOut
          : sanitizeStoryboard(null, effectiveScript, factsText(stepsMap));
        const words = Array.isArray(captionsOut.words) && captionsOut.words.length ? captionsOut.words : (voiceOut.words || []);
        const file = `videos/${videoId}.mp4`;
        const result = await renderVideo({
          script: effectiveScript,
          storyboard,
          words,
          voiceFile: path.join(dataDir, voiceOut.file),
          duration: voiceOut.duration || video.duration,
          language: video.language,
          voice: video.voice,
          estilo: video.estilo,
          marca: settings.watermark,
          musica: settings.steps_enabled.music,
          outFile: path.join(dataDir, file),
        }, (progress) => { setStep(pool, videoId, 'render', { output: { progress } }).catch(() => {}); }, signal);
        const out = { result: { provider: 'motor', file, ...result } };
        await setStep(pool, videoId, 'render', {
          status: 'done',
          provider_id: 'tu servidor',
          credential_label: null,
          output: out.result,
          error: null,
          finished_now: true,
        });
        await pool.query(
          `UPDATE videos SET video_file = $2, updated_at = now() WHERE id = $1`,
          [videoId, out.result.file],
        );
        stepsMap.set('render', { ...stepRow, status: 'done', output: out.result });
      }
    } catch (err) {
      const msg = err?.message || 'Error inesperado en el paso.';
      const attempts = err instanceof AllProvidersFailed ? err.attempts : undefined;
      await setStep(pool, videoId, stepKey, {
        status: 'error',
        error: msg,
        provider_id: null,
        credential_label: null,
        ...(attempts ? { attempts } : {}),
        finished_now: true,
      });
      await pool.query(
        `UPDATE videos SET status = 'failed', current_step = $2, error = $3, updated_at = now() WHERE id = $1`,
        [videoId, stepKey, msg],
      );
      return;
    }
  }
}

async function approveAndPublish({
  pool, videoId, channels, text, secret, fetch: fetchImpl, bufferClient, dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data'),
}) {
  const { rows } = await pool.query(`SELECT * FROM videos WHERE id = $1`, [videoId]);
  const video = rows[0];
  if (!video) throw new Error('Video no encontrado.');
  if (!video.video_file) throw new Error('El video a\u00fan no tiene archivo MP4 renderizado.');
  const settings = await getPublicSettings(pool);
  const token = await getBufferToken(pool, secret);
  if (!token) throw new Error('Falta configurar el token de Buffer en Ajustes.');
  if (!Array.isArray(channels) || !channels.length) {
    throw new Error('Selecciona al menos un canal de Buffer.');
  }

  const client = bufferClient || bufferApi;
  const videoUrl = String(settings.public_url || '').trim()
    ? buildSignedUrl(settings.public_url, video.video_file, secret)
    : null;
  const filePath = path.join(dataDir, video.video_file);
  const tags = Array.isArray(video.hashtags) ? video.hashtags.join(' ') : '';
  const postText = (text && String(text).trim())
    || [video.title, video.description, tags].filter(Boolean).join('\n\n')
    || video.topic;

  await setStep(pool, videoId, 'review', { status: 'done', finished_now: true });
  await setStep(pool, videoId, 'publish', { status: 'running', error: null, started_now: true });
  await pool.query(
    `UPDATE videos SET status = 'publishing', current_step = 'publish', error = NULL, updated_at = now() WHERE id = $1`,
    [videoId],
  );

  let results;
  try {
    results = await client.publishVideo({
      token,
      channelIds: channels,
      filePath,
      text: postText,
      title: video.title || video.topic,
      videoUrl,
      fetchImpl: fetchImpl || globalThis.fetch,
    });
  } catch (err) {
    results = channels.map((channelId) => ({ channelId, ok: false, error: err?.message || 'Error al publicar.' }));
  }

  const anyOk = results.some((r) => r.ok);
  const allFailed = !anyOk;
  const failMsg = allFailed
    ? `No se pudo publicar en ning\u00fan canal: ${results[0]?.error || 'error desconocido'}`
    : null;
  const out = { results };
  await setStep(pool, videoId, 'publish', {
    status: allFailed ? 'error' : 'done',
    provider_id: 'buffer',
    credential_label: 'Buffer',
    output: out,
    error: failMsg,
    finished_now: true,
  });
  await pool.query(
    `UPDATE videos SET status = $2, error = $3, updated_at = now(),
       published_at = CASE WHEN $2 = 'published' THEN now() ELSE published_at END WHERE id = $1`,
    [videoId, allFailed ? 'failed' : 'published', failMsg],
  );
  return out;
}

function createWorker(opts) {
  const queue = [];
  let running = false;
  let actual = null; // { id, ac }

  const drain = async () => {
    if (running) return;
    running = true;
    while (queue.length) {
      const id = queue.shift();
      const ac = new AbortController();
      actual = { id, ac };
      const cancelado = new Promise((r) => { ac.signal.addEventListener('abort', r); });
      const tarea = runVideo(id, { ...opts, signal: ac.signal })
        .catch((err) => { if (!ac.signal.aborted) console.error('Error en worker:', err?.message || err); });
      // Al cancelar, la cola sigue enseguida aunque una IA todavía no haya contestado
      await Promise.race([tarea, cancelado]);
      actual = null;
    }
    running = false;
  };

  return {
    enqueue(videoId) {
      if (!queue.includes(videoId)) queue.push(videoId);
      setImmediate(drain);
    },
    cancel(videoId) {
      const i = queue.indexOf(videoId);
      if (i >= 0) queue.splice(i, 1);
      if (actual?.id === videoId) actual.ac.abort();
    },
    async resumePending() {
      const { rows } = await opts.pool.query(
        `SELECT id FROM videos WHERE status IN ('running', 'queued') ORDER BY id ASC`,
      );
      for (const r of rows) {
        if (!queue.includes(r.id)) queue.push(r.id);
      }
      if (queue.length) setImmediate(drain);
      return rows.map((r) => r.id);
    },
    ocupado: () => running,
    async waitIdle() {
      while (running || queue.length) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}

module.exports = {
  DEFAULT_STEPS_ENABLED,
  ESTILOS,
  MAX_DURACION,
  normalizePublicUrl,
  getPublicSettings,
  getBufferToken,
  createVideo,
  resetFromStep,
  runVideo,
  approveAndPublish,
  createWorker,
  buildNarration,
};
