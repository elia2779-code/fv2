const path = require('path');
const {
  callFetch, logSafe, requireKey, alignmentToWords, writeFileEnsured, voiceFileRel, signedOrNull,
} = require('./common');
const { ProviderError } = require('../errors');

const DEFAULT_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb';
const DEFAULT_MODEL_ID = 'eleven_multilingual_v2';

module.exports = {
  id: 'elevenlabs',
  name: 'ElevenLabs',
  steps: ['voice'],
  needsKey: true,
  signupUrl: 'https://elevenlabs.io/app/settings/api-keys',
  help: 'Crea una clave gratis en ElevenLabs (~10.000 caracteres/mes). Devuelve audio MP3 y tiempos por palabra.',
  options: [
    { key: 'voice_id', label: 'ID de voz', placeholder: DEFAULT_VOICE_ID },
    { key: 'model_id', label: 'Modelo', placeholder: DEFAULT_MODEL_ID },
  ],
  async test(cred, ctx) {
    requireKey(cred);
    logSafe(ctx, 'Probando clave de ElevenLabs', cred.secret);
    // /v1/user/subscription devuelve los caracteres restantes. Las claves con permisos limitados
    // pueden no tener acceso a ese dato: en ese caso la clave es válida igualmente.
    try {
      const sub = await callFetch(ctx, 'https://api.elevenlabs.io/v1/user/subscription', {
        headers: { 'xi-api-key': cred.secret },
      }, cred.secret);
      const left = Number(sub?.character_limit) - Number(sub?.character_count);
      const extra = Number.isFinite(left) ? ` Te quedan ${left} caracteres este mes.` : '';
      return { ok: true, message: `ElevenLabs respondi\u00f3 correctamente.${extra}` };
    } catch (err) {
      if (/missing_permissions|permission/i.test(err?.message || '')) {
        return { ok: true, message: 'Clave v\u00e1lida (sin permiso para leer la suscripci\u00f3n). Aseg\u00farate de que tenga permiso de Text to Speech.' };
      }
      if (/detected_unusual_activity|unusual activity/i.test(err?.message || '')) {
        throw new ProviderError('ElevenLabs bloque\u00f3 el plan gratuito desde este servidor ("unusual activity"). El plan gratis no suele funcionar desde servidores en la nube; usa Gemini o Edge para la voz.');
      }
      throw err;
    }
  },
  async run(step, input, cred, ctx) {
    if (step !== 'voice') throw new ProviderError(`ElevenLabs no implementa el paso ${step}`);
    requireKey(cred);
    const text = String(input.text || '').trim();
    if (!text) throw new ProviderError('No hay texto para narrar');
    const elegida = String(input.voice || '').startsWith('elevenlabs:') ? String(input.voice).slice(11) : '';
    const voiceId = elegida || cred.options?.voice_id || DEFAULT_VOICE_ID;
    const modelId = cred.options?.model_id || DEFAULT_MODEL_ID;
    logSafe(ctx, `Sintetizando voz con ElevenLabs (${voiceId})`, cred.secret);
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`;
    const data = await callFetch(ctx, url, {
      method: 'POST',
      headers: {
        'xi-api-key': cred.secret,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
      }),
    }, cred.secret);

    const audioB64 = data?.audio_base64;
    if (!audioB64) throw new ProviderError('ElevenLabs no devolvi\u00f3 audio');
    const audioBuf = Buffer.from(audioB64, 'base64');
    const rel = voiceFileRel(input.videoId || ctx.videoId, 'mp3');
    await writeFileEnsured(path.join(ctx.dataDir, rel), audioBuf);

    const words = alignmentToWords(data.alignment || data.normalized_alignment);
    const lastEnd = words.length ? Number(words[words.length - 1].end) : 0;
    const duration = lastEnd > 0 ? Math.round(lastEnd * 1000) / 1000 : Math.max(1, Number(input.duration) || 30);

    return {
      file: rel,
      url: signedOrNull(ctx, rel),
      duration,
      ...(words.length ? { words } : {}),
    };
  },
};
