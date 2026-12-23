const path = require('path');
const {
  callFetch, logSafe, requireKey, planRender, pollUntil, downloadToFile,
} = require('./common');
const { ProviderError } = require('../errors');

function buildSource(plan) {
  const elements = [];
  for (const t of plan.timings) {
    const isImage = t.scene.type === 'image';
    elements.push({
      type: isImage ? 'image' : 'video',
      source: t.scene.url,
      time: Number(t.start.toFixed(3)),
      duration: Number(t.length.toFixed(3)),
      fit: 'cover',
      ...(isImage ? {} : { volume: '0%' }),
    });
  }
  elements.push({
    type: 'audio',
    source: plan.audioUrl,
    time: 0,
    duration: Number(plan.duration.toFixed(3)),
  });
  for (const c of plan.captions) {
    elements.push({
      type: 'text',
      text: c.text,
      time: Number(c.start.toFixed(3)),
      duration: Number(Math.max(0.1, c.end - c.start).toFixed(3)),
      y: '78%',
      width: '88%',
      x_alignment: '50%',
      y_alignment: '50%',
      fill_color: '#FFFFFF',
      stroke_color: '#000000',
      stroke_width: '1 vmin',
      font_weight: '700',
      font_size: '7 vmin',
    });
  }
  return {
    output_format: 'mp4',
    width: 1080,
    height: 1920,
    frame_rate: 30,
    elements,
  };
}

module.exports = {
  id: 'creatomate',
  name: 'Creatomate',
  steps: ['render'],
  needsKey: true,
  signupUrl: 'https://creatomate.com/',
  help: 'Crea una clave API en Creatomate. Incluye cr\u00e9ditos gratuitos iniciales para probar el montaje.',
  options: [],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de Creatomate', cred.secret);
    // Se pide un render inexistente: 404 = clave aceptada; 401 = clave mala.
    try {
      await callFetch(ctx, 'https://api.creatomate.com/v2/renders/00000000-0000-0000-0000-000000000000', {
        headers: { Authorization: `Bearer ${cred.secret}` },
      }, cred.secret);
    } catch (err) {
      if (!(err instanceof ProviderError && (err.status === 404 || err.status === 400))) throw err;
    }
    return { ok: true, message: 'Creatomate acept\u00f3 la clave.' };
  },
  async run(step, input, cred, ctx) {
    if (step !== 'render') throw new ProviderError(`Creatomate no implementa el paso ${step}`);
    requireKey(cred);
    const plan = planRender(input);
    const source = buildSource(plan);
    logSafe(ctx, 'Enviando montaje a Creatomate', cred.secret);

    const created = await callFetch(ctx, 'https://api.creatomate.com/v2/renders', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cred.secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ source }),
    }, cred.secret);
    const item = Array.isArray(created) ? created[0] : created;
    const renderId = item?.id;
    if (!renderId) throw new ProviderError('Creatomate no devolvi\u00f3 un id de render.');

    const result = await pollUntil(ctx, async () => {
      const data = await callFetch(ctx, `https://api.creatomate.com/v2/renders/${encodeURIComponent(renderId)}`, {
        headers: { Authorization: `Bearer ${cred.secret}` },
      }, cred.secret);
      const st = data?.status;
      if (st === 'succeeded' || st === 'done' || st === 'completed') return { done: true, url: data?.url };
      if (st === 'failed' || st === 'error') return { failed: true, error: data?.error_message || 'Creatomate fall\u00f3 el montaje.' };
      return { done: false };
    });

    if (!result.url) throw new ProviderError('Creatomate termin\u00f3 sin URL de video.');
    const rel = `videos/${input.videoId || ctx.videoId}.mp4`;
    const dest = path.join(ctx.dataDir, rel);
    await downloadToFile(ctx.fetch || globalThis.fetch, result.url, dest);
    return { provider: 'creatomate', remoteUrl: result.url, file: rel };
  },
};
