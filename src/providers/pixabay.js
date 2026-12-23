const { callFetch, logSafe, requireKey } = require('./common');
const { ProviderError } = require('../errors');

function pickBestVariant(hit) {
  const vids = hit?.videos || {};
  const candidates = [vids.large, vids.medium, vids.small, vids.tiny].filter((v) => v && v.url);
  if (!candidates.length) return null;
  const portrait = candidates.filter((v) => Number(v.height) >= Number(v.width));
  if (portrait.length) return portrait[0];
  return candidates[0];
}

function buildQuery(input) {
  const scene = input.scene || input;
  const kws = Array.isArray(scene.keywords) ? scene.keywords : [];
  return (kws.slice(0, 2).join(' ') || scene.query || input.topic || 'abstract').trim();
}

module.exports = {
  id: 'pixabay',
  name: 'Pixabay',
  steps: ['visuals'],
  needsKey: true,
  signupUrl: 'https://pixabay.com/api/docs/',
  help: 'Crea una cuenta en Pixabay y copia tu clave de la documentaci\u00f3n de la API (gratis, ~100 peticiones/min).',
  options: [],
  async test(cred, ctx) {
    requireKey(cred);
    const url = new URL('https://pixabay.com/api/videos/');
    url.searchParams.set('key', cred.secret);
    url.searchParams.set('q', 'nature');
    url.searchParams.set('per_page', '3');
    logSafe(ctx, 'Probando clave de Pixabay', cred.secret);
    await callFetch(ctx, url.toString(), {}, cred.secret);
    return { ok: true, message: 'Pixabay respondi\u00f3 correctamente.' };
  },
  async run(step, input, cred, ctx) {
    if (step !== 'visuals') throw new ProviderError(`Pixabay no implementa el paso ${step}`);
    requireKey(cred);
    const query = buildQuery(input);
    const url = new URL('https://pixabay.com/api/videos/');
    url.searchParams.set('key', cred.secret);
    url.searchParams.set('q', query);
    url.searchParams.set('per_page', '10');
    logSafe(ctx, `Buscando clip en Pixabay: ${query}`, cred.secret);
    const data = await callFetch(ctx, url.toString(), {}, cred.secret);
    const hits = Array.isArray(data?.hits) ? data.hits : [];
    const used = new Set(Array.from(input.usedUrls || []));
    const sceneIndex = input.scene?.index ?? input.index ?? 0;

    for (const hit of hits) {
      const variant = pickBestVariant(hit);
      if (!variant?.url) continue;
      if (used.has(variant.url)) continue;
      return {
        index: sceneIndex,
        type: 'video',
        url: variant.url,
        provider: 'pixabay',
        credit: hit.user ? `Pixabay / ${hit.user}` : 'Pixabay',
      };
    }
    throw new ProviderError('Pixabay no encontr\u00f3 un clip disponible sin repetir.');
  },
};
