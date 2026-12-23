const path = require('path');
const {
  callFetch, logSafe, requireKey, planRender, pollUntil, downloadToFile,
} = require('./common');
const { ProviderError } = require('../errors');

function buildEdit(plan) {
  const visualClips = plan.timings.map((t) => {
    const isImage = t.scene.type === 'image';
    return {
      asset: isImage
        ? { type: 'image', src: t.scene.url }
        : { type: 'video', src: t.scene.url, volume: 0 },
      start: Number(t.start.toFixed(3)),
      length: Number(t.length.toFixed(3)),
      fit: 'cover',
    };
  });

  const captionClips = plan.captions.map((c) => ({
    asset: {
      type: 'title',
      text: c.text,
      style: 'minimal',
      color: '#ffffff',
      size: 'large',
      position: 'bottom',
    },
    start: Number(c.start.toFixed(3)),
    length: Number(Math.max(0.1, c.end - c.start).toFixed(3)),
    offset: { y: -0.22 },
  }));

  const tracks = [];
  if (captionClips.length) tracks.push({ clips: captionClips });
  tracks.push({ clips: visualClips });

  return {
    timeline: {
      soundtrack: { src: plan.audioUrl, effect: 'fadeOut' },
      background: '#000000',
      tracks,
    },
    output: {
      format: 'mp4',
      size: { width: 1080, height: 1920 },
      fps: 30,
    },
  };
}

// Shotstack da dos claves distintas: "Sandbox" (entorno stage, gratis con marca de agua) y "Production" (v1, créditos).
// Si no se indica el entorno se prueba primero stage y, si rechaza la clave, v1.
const ZERO_ID = '00000000-0000-0000-0000-000000000000';

async function probe(ctx, env, key) {
  try {
    await callFetch(ctx, `https://api.shotstack.io/edit/${env}/render/${ZERO_ID}`, {
      method: 'GET', headers: { 'x-api-key': key },
    }, key);
  } catch (err) {
    if (err instanceof ProviderError && (err.status === 404 || err.status === 400)) return true;
    throw err;
  }
  return true;
}

async function resolveEnv(cred, ctx) {
  const opt = String(cred.options?.env || '').trim().toLowerCase();
  if (opt === 'v1' || opt === 'stage') return opt;
  if (envCache.has(cacheKey(cred))) return envCache.get(cacheKey(cred));
  try {
    await probe(ctx, 'stage', cred.secret);
    envCache.set(cacheKey(cred), 'stage');
    return 'stage';
  } catch (err) {
    if (err?.name !== 'AuthError') throw err;
    await probe(ctx, 'v1', cred.secret);
    envCache.set(cacheKey(cred), 'v1');
    return 'v1';
  }
}
const envCache = new Map();
const cacheKey = (cred) => `${cred.id}:${String(cred.secret || '').slice(-8)}`;

module.exports = {
  id: 'shotstack',
  name: 'Shotstack',
  steps: ['render'],
  needsKey: true,
  signupUrl: 'https://dashboard.shotstack.io/register',
  help: 'Crea una cuenta en Shotstack y copia la clave Sandbox (gratis, con marca de agua) o la Production (usa cr\u00e9ditos). El entorno se detecta solo.',
  options: [{ key: 'env', label: 'Entorno (vac\u00edo = autom\u00e1tico, stage o v1)', placeholder: 'autom\u00e1tico' }],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de Shotstack', cred.secret);
    const env = await resolveEnv(cred, ctx);
    return { ok: true, message: env === 'stage'
      ? 'Clave Sandbox de Shotstack v\u00e1lida (gratis, con marca de agua).'
      : 'Clave Production de Shotstack v\u00e1lida (usa cr\u00e9ditos).' };
  },
  async run(step, input, cred, ctx) {
    if (step !== 'render') throw new ProviderError(`Shotstack no implementa el paso ${step}`);
    requireKey(cred);
    const env = await resolveEnv(cred, ctx);
    const plan = planRender(input);
    const edit = buildEdit(plan);
    logSafe(ctx, `Enviando montaje a Shotstack (${env})`, cred.secret);

    const created = await callFetch(ctx, `https://api.shotstack.io/edit/${env}/render`, {
      method: 'POST',
      headers: {
        'x-api-key': cred.secret,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(edit),
    }, cred.secret);
    const renderId = created?.response?.id || created?.id;
    if (!renderId) throw new ProviderError('Shotstack no devolvi\u00f3 un id de render.');

    const result = await pollUntil(ctx, async () => {
      const status = await callFetch(ctx, `https://api.shotstack.io/edit/${env}/render/${encodeURIComponent(renderId)}`, {
        headers: { 'x-api-key': cred.secret },
      }, cred.secret);
      const st = status?.response?.status || status?.status;
      if (st === 'done') return { done: true, url: status?.response?.url || status?.url };
      if (st === 'failed') return { failed: true, error: status?.response?.error || 'Shotstack fall\u00f3 el montaje.' };
      return { done: false };
    });

    if (!result.url) throw new ProviderError('Shotstack termin\u00f3 sin URL de video.');
    const rel = `videos/${input.videoId || ctx.videoId}.mp4`;
    const dest = path.join(ctx.dataDir, rel);
    await downloadToFile(ctx.fetch || globalThis.fetch, result.url, dest);
    return { provider: 'shotstack', remoteUrl: result.url, file: rel };
  },
};
