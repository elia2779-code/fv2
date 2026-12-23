const { callFetch, logSafe } = require('./common');
const { ProviderError } = require('../errors');

const VACIAS = new Set('a al algo ante como con cual cuando cuanto cuanta cuantos cuales crea crear cu\u00e1l cu\u00e1nto cu\u00e1nta de del desde donde el ella en es esa ese eso esta este esto fue gana ganan ha haz hace hacer hay la las lo los mas m\u00e1s me mi muy no o para pero por porque que qu\u00e9 quien sabias sab\u00edas se ser si sobre son su sus tema tema: tiene tu un una uno unos video videos y ya investiga investigar investigue the of an and is are how what why when who in on for to about make video'.split(' '));

const raiz = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function consulta(topic) {
  const ws = String(topic).toLowerCase().replace(/[^\p{L}\p{N}\s-]+/gu, ' ').split(/\s+/).filter((w) => w && !VACIAS.has(w));
  return [...new Set(ws)].slice(0, 6);
}

module.exports = {
  id: 'wikipedia',
  name: 'Wikipedia',
  steps: ['research'],
  needsKey: false,
  signupUrl: '',
  help: 'No necesita clave. Se usa como respaldo si las IA con b\u00fasqueda no est\u00e1n disponibles.',
  options: [],
  _consulta: consulta,
  async test(_cred, ctx) {
    await this.run('research', { topic: 'Luna', language: 'es' }, {}, ctx);
    return { ok: true, message: 'Wikipedia responde correctamente.' };
  },
  async run(step, input, _cred, ctx) {
    if (step !== 'research') throw new ProviderError(`Wikipedia no implementa el paso ${step}`);
    const lang = /^[a-z]{2}$/.test(input.language || '') ? input.language : 'es';
    const ws = consulta(input.topic);
    if (!ws.length) throw new ProviderError('El tema es demasiado general para buscarlo en Wikipedia.');
    // Si con todas las palabras no hay resultados, se prueba con menos
    for (const q of [...new Set([ws.join(' '), ws.slice(0, 3).join(' '), [...ws].sort((a, b) => b.length - a.length).slice(0, 2).join(' ')])]) {
      const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
      const p = { action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrsearch: q, gsrlimit: '3', prop: 'extracts|info', inprop: 'url', explaintext: '1', exintro: '1', exlimit: '3' };
      const raices = ws.map((w) => raiz(w));
      for (const [k, v] of Object.entries(p)) url.searchParams.set(k, v);
      logSafe(ctx, `Buscando en Wikipedia: ${q}`);
      const data = await callFetch(ctx, url.toString(), { headers: { 'User-Agent': 'FabricaViral/2.0 (servidor personal)' } });
      // Solo artículos que hablen del tema: al menos dos tercios de las palabras buscadas
      const pages = (data?.query?.pages || []).filter((x) => {
        const t = raiz(`${x.title} ${x.extract || ''}`);
        return x.extract && raices.filter((w) => t.includes(w)).length >= Math.ceil(raices.length * 0.66);
      }).sort((a, b) => (a.index || 0) - (b.index || 0));
      if (!pages.length) continue;
      const datos = pages.flatMap((x) => String(x.extract).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[\p{Lu}\d])/u).filter((s) => s.length > 30).slice(0, 7).map((s) => `${x.title}: ${s}`.slice(0, 500))).slice(0, 14);
      if (datos.length) return { datos, fuentes: pages.map((x) => ({ titulo: `${x.title} - Wikipedia`, url: x.fullurl || x.canonicalurl || '' })) };
    }
    throw new ProviderError('Wikipedia no tiene art\u00edculos claros sobre este tema.');
  },
};
