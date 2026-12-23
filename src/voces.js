// Voces que se pueden escuchar y elegir. Las de Edge no necesitan clave; las de ElevenLabs salen de la cuenta del usuario.
const fs = require('fs');
const path = require('path');
const { LANGUAGES } = require('./catalog');
const { decrypt } = require('./crypto');
const { callFetch } = require('./providers/common');

const FRASES = {
  es: '¿Sabías que un rayo puede calentar el aire más que la superficie del Sol? Así sonará tu próximo video.',
  en: 'Did you know lightning can heat the air more than the surface of the Sun? This is how your next video will sound.',
  pt: 'Você sabia que um raio pode aquecer o ar mais do que a superfície do Sol? Assim vai soar o seu próximo vídeo.',
  fr: 'Saviez-vous que la foudre peut chauffer l’air plus que la surface du Soleil ? Voici la voix de votre prochaine vidéo.',
  de: 'Wusstest du, dass ein Blitz die Luft stärker erhitzen kann als die Oberfläche der Sonne? So klingt dein nächstes Video.',
  it: 'Sapevi che un fulmine può scaldare l’aria più della superficie del Sole? Così suonerà il tuo prossimo video.',
};

const PREFIJO = 'elevenlabs:';
const esElevenLabs = (v) => String(v || '').startsWith(PREFIJO);
const esEdge = (v) => /^[a-z]{2,3}-[A-Z]{2}-\w+Neural$/.test(String(v || ''));
const idioma = (code) => LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
const vozEdge = (id) => LANGUAGES.flatMap((l) => l.voices.map((v) => ({ ...v, language: l.code }))).find((v) => v.id === id) || null;

// Proveedor que corresponde a la voz elegida: va primero; si falla, siguen los demás
function proveedorDeVoz(voice) {
  if (esElevenLabs(voice)) return 'elevenlabs';
  if (esEdge(voice)) return 'edge_tts';
  return null;
}

async function vocesElevenLabs({ pool, secret, fetch, language }) {
  const { rows } = await pool.query(`SELECT secret_enc FROM credentials WHERE provider_id = 'elevenlabs' AND enabled = true ORDER BY position ASC, id ASC`);
  if (!rows.length) return { voces: [], aviso: null };
  let error = '';
  for (const r of rows) {
    try {
      const key = decrypt(r.secret_enc, secret);
      const data = await callFetch({ fetch }, 'https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(15000) }, key);
      const voces = (data?.voices || []).map((v) => {
        const propia = (v.verified_languages || []).find((x) => String(x.language || '').startsWith(language) && x.preview_url);
        const url = propia?.preview_url || v.preview_url || '';
        const l = v.labels || {};
        return {
          id: `${PREFIJO}${v.voice_id}`,
          name: String(v.name || 'Voz').slice(0, 80),
          detail: [{ female: 'Mujer', male: 'Hombre' }[l.gender], propia || language === 'en' ? '' : 'muestra en su idioma original'].filter(Boolean).join(' · '),
          provider: 'elevenlabs',
          sample: /^https:\/\//.test(url) ? url : null,
        };
      });
      return { voces, aviso: null };
    } catch (err) { error = err?.message || 'sin respuesta'; }
  }
  const permiso = /missing_permissions|permission/i.test(error);
  return { voces: [], aviso: permiso ? 'Tu clave de ElevenLabs no tiene permiso para ver las voces (Voices → Read).' : `No se pudieron cargar las voces de ElevenLabs: ${error}` };
}

async function listarVoces(opts) {
  const l = idioma(opts.language);
  const edge = l.voices.map((v) => ({ id: v.id, name: v.name, detail: v.gender || '', provider: 'edge_tts', sample: `/api/voices/sample?voice=${encodeURIComponent(v.id)}` }));
  const el = await vocesElevenLabs({ ...opts, language: l.code });
  return { voices: [...edge, ...el.voces], warning: el.aviso };
}

// Muestra de una voz de Edge; se guarda para no repetirla
const enCurso = new Map();
async function muestraEdge(id, { dataDir, synthesize }) {
  const v = vozEdge(id);
  if (!v) return null;
  const file = path.join(dataDir, 'muestras', `${v.id}.mp3`);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  if (!enCurso.has(id)) {
    enCurso.set(id, (async () => {
      const dir = path.join(dataDir, 'muestras', `tmp-${v.id}`);
      try {
        await fs.promises.mkdir(dir, { recursive: true });
        await synthesize(FRASES[v.language] || FRASES.es, v.id, path.join(dir, 'voz.mp3'));
        await fs.promises.rename(path.join(dir, 'voz.mp3'), file);
      } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
    })().finally(() => enCurso.delete(id)));
  }
  await enCurso.get(id);
  return file;
}

module.exports = { listarVoces, muestraEdge, proveedorDeVoz, esElevenLabs, esEdge, PREFIJO };
