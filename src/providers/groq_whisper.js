const fs = require('fs');
const path = require('path');
const { callFetch, logSafe, requireKey } = require('./common');
const { ProviderError } = require('../errors');

module.exports = {
  id: 'groq_whisper',
  name: 'Groq Whisper',
  steps: ['captions'],
  needsKey: true,
  keyFrom: 'groq',
  signupUrl: 'https://console.groq.com/keys',
  help: 'Usa la misma clave gratis de Groq. Transcribe la voz y extrae tiempos palabra a palabra con whisper-large-v3-turbo.',
  options: [],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de Groq Whisper', cred.secret);
    await callFetch(ctx, 'https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${cred.secret}` },
    }, cred.secret);
    return { ok: true, message: 'La clave de Groq es v\u00e1lida.' };
  },
  async run(step, input, cred, ctx) {
    if (step !== 'captions') throw new ProviderError(`Groq Whisper no implementa el paso ${step}`);
    requireKey(cred);
    const audioRel = input.audio?.file;
    if (!audioRel) throw new ProviderError('Falta el archivo de audio para transcribir.');
    const abs = path.join(ctx.dataDir, audioRel);
    const audioBuf = await fs.promises.readFile(abs);
    const ext = path.extname(audioRel).toLowerCase() === '.wav' ? 'wav' : 'mp3';
    const mime = ext === 'wav' ? 'audio/wav' : 'audio/mpeg';
    const model = cred.options?.whisper_model || 'whisper-large-v3-turbo';

    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: mime }), `voice.${ext}`);
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    if (input.language) form.append('language', input.language);

    logSafe(ctx, `Transcribiendo subt\u00edtulos con Groq Whisper (${model})`, cred.secret);
    const data = await callFetch(ctx, 'https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cred.secret}` },
      body: form,
    }, cred.secret);

    const rawWords = Array.isArray(data?.words) ? data.words : [];
    const words = rawWords
      .map((w) => ({
        w: String(w.word ?? w.w ?? '').trim(),
        start: Number(w.start) || 0,
        end: Number(w.end) || Number(w.start) || 0,
      }))
      .filter((w) => w.w);
    if (!words.length) throw new ProviderError('Groq Whisper no devolvi\u00f3 tiempos por palabra.');
    return { words };
  },
};
