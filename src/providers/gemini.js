const fs = require('fs');
const path = require('path');
const {
  callFetch, logSafe, parseModelJson, normalizeScript,
  requireKey, pcmToWav, writeFileEnsured, voiceFileRel, signedOrNull,
} = require('./common');
const { ProviderError } = require('../errors');
const { temaPrompt, researchPrompt, scriptPrompt, storyboardPrompt, illustrationPrompt, parseFacts } = require('../prompts');

const TEXT_MODEL = 'gemini-2.5-flash';
const TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const IMAGE_MODEL = 'gemini-2.5-flash-image';

function endpoint(model, key) {
  const url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`);
  url.searchParams.set('key', key);
  return url.toString();
}

// Los modelos de Gemini cambian a menudo. Si el modelo por defecto ya no existe (404 / "not found"),
// se consulta la lista de modelos de la cuenta y se elige el más reciente del tipo adecuado.
const discovered = new Map(); // kind -> model
const DEFAULTS = { text: TEXT_MODEL, tts: TTS_MODEL, image: IMAGE_MODEL };

function versionOf(name) {
  const m = String(name).match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

function pickModel(kind, models) {
  const usable = models
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter((n) => n.startsWith('gemini'));
  let list;
  if (kind === 'tts') list = usable.filter((n) => /tts/.test(n));
  else if (kind === 'image') list = usable.filter((n) => /image/.test(n) && !/tts/.test(n));
  else list = usable.filter((n) => /flash/.test(n) && !/(tts|image|live|audio|embedding|thinking|computer)/.test(n));
  const score = (n) => versionOf(n) * 100 - (/lite/.test(n) ? 20 : 0) - (/preview|exp/.test(n) ? 5 : 0) + (/flash/.test(n) ? 1 : 0);
  list.sort((a, b) => score(b) - score(a));
  return list[0] || null;
}

async function discoverModel(kind, cred, ctx) {
  const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
  url.searchParams.set('key', cred.secret);
  url.searchParams.set('pageSize', '1000');
  const data = await callFetch(ctx, url.toString(), { method: 'GET' }, cred.secret);
  const model = pickModel(kind, Array.isArray(data?.models) ? data.models : []);
  if (model) discovered.set(kind, model);
  return model;
}

function isModelMissing(err) {
  return err instanceof ProviderError
    && (err.status === 404 || /not found|is not supported|no longer available|deprecated|unknown model/i.test(err.message || ''));
}

async function callGemini(kind, cred, ctx, body) {
  requireKey(cred);
  const optKey = kind === 'tts' ? 'tts_model' : kind === 'image' ? 'image_model' : 'model';
  const explicit = String(cred.options?.[optKey] || '').trim();
  let model = explicit || discovered.get(kind) || DEFAULTS[kind];
  logSafe(ctx, `Llamando a Gemini (${model})`, cred.secret);
  try {
    return { data: await callFetch(ctx, endpoint(model, cred.secret), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }, cred.secret), model };
  } catch (err) {
    if (!isModelMissing(err)) throw err;
    const next = await discoverModel(kind, cred, ctx);
    if (!next || next === model) {
      throw new ProviderError(`El modelo ${model} no est\u00e1 disponible en tu cuenta de Gemini y no se encontr\u00f3 otro compatible.`);
    }
    model = next;
    logSafe(ctx, `Modelo no disponible; usando ${model}`, cred.secret);
    return { data: await callFetch(ctx, endpoint(model, cred.secret), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }, cred.secret), model };
  }
}

function textFromResponse(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p.text || '').join('');
}

// Gemini con la herramienta de Búsqueda de Google. Las fuentes llegan en groundingMetadata.
async function research(cred, ctx, input) {
  const { data } = await callGemini('text', cred, ctx, {
    contents: [{ role: 'user', parts: [{ text: researchPrompt(input) }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2 },
  });
  const meta = data?.candidates?.[0]?.groundingMetadata || {};
  const fuentes = (meta.groundingChunks || []).map((c) => c?.web).filter((w) => /^https?:/.test(w?.uri || ''))
    .map((w) => ({ titulo: String(w.title || w.uri).slice(0, 160), url: w.uri }));
  if (!fuentes.length && !(meta.webSearchQueries || []).length) throw new ProviderError('Gemini respondi\u00f3 sin buscar en internet.');
  const datos = parseFacts(textFromResponse(data));
  if (datos.length < 2) throw new ProviderError('Gemini no encontr\u00f3 datos suficientes sobre el tema.');
  return { datos, fuentes: [...new Map(fuentes.map((f) => [f.titulo, f])).values()].slice(0, 8) };
}

async function generateText(cred, ctx, prompt, normalize = normalizeScript) {
  const { data } = await callGemini('text', cred, ctx, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.9 },
  });
  const text = textFromResponse(data);
  if (!text) {
    const reason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
    throw new ProviderError(`Gemini no devolvi\u00f3 texto${reason ? ` (${reason})` : ''}`);
  }
  return normalize(parseModelJson(text));
}

async function generateImage(input, cred, ctx) {
  requireKey(cred);
  const scene = input.scene || (input.scenes || [])[0] || {};
  const index = scene.index ?? input.index ?? 0;
  const prompt = [
    'Vertical 9:16 cinematic still, no text, no watermark.',
    (scene.keywords || []).join(', ') || input.topic || scene.text || 'abstract background',
  ].join(' ');
  const { data } = await callGemini('image', cred, ctx, {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '9:16' } },
  });
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const inline = parts.map((p) => p.inlineData || p.inline_data).find(Boolean);
  if (!inline?.data) throw new ProviderError('Gemini no devolvi\u00f3 una imagen');
  const mime = String(inline.mimeType || inline.mime_type || 'image/png');
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'png';
  const rel = `media/${input.videoId || ctx.videoId}/scene-${index}.${ext}`;
  const abs = path.join(ctx.dataDir, rel);
  await writeFileEnsured(abs, Buffer.from(inline.data, 'base64'));
  const url = signedOrNull(ctx, rel);
  return {
    index,
    type: 'image',
    url,
    file: rel,
    provider: 'gemini_image',
  };
}

async function generateSpeech(input, cred, ctx) {
  requireKey(cred);
  const text = String(input.text || '').trim();
  if (!text) throw new ProviderError('No hay texto para narrar');
  const voiceName = String(cred.options?.tts_voice || 'Charon');
  const { data } = await callGemini('tts', cred, ctx, {
    contents: [{ role: 'user', parts: [{ text: `Lee en voz alta, con tono en\u00e9rgico de video viral: ${text}` }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
  });
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const inline = parts.map((p) => p.inlineData || p.inline_data).find(Boolean);
  if (!inline?.data) throw new ProviderError('Gemini no devolvi\u00f3 audio');
  const mime = String(inline.mimeType || inline.mime_type || '');
  const raw = Buffer.from(inline.data, 'base64');
  let wav;
  let sampleRate = 24000;
  const rateMatch = mime.match(/rate=(\d+)/i);
  if (rateMatch) sampleRate = Number(rateMatch[1]);
  if (/wav/i.test(mime) && raw.slice(0, 4).toString('ascii') === 'RIFF') wav = raw;
  else wav = pcmToWav(raw, sampleRate);
  const rel = voiceFileRel(input.videoId || ctx.videoId, 'wav');
  await writeFileEnsured(path.join(ctx.dataDir, rel), wav);
  const duration = Math.round((wav.length - 44) / (sampleRate * 2) * 1000) / 1000;
  return {
    file: rel,
    url: signedOrNull(ctx, rel),
    duration,
  };
}

module.exports = {
  id: 'gemini',
  name: 'Google Gemini',
  steps: ['research', 'script', 'storyboard', 'illustration', 'image', 'voice'],
  needsKey: true,
  signupUrl: 'https://aistudio.google.com/apikey',
  help: 'Crea una clave gratis en Google AI Studio. El plan gratuito de Gemini Flash tiene una cuota diaria limitada (cambia seg\u00fan el modelo).',
  options: [
    { key: 'model', label: 'Modelo de texto (opcional)', placeholder: 'autom\u00e1tico' },
    { key: 'tts_model', label: 'Modelo de voz (opcional)', placeholder: 'autom\u00e1tico' },
    { key: 'image_model', label: 'Modelo de imagen (opcional)', placeholder: 'autom\u00e1tico' },
  ],
  async test(cred, ctx) {
    const { model } = await callGemini('text', cred, ctx, {
      contents: [{ role: 'user', parts: [{ text: 'Responde solo la palabra ok' }] }],
    });
    return { ok: true, message: `Gemini respondi\u00f3 correctamente (modelo ${model}).` };
  },
  async run(step, input, cred, ctx) {
    if (step === 'tema') return generateText(cred, ctx, temaPrompt(input), (x) => x);
    if (step === 'script') return generateText(cred, ctx, scriptPrompt(input));
    if (step === 'storyboard') return generateText(cred, ctx, storyboardPrompt(input), (x) => x);
    if (step === 'illustration') return generateText(cred, { ...ctx, timeoutMs: 150000 }, illustrationPrompt(input), (x) => (Array.isArray(x?.dibujos) ? x : { dibujos: x?.svg ? [x.svg] : [] }));
    if (step === 'research') return research(cred, ctx, input);
    if (step === 'image') return generateImage(input, cred, ctx);
    if (step === 'voice') return generateSpeech(input, cred, ctx);
    throw new ProviderError(`Gemini no implementa el paso ${step}`);
  },
};

module.exports.pickModel = pickModel;
module.exports.callGemini = callGemini;
