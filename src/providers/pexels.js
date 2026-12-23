const { callFetch, logSafe, requireKey } = require('./common');
const { ProviderError } = require('../errors');

function pickBestFile(video) {
  const files = Array.isArray(video?.video_files) ? video.video_files : [];
  const mp4s = files.filter((f) => String(f.file_type || '').includes('mp4') && f.link);
  const candidates = mp4s.length ? mp4s : files.filter((f) => f.link);
  if (!candidates.length) return null;
  const portrait = candidates.filter((f) => Number(f.height) >= Number(f.width));
  const pool = portrait.length ? portrait : candidates;
  const hd = pool.filter((f) => Number(f.height) >= 1280);
  const target = hd.length ? hd : pool;
  target.sort((a, b) => Math.abs((Number(a.height) || 0) - 1920) - Math.abs((Number(b.height) || 0) - 1920));
  return target[0];
}

function buildQuery(input) {
  const scene = input.scene || input;
  const kws = Array.isArray(scene.keywords) ? scene.keywords : [];
  return (kws.slice(0, 2).join(' ') || scene.query || input.topic || 'abstract background').trim();
}

module.exports = {
  id: 'pexels',
  name: 'Pexels',
  steps: ['visuals'],
  needsKey: true,
  signupUrl: 'https://www.pexels.com/api/',
  help: 'Crea una clave gratuita en Pexels (200 peticiones/hora). Busca clips verticales de stock en alta definici\u00f3n.',
  options: [],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de Pexels', cred.secret);
    await callFetch(ctx, 'https://api.pexels.com/videos/search?query=nature&orientation=portrait&per_page=1', {
      headers: { Authorization: cred.secret },
    }, cred.secret);
    return { ok: true, message: 'Pexels respondi\u00f3 correctamente.' };
  },
  async run(step, input, cred, ctx) {
    if (step !== 'visuals') throw new ProviderError(`Pexels no implementa el paso ${step}`);
    requireKey(cred);
    // Se prueba de lo más concreto a lo más general para no quedarse sin clip.
    const scene = input.scene || input;
    const kws = (Array.isArray(scene.keywords) ? scene.keywords : []).map((k) => String(k).trim()).filter(Boolean);
    const queries = [...new Set([buildQuery(input), kws[0], kws[1], kws[2]].filter(Boolean))];
    const used = new Set(Array.from(input.usedUrls || []));
    const sceneIndex = input.scene?.index ?? input.index ?? 0;
    for (const query of queries) {
      const url = new URL('https://api.pexels.com/videos/search');
      url.searchParams.set('query', query);
      url.searchParams.set('orientation', 'portrait');
      url.searchParams.set('per_page', '15');
      logSafe(ctx, `Buscando clip en Pexels: ${query}`, cred.secret);
      const data = await callFetch(ctx, url.toString(), {
        headers: { Authorization: cred.secret },
      }, cred.secret);
      const videos = Array.isArray(data?.videos) ? data.videos : [];
      for (const v of videos) {
        const file = pickBestFile(v);
        if (!file?.link || used.has(file.link)) continue;
        return {
          index: sceneIndex,
          type: 'video',
          url: file.link,
          provider: 'pexels',
          credit: v.user?.name ? `Pexels / ${v.user.name}` : 'Pexels',
        };
      }
    }
    throw new ProviderError('Pexels no encontr\u00f3 un clip vertical disponible sin repetir.');
  },
};
