const path = require('path');
const fs = require('fs');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const { edgeVoice } = require('../catalog');
const { ProviderError } = require('../errors');
const { logSafe, voiceFileRel, signedOrNull } = require('./common');
const { alargarPausas } = require('../pausas');

// El servicio de Edge usa WebSocket: no pasa por el proxy global de fetch, hay que darle un agente.
function proxyAgent() {
  const url = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!url) return undefined;
  const { HttpsProxyAgent } = require('https-proxy-agent');
  return new HttpsProxyAgent(url);
}

async function synthesizeWithEdge(text, voice, outPath) {
  const tts = new MsEdgeTTS({ agent: proxyAgent(), connectionTimeoutMs: 15000, synthesisTimeoutMs: 120000 });
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
    wordBoundaryEnabled: true,
  });
  const dir = path.dirname(outPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const result = await tts.toFile(dir, text);
  if (result?.audioFilePath && result.audioFilePath !== outPath && fs.existsSync(result.audioFilePath)) {
    await fs.promises.rename(result.audioFilePath, outPath);
  }
  if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
    if (typeof tts.close === 'function') tts.close();
    throw new ProviderError('Edge TTS no devolvi\u00f3 audio.');
  }
  const words = [];
  if (result?.metadataFilePath && fs.existsSync(result.metadataFilePath)) {
    try {
      const raw = JSON.parse(await fs.promises.readFile(result.metadataFilePath, 'utf8'));
      const list = Array.isArray(raw?.Metadata) ? raw.Metadata : (Array.isArray(raw) ? raw : []);
      for (const item of list) {
        if (item.Type === 'WordBoundary' && item.Data?.text?.Text) {
          const start = Number(item.Data.Offset || 0) / 1e7;
          const dur = Number(item.Data.Duration || 0) / 1e7;
          words.push({ w: String(item.Data.text.Text), start, end: start + dur });
        }
      }
      await fs.promises.unlink(result.metadataFilePath).catch(() => {});
    } catch {
      /* metadatos opcionales */
    }
  }
  if (typeof tts.close === 'function') tts.close();
  return { words };
}

module.exports = {
  synthesizeWithEdge,
  id: 'edge_tts',
  name: 'Edge TTS',
  steps: ['voice'],
  needsKey: false,
  signupUrl: '',
  help: 'No necesita clave. Usa las voces neuronales de Microsoft Edge seg\u00fan el idioma elegido.',
  options: [{ key: 'voice', label: 'Voz por defecto', placeholder: 'es-ES-ElviraNeural' }],
  async test(cred, ctx) {
    // Prueba real: sintetiza una frase corta en una carpeta temporal.
    const os = require('os');
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'edge-test-'));
    try {
      const voice = edgeVoice('es', cred?.options?.voice);
      logSafe(ctx, `Probando Edge TTS (${voice})`);
      const synth = typeof ctx.edgeSynthesize === 'function' ? ctx.edgeSynthesize : synthesizeWithEdge;
      await synth('Prueba de voz.', voice, path.join(dir, 'test.mp3'));
      const size = fs.existsSync(path.join(dir, 'test.mp3')) ? fs.statSync(path.join(dir, 'test.mp3')).size : 0;
      if (!size && typeof ctx.edgeSynthesize !== 'function') throw new ProviderError('Edge TTS no devolvi\u00f3 audio.');
      return { ok: true, message: `Edge TTS funciona (voz ${voice}).` };
    } catch (err) {
      throw new ProviderError(`No se pudo conectar con Edge TTS: ${err?.message || err}`);
    } finally {
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  },
  async run(step, input, cred, ctx) {
    if (step !== 'voice') throw new ProviderError(`Edge TTS no implementa el paso ${step}`);
    const text = String(input.text || '').trim();
    if (!text) throw new ProviderError('No hay texto para narrar');
    const elegida = String(input.voice || '').startsWith('elevenlabs:') ? '' : input.voice;
    const voice = edgeVoice(input.language, elegida || cred?.options?.voice);
    const rel = voiceFileRel(input.videoId || ctx.videoId, 'mp3');
    const abs = path.join(ctx.dataDir, rel);
    logSafe(ctx, `Sintetizando voz con Edge TTS (${voice})`);
    const synth = typeof ctx.edgeSynthesize === 'function'
      ? await ctx.edgeSynthesize(text, voice, abs)
      : await synthesizeWithEdge(text, voice, abs);
    let words = Array.isArray(synth?.words) ? synth.words : [];
    // Si algo falla, la voz sale igual con sus pausas de siempre
    try { words = await alargarPausas(abs, text, words); } catch (err) { logSafe(ctx, `No se pudieron alargar las pausas: ${err?.message || err}`); }
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    const lastEnd = words.length ? Number(words[words.length - 1].end) : 0;
    const duration = lastEnd > 0 ? Math.round((lastEnd + 0.4) * 1000) / 1000 : Math.max(1, Math.round((wordCount / 2.5) * 10) / 10);
    return {
      file: rel,
      url: signedOrNull(ctx, rel),
      duration,
      ...(words.length ? { words } : {}),
    };
  },
};
