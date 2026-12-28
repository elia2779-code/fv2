const { callFetch, logSafe, parseModelJson, normalizeScript, requireKey } = require('./common');
const { temaPrompt, researchPrompt, scriptPrompt, storyboardPrompt, illustrationPrompt, parseFacts } = require('../prompts');
const { ProviderError } = require('../errors');

const DEFAULT_MODEL = 'llama-3.3-70b-versatile';

// Modelos preferidos (si el elegido se retira, se prueba el siguiente que exista en la cuenta).
const PREFERRED = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b', DEFAULT_MODEL];
let discovered = null;

function isModelMissing(err) {
  return err instanceof ProviderError
    && (err.status === 404 || /model_not_found|model_decommissioned|decommissioned|does not exist|not found/i.test(err.message || ''));
}

async function listModels(cred, ctx) {
  const data = await callFetch(ctx, 'https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${cred.secret}` },
  }, cred.secret);
  return (Array.isArray(data?.data) ? data.data : []).filter((m) => m.active !== false).map((m) => m.id);
}

async function pickChatModel(cred, ctx, exclude) {
  const ids = await listModels(cred, ctx);
  const fromList = PREFERRED.find((id) => ids.includes(id) && id !== exclude);
  return fromList || ids.find((id) => id !== exclude && !/whisper|guard|tts|playai|orpheus|distil|compound|prompt/i.test(id)) || null;
}

async function request(cred, ctx, model, prompt, json = true) {
  return callFetch(ctx, 'https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cred.secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.8,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      ...(/gpt-oss/.test(model) ? { reasoning_effort: 'low' } : {}),
      messages: [
        { role: 'system', content: 'Respondes \u00fanicamente JSON v\u00e1lido.' },
        { role: 'user', content: prompt },
      ],
    }),
  }, cred.secret);
}

async function chat(cred, ctx, prompt, normalize = normalizeScript) {
  requireKey(cred);
  let model = String(cred.options?.model || '').trim() || discovered || DEFAULT_MODEL;
  logSafe(ctx, `Solicitando texto a Groq (${model})`, cred.secret);
  // A veces Groq rechaza su propio JSON: se repite una vez sin el modo estricto (parseModelJson ya lo limpia)
  const pedir = async (m) => {
    try { return await request(cred, ctx, m, prompt); } catch (err) {
      if (!/failed to generate json|json_validate_failed/i.test(err?.message || '')) throw err;
      return request(cred, ctx, m, prompt, false);
    }
  };
  let data;
  try {
    data = await pedir(model);
  } catch (err) {
    if (!isModelMissing(err)) throw err;
    const next = await pickChatModel(cred, ctx, model);
    if (!next) throw new ProviderError(`El modelo ${model} ya no existe en Groq y no se encontr\u00f3 otro.`);
    discovered = next;
    model = next;
    logSafe(ctx, `Modelo retirado; usando ${model}`, cred.secret);
    data = await pedir(model);
  }
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new ProviderError('Groq no devolvi\u00f3 texto');
  return normalize(parseModelJson(text));
}

// GPT-OSS en Groq trae un buscador propio (browser_search). Cita las páginas con marcas 【n†...】.
const SEARCH_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];

async function searchWith(cred, ctx, model, input) {
  logSafe(ctx, `Investigando con Groq (${model})`, cred.secret);
  const data = await callFetch(ctx, 'https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cred.secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, temperature: 0.3, max_completion_tokens: 3000, reasoning_effort: 'low',
      messages: [{ role: 'user', content: `${researchPrompt(input)}\nAl final escribe una línea "FUENTES:" y debajo las direcciones web completas que consultaste, una por línea.` }],
      tool_choice: 'required', tools: [{ type: 'browser_search' }],
    }),
  }, cred.secret);
  const msg = data?.choices?.[0]?.message || {};
  const text = String(msg.content || '');
  const tools = Array.isArray(msg.executed_tools) ? msg.executed_tools : [];
  if (!tools.length && !/\u3010\d+/.test(text)) throw new ProviderError('Groq respondió sin buscar en internet.');
  const [cuerpo, final = ''] = text.split(/\n[*#\s]*FUENTES[*\s]*:?/i);
  const datos = parseFacts(cuerpo);
  if (datos.length < 2) throw new ProviderError('Groq no encontró datos suficientes sobre el tema.');
  const urls = `${final}\n${JSON.stringify(tools)}`.match(/https?:\/\/[^\s"'\\<>)\]\u3010]+/g) || [];
  return { datos, fuentes: [...new Set(urls.map((u) => u.replace(/[.,;]+$/, '')).filter((u) => !/[?&]q=|\/search\b/.test(u)))].slice(0, 8).map((url) => ({ titulo: url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 90), url })) };
}

async function research(cred, ctx, input) {
  requireKey(cred);
  const own = String(cred.options?.search_model || '').trim();
  let last;
  for (const model of own ? [own] : SEARCH_MODELS) {
    try { return await searchWith(cred, ctx, model, input); } catch (err) {
      if (err?.name === 'AuthError' || err?.network) throw err;
      last = err; // cada modelo tiene su propia cuota: se prueba el siguiente
    }
  }
  throw last;
}

module.exports = {
  _pickChatModel: pickChatModel,
  id: 'groq',
  name: 'Groq',
  steps: ['research', 'script', 'storyboard', 'illustration'],
  needsKey: true,
  signupUrl: 'https://console.groq.com/keys',
  help: 'Crea una clave gratis en Groq. La cuota gratuita de Llama 3.3 70B se reinicia a diario y tiene l\u00edmite de peticiones por minuto.',
  options: [
    { key: 'search_model', label: 'Modelo para investigar (opcional)', placeholder: 'openai/gpt-oss-120b' },
    { key: 'model', label: 'Modelo de texto (opcional)', placeholder: DEFAULT_MODEL },
    { key: 'whisper_model', label: 'Modelo de subt\u00edtulos (opcional)', placeholder: 'whisper-large-v3-turbo' },
  ],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de Groq', cred.secret);
    await callFetch(ctx, 'https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${cred.secret}` },
    }, cred.secret);
    return { ok: true, message: 'La clave de Groq es v\u00e1lida.' };
  },
  async run(step, input, cred, ctx) {
    if (step === 'tema') return chat(cred, ctx, temaPrompt(input), (x) => x);
    if (step === 'script') return chat(cred, ctx, scriptPrompt(input));
    if (step === 'storyboard') return chat(cred, ctx, storyboardPrompt(input), (x) => x);
    if (step === 'illustration') return chat(cred, { ...ctx, timeoutMs: 150000 }, illustrationPrompt(input), (x) => (Array.isArray(x?.dibujos) ? x : { dibujos: x?.svg ? [x.svg] : [] }));
    if (step === 'research') return research(cred, ctx, input);
    throw new ProviderError(`Groq no implementa el paso ${step}`);
  },
};
