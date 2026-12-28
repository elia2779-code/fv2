// Videos automáticos: a las horas elegidas busca un dato curioso, crea el video y (si se quiere) lo publica.
const { runWithFallback } = require('./router');
const { createVideo, resetFromStep, getPublicSettings, ESTILOS, MAX_DURACION } = require('./pipeline');
const { norm } = require('./motor/plan');

const CLAVE = 'programacion';
const VENTANA = 180; // minutos: si el servidor estaba apagado a esa hora, todavía lo hace
const DEFECTO = { activo: false, horas: ['09:00', '18:00'], zona: 'America/New_York', tematica: '', estilo: 'alternar', duracion: 60, publicar: true, desde: null };

const zonaValida = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return Boolean(z); } catch { return false; } };

function limpiarConfig(raw, previa = DEFECTO, ahora = new Date()) {
  const r = { ...previa, ...(raw && typeof raw === 'object' ? raw : {}) };
  const horas = [...new Set((Array.isArray(r.horas) ? r.horas : []).map(String).filter((h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)))].sort().slice(0, 4);
  const c = {
    activo: r.activo === true, horas, zona: zonaValida(r.zona) ? String(r.zona) : DEFECTO.zona, tematica: String(r.tematica || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    estilo: [...ESTILOS, 'alternar'].includes(r.estilo) ? r.estilo : DEFECTO.estilo, duracion: Math.max(30, Math.min(MAX_DURACION, Number(r.duracion) || 60)), publicar: r.publicar !== false,
  };
  // Al activar o cambiar las horas no se recuperan las que ya pasaron hoy
  const igual = previa.activo && c.activo && previa.zona === c.zona && JSON.stringify(previa.horas) === JSON.stringify(c.horas);
  return { ...c, desde: igual && previa.desde ? previa.desde : ahora.toISOString() };
}

async function leerConfig(pool) {
  const { rows } = await pool.query(`SELECT value FROM settings WHERE key = $1`, [CLAVE]);
  return { ...DEFECTO, ...(rows[0]?.value || {}) };
}
async function guardarConfig(pool, raw, ahora = new Date()) {
  const c = limpiarConfig(raw, await leerConfig(pool), ahora);
  if (c.activo && !c.horas.length) throw Object.assign(new Error('Elige al menos una hora.'), { usuario: true });
  if (c.activo && c.publicar) {
    const s = await getPublicSettings(pool);
    if (!s.hasBufferToken || !s.buffer_channels.length) throw Object.assign(new Error('Para publicar solo, guarda antes el token de Buffer y elige los canales por defecto.'), { usuario: true });
  }
  await pool.query(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [CLAVE, JSON.stringify(c)]);
  return c;
}

function relojEn(zona, d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

// Turnos de hoy que ya tocan
function turnos(c, ahora) {
  if (!c.activo) return [];
  const { dia, min } = relojEn(c.zona, ahora); const desde = c.desde ? Math.floor(new Date(c.desde).getTime() / 60000) : 0;
  return c.horas.filter((h) => {
    const hace = min - (Number(h.slice(0, 2)) * 60 + Number(h.slice(3)));
    return hace >= 0 && hace < VENTANA && Math.floor(ahora.getTime() / 60000) - hace >= desde;
  }).map((hora) => ({ dia, hora }));
}

async function elegirTema({ pool, secret, providers, ctx, tematica, language }) {
  const { rows } = await pool.query(`SELECT topic, title FROM videos ORDER BY id DESC LIMIT 60`);
  const usados = [...new Set(rows.flatMap((r) => [r.title, r.topic.slice(0, 120)]).filter(Boolean))];
  const ya = new Set(usados.map(norm));
  const out = await runWithFallback({
    pool, step: 'script', secret, providers,
    call: async (provider, cred) => {
      const r = await provider.run('tema', { tematica, usados: usados.slice(0, 80), language }, cred, ctx());
      const tema = String(r?.tema || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (tema.length < 8 || ya.has(norm(tema))) throw new Error('La IA no propuso un tema nuevo.');
      return tema;
    },
  });
  return out.result;
}

function crearHorario({ pool, secret, providers, worker, fetch: fetchImpl, dataDir }) {
  const ctx = () => ({ fetch: fetchImpl || globalThis.fetch, dataDir, log: () => {} });
  let ocupado = false;

  // «alternar»: el primer turno del día en Titulares y el segundo en Presentador 3D.
  // Con un solo turno (o al probar), el contrario del último video automático.
  async function estiloDe(c, hora) {
    if (c.estilo !== 'alternar') return c.estilo;
    if (hora && c.horas.length > 1) return ESTILOS[c.horas.indexOf(hora) % ESTILOS.length];
    const { rows } = await pool.query(`SELECT estilo FROM videos WHERE automatico IS NOT NULL ORDER BY id DESC LIMIT 1`);
    return rows[0]?.estilo === ESTILOS[0] ? ESTILOS[1] : ESTILOS[0];
  }

  async function crear(c, publicar, hora = null) {
    const s = await getPublicSettings(pool); const language = s.default_language;
    const topic = await elegirTema({ pool, secret, providers, ctx, tematica: c.tematica, language });
    const id = await createVideo(pool, { topic, language, voice: s.default_voices[language] || null, duration: c.duracion, estilo: await estiloDe(c, hora), automatico: publicar ? 'publicar' : 'revisar' });
    return id;
  }

  // Un video automático que falló (por ejemplo, IA saturada) se reintenta desde ese paso, dos veces como mucho
  async function reintentar() {
    const { rows } = await pool.query(
      `SELECT v.id, v.current_step FROM programados p JOIN videos v ON v.id = p.video_id
       WHERE v.status = 'failed' AND v.published_at IS NULL AND p.intentos < 2 AND p.creado > now() - interval '12 hours'
         AND v.updated_at < now() - interval '20 minutes' AND v.current_step NOT IN ('review', 'publish')`,
    );
    for (const r of rows) {
      await pool.query(`UPDATE programados SET intentos = intentos + 1 WHERE video_id = $1`, [r.id]);
      await resetFromStep(pool, r.id, r.current_step); worker.enqueue(r.id);
    }
  }

  async function revisar(ahora = new Date()) {
    if (ocupado) return [];
    ocupado = true; const hechos = [];
    try {
      const c = await leerConfig(pool); if (!c.activo) return hechos;
      await reintentar();
      for (const t of turnos(c, ahora)) {
        // Reserva el turno: nunca salen dos videos por la misma hora. Si no se pudo crear, se libera a los 10 minutos.
        const { rowCount } = await pool.query(
          `INSERT INTO programados (dia, hora) VALUES ($1, $2)
           ON CONFLICT (dia, hora) DO UPDATE SET creado = now() WHERE programados.listo = false AND programados.creado < now() - interval '10 minutes'`, [t.dia, t.hora],
        );
        if (!rowCount) continue;
        try {
          const id = await crear(c, c.publicar, t.hora);
          await pool.query(`UPDATE programados SET video_id = $3, listo = true, error = NULL WHERE dia = $1 AND hora = $2`, [t.dia, t.hora, id]);
          worker.enqueue(id); hechos.push(id);
        } catch (err) {
          await pool.query(`UPDATE programados SET error = $3 WHERE dia = $1 AND hora = $2`, [t.dia, t.hora, String(err?.message || err).slice(0, 500)]);
        }
      }
    } finally { ocupado = false; }
    return hechos;
  }

  return {
    revisar,
    async probar() { const id = await crear(await leerConfig(pool), false); worker.enqueue(id); return id; },
    async ultimos() {
      const { rows } = await pool.query(`SELECT p.dia, p.hora, p.error, p.video_id, v.title, v.topic, v.status FROM programados p LEFT JOIN videos v ON v.id = p.video_id ORDER BY p.dia DESC, p.hora DESC LIMIT 6`);
      return rows;
    },
    iniciar(cada = 30000) {
      const paso = () => { revisar().catch((e) => console.error('Horario:', e?.message || e)); };
      const reloj = setInterval(paso, cada); setTimeout(paso, 5000).unref(); reloj.unref(); return () => clearInterval(reloj);
    },
  };
}

module.exports = { crearHorario, leerConfig, guardarConfig, limpiarConfig, turnos, DEFECTO };
