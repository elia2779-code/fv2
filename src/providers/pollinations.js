const { ProviderError } = require('../errors');
const { logSafe } = require('./common');

function buildUrl(prompt, seed) {
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1080&height=1920&nologo=true&seed=${encodeURIComponent(seed)}`;
}

module.exports = {
  id: 'pollinations',
  name: 'Pollinations',
  steps: ['image'],
  needsKey: false,
  signupUrl: '',
  help: 'No necesita clave. Genera una imagen vertical de respaldo mediante URL directa.',
  options: [],
  async test(_cred, ctx) {
    const fetchImpl = ctx.fetch || globalThis.fetch;
    const url = buildUrl('minimal dark gradient background', 1);
    logSafe(ctx, 'Comprobando disponibilidad de Pollinations');
    const res = await fetchImpl(url, { method: 'HEAD' });
    if (!res.ok) {
      throw new ProviderError(`Pollinations respondi\u00f3 HTTP ${res.status}`);
    }
    return { ok: true, message: 'Pollinations est\u00e1 disponible.' };
  },
  async run(step, input, _cred, ctx) {
    if (step !== 'image') throw new ProviderError(`Pollinations no implementa el paso ${step}`);
    const scene = input.scene || input;
    const index = scene.index ?? input.index ?? 0;
    const prompt = [
      'Vertical cinematic still, no text, no watermark,',
      (scene.keywords || []).join(', ') || input.topic || scene.text || 'abstract cinematic background',
    ].join(' ');
    const seed = Number(input.seed || ((Number(input.videoId || ctx.videoId) || 1) * 100 + index + 1));
    const url = buildUrl(prompt, seed);
    logSafe(ctx, `Generando imagen de respaldo con Pollinations (escena ${index + 1})`);
    return {
      index,
      type: 'image',
      url,
      provider: 'pollinations',
      credit: 'Pollinations AI',
    };
  },
};
