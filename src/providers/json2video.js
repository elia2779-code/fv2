const path = require('path');
const {
  callFetch, logSafe, requireKey, planRender, pollUntil, downloadToFile,
} = require('./common');
const { ProviderError } = require('../errors');

function buildMovie(plan) {
  const scenes = plan.timings.map((t) => {
    const isImage = t.scene.type === 'image';
    return {
      duration: Number(t.length.toFixed(3)),
      elements: [
        {
          type: isImage ? 'image' : 'video',
          src: t.scene.url,
          resize: 'cover',
          ...(isImage ? {} : { volume: 0 }),
        },
      ],
    };
  });

  const captionElements = plan.captions.map((c) => ({
    type: 'text',
    text: c.text,
    start: Number(c.start.toFixed(3)),
    duration: Number(Math.max(0.1, c.end - c.start).toFixed(3)),
    position: 'bottom-center',
    settings: {
      'font-size': '64px',
      'font-color': '#FFFFFF',
      outline: '4px #000000',
    },
  }));

  return {
    width: 1080,
    height: 1920,
    resolution: 'custom',
    quality: 'high',
    scenes,
    elements: [
      { type: 'audio', src: plan.audioUrl, start: 0, duration: Number(plan.duration.toFixed(3)) },
      ...captionElements,
    ],
  };
}

module.exports = {
  id: 'json2video',
  name: 'JSON2Video',
  steps: ['render'],
  needsKey: true,
  signupUrl: 'https://json2video.com/',
  help: 'Crea una clave en JSON2Video. El plan gratuito permite pruebas con marca de agua.',
  options: [],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de JSON2Video', cred.secret);
    // No hay endpoint de prueba: se consulta un proyecto inexistente. Si la clave es mala responde
    // "Invalid API Key" (AuthError); cualquier otro error significa que la clave fue aceptada.
    try {
      await callFetch(ctx, 'https://api.json2video.com/v2/movies?project=ping', {
        headers: { 'x-api-key': cred.secret },
      }, cred.secret);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
    }
    return { ok: true, message: 'JSON2Video acept\u00f3 la clave.' };
  },
  async run(step, input, cred, ctx) {
    if (step !== 'render') throw new ProviderError(`JSON2Video no implementa el paso ${step}`);
    requireKey(cred);
    const plan = planRender(input);
    const movie = buildMovie(plan);
    logSafe(ctx, 'Enviando montaje a JSON2Video', cred.secret);

    const created = await callFetch(ctx, 'https://api.json2video.com/v2/movies', {
      method: 'POST',
      headers: {
        'x-api-key': cred.secret,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(movie),
    }, cred.secret);
    const project = created?.project || created?.movie?.project;
    if (!project) throw new ProviderError('JSON2Video no devolvi\u00f3 un id de proyecto.');

    const result = await pollUntil(ctx, async () => {
      const data = await callFetch(ctx, `https://api.json2video.com/v2/movies?project=${encodeURIComponent(project)}`, {
        headers: { 'x-api-key': cred.secret },
      }, cred.secret);
      const st = data?.movie?.status || data?.status;
      if (st === 'done') return { done: true, url: data?.movie?.url || data?.url };
      if (st === 'error' || st === 'failed') return { failed: true, error: data?.movie?.message || 'JSON2Video fall\u00f3 el montaje.' };
      return { done: false };
    });

    if (!result.url) throw new ProviderError('JSON2Video termin\u00f3 sin URL de video.');
    const rel = `videos/${input.videoId || ctx.videoId}.mp4`;
    const dest = path.join(ctx.dataDir, rel);
    await downloadToFile(ctx.fetch || globalThis.fetch, result.url, dest);
    return { provider: 'json2video', remoteUrl: result.url, file: rel };
  },
};
