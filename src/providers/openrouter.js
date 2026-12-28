const { callFetch, logSafe, parseModelJson, normalizeScript, requireKey } = require('./common');
const { temaPrompt, scriptPrompt, storyboardPrompt, illustrationPrompt } = require('../prompts');
const { ProviderError } = require('../errors');

// 'openrouter/free' elige automáticamente un modelo gratuito disponible.
const DEFAULT_MODEL = 'openrouter/free';

let discovered = null;

function isModelMissing(err) {
  return err instanceof ProviderError
    && (err.status === 404 || err.status === 400) && /no endpoints|not a valid model|model.*(not found|does not exist)|no allowed providers/i.test(err.message || '');
}

async function pickFreeModel(ctx, exclude) {
  const data = await callFetch(ctx, 'https://openrouter.ai/api/v1/models', {});
  const ids = (Array.isArray(data?.data) ? data.data : []).map((m) => m.id);
  if (ids.includes('openrouter/free') && exclude !== 'openrouter/free') return 'openrouter/free';
  return ids.find((id) => id.endsWith(':free') && id !== exclude) || null;
}

async function request(cred, ctx, model, prompt) {
  return callFetch(ctx, 'https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cred.secret}`,
      'Content-Type': 'application/json',
      'X-Title': 'fv2',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'Respondes \u00fanicamente JSON v\u00e1lido, sin texto adicional.' },
        { role: 'user', content: prompt },
      ],
    }),
  }, cred.secret);
}

async function chat(cred, ctx, prompt, normalize = normalizeScript) {
  requireKey(cred);
  let model = String(cred.options?.model || '').trim() || discovered || DEFAULT_MODEL;
  logSafe(ctx, `Solicitando texto a OpenRouter (${model})`, cred.secret);
  let data;
  try {
    data = await request(cred, ctx, model, prompt);
  } catch (err) {
    if (!isModelMissing(err)) throw err;
    const next = await pickFreeModel(ctx, model);
    if (!next) throw new ProviderError(`El modelo ${model} no est\u00e1 disponible en OpenRouter y no se encontr\u00f3 otro gratuito.`);
    discovered = next;
    model = next;
    logSafe(ctx, `Modelo no disponible; usando ${model}`, cred.secret);
    data = await request(cred, ctx, model, prompt);
  }
  if (data?.error) throw new ProviderError(data.error.message || 'OpenRouter devolvi\u00f3 un error');
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new ProviderError('OpenRouter no devolvi\u00f3 texto');
  return normalize(parseModelJson(text));
}

module.exports = {
  id: 'openrouter',
  name: 'OpenRouter',
  steps: ['script', 'storyboard', 'illustration'],
  needsKey: true,
  signupUrl: 'https://openrouter.ai/keys',
  help: 'Crea una clave gratis en OpenRouter. Por defecto usa "openrouter/free", que elige solo un modelo gratuito disponible (unas 50 peticiones al d\u00eda sin saldo). Puedes poner otro modelo que termine en :free.',
  options: [{ key: 'model', label: 'Modelo', placeholder: 'openrouter/free' }],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de OpenRouter', cred.secret);
    // /api/v1/key exige una clave válida (la lista de modelos es pública y no sirve para probar).
    const info = await callFetch(ctx, 'https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${cred.secret}` },
    }, cred.secret);
    const d = info?.data || {};
    const extra = d.is_free_tier ? ' (plan gratuito)' : '';
    return { ok: true, message: `La clave de OpenRouter es v\u00e1lida${extra}.` };
  },
  async run(step, input, cred, ctx) {
    if (step === 'tema') return chat(cred, ctx, temaPrompt(input), (x) => x);
    if (step === 'script') return chat(cred, ctx, scriptPrompt(input));
    if (step === 'storyboard') return chat(cred, ctx, storyboardPrompt(input), (x) => x);
    if (step === 'illustration') return chat(cred, { ...ctx, timeoutMs: 150000 }, illustrationPrompt(input), (x) => (Array.isArray(x?.dibujos) ? x : { dibujos: x?.svg ? [x.svg] : [] }));
    throw new ProviderError(`OpenRouter no implementa el paso ${step}`);
  },
};
