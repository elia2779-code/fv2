const STEPS = [
  { key: 'research', name: 'Investigaci\u00f3n', description: 'Busca en internet datos reales y actuales sobre el tema, con sus fuentes.', optional: false },
  { key: 'script', name: 'Guion', description: 'Escribe el guion, el t\u00edtulo, la descripci\u00f3n y los hashtags con los datos encontrados.', optional: false },
  { key: 'visuals', name: 'Escenas', description: 'Decide cómo se anima cada parte y dibuja las ilustraciones propias del tema.', optional: false },
  { key: 'voice', name: 'Voz', description: 'Genera la narraci\u00f3n en un \u00fanico audio.', optional: false },
  { key: 'captions', name: 'Subt\u00edtulos', description: 'Calcula el tiempo de cada palabra.', optional: false },
  { key: 'render', name: 'Animaci\u00f3n', description: 'Dibuja el video vertical 1080\u00d71920 en tu servidor, con voz, m\u00fasica y subt\u00edtulos.', optional: false },
  { key: 'review', name: 'Revisi\u00f3n', description: 'Espera tu aprobaci\u00f3n antes de publicar.', optional: false },
  { key: 'publish', name: 'Publicar', description: 'Crea la publicaci\u00f3n en la cola de Buffer.', optional: false },
];

const SECTIONS = [
  { key: 'research', name: 'Investigaci\u00f3n en internet' },
  { key: 'script', name: 'Guion' },
  { key: 'storyboard', name: 'Escenas animadas' },
  { key: 'illustration', name: 'Ilustraciones' },
  { key: 'voice', name: 'Voz' },
  { key: 'captions', name: 'Subt\u00edtulos' },
];

const LANGUAGES = [
  {
    code: 'es', name: 'Espa\u00f1ol',
    voices: [
      { id: 'es-MX-DaliaNeural', name: 'Dalia (México)', gender: 'Mujer' },
      { id: 'es-MX-JorgeNeural', name: 'Jorge (México)', gender: 'Hombre' },
      { id: 'es-US-PalomaNeural', name: 'Paloma (EE. UU.)', gender: 'Mujer' },
      { id: 'es-US-AlonsoNeural', name: 'Alonso (EE. UU.)', gender: 'Hombre' },
      { id: 'es-CO-SalomeNeural', name: 'Salomé (Colombia)', gender: 'Mujer' },
      { id: 'es-CO-GonzaloNeural', name: 'Gonzalo (Colombia)', gender: 'Hombre' },
      { id: 'es-AR-ElenaNeural', name: 'Elena (Argentina)', gender: 'Mujer' },
      { id: 'es-AR-TomasNeural', name: 'Tomás (Argentina)', gender: 'Hombre' },
      { id: 'es-VE-PaolaNeural', name: 'Paola (Venezuela)', gender: 'Mujer' },
      { id: 'es-VE-SebastianNeural', name: 'Sebastián (Venezuela)', gender: 'Hombre' },
      { id: 'es-DO-RamonaNeural', name: 'Ramona (Rep. Dominicana)', gender: 'Mujer' },
      { id: 'es-DO-EmilioNeural', name: 'Emilio (Rep. Dominicana)', gender: 'Hombre' },
      { id: 'es-PR-KarinaNeural', name: 'Karina (Puerto Rico)', gender: 'Mujer' },
      { id: 'es-PR-VictorNeural', name: 'Víctor (Puerto Rico)', gender: 'Hombre' },
      { id: 'es-CU-BelkysNeural', name: 'Belkys (Cuba)', gender: 'Mujer' },
      { id: 'es-CU-ManuelNeural', name: 'Manuel (Cuba)', gender: 'Hombre' },
      { id: 'es-CL-CatalinaNeural', name: 'Catalina (Chile)', gender: 'Mujer' },
      { id: 'es-CL-LorenzoNeural', name: 'Lorenzo (Chile)', gender: 'Hombre' },
      { id: 'es-PE-CamilaNeural', name: 'Camila (Perú)', gender: 'Mujer' },
      { id: 'es-PE-AlexNeural', name: 'Alex (Perú)', gender: 'Hombre' },
      { id: 'es-ES-ElviraNeural', name: 'Elvira (España)', gender: 'Mujer' },
      { id: 'es-ES-AlvaroNeural', name: 'Álvaro (España)', gender: 'Hombre' },
      { id: 'es-ES-XimenaNeural', name: 'Ximena (España)', gender: 'Mujer' },
    ],
  },
  {
    code: 'en', name: 'English',
    voices: [
      { id: 'en-US-AriaNeural', name: 'Aria (US)', gender: 'Mujer' },
      { id: 'en-US-GuyNeural', name: 'Guy (US)', gender: 'Hombre' },
      { id: 'en-GB-SoniaNeural', name: 'Sonia (UK)', gender: 'Mujer' },
    ],
  },
  {
    code: 'pt', name: 'Portugu\u00eas',
    voices: [
      { id: 'pt-BR-FranciscaNeural', name: 'Francisca (Brasil)', gender: 'Mujer' },
      { id: 'pt-PT-RaquelNeural', name: 'Raquel (Portugal)', gender: 'Mujer' },
    ],
  },
  {
    code: 'fr', name: 'Fran\u00e7ais',
    voices: [
      { id: 'fr-FR-DeniseNeural', name: 'Denise', gender: 'Mujer' },
      { id: 'fr-FR-HenriNeural', name: 'Henri', gender: 'Hombre' },
    ],
  },
  {
    code: 'de', name: 'Deutsch',
    voices: [
      { id: 'de-DE-KatjaNeural', name: 'Katja', gender: 'Mujer' },
      { id: 'de-DE-ConradNeural', name: 'Conrad', gender: 'Hombre' },
    ],
  },
  {
    code: 'it', name: 'Italiano',
    voices: [
      { id: 'it-IT-ElsaNeural', name: 'Elsa', gender: 'Mujer' },
      { id: 'it-IT-DiegoNeural', name: 'Diego', gender: 'Hombre' },
    ],
  },
];

const DEFAULT_EDGE_VOICE = {
  es: 'es-ES-ElviraNeural',
  en: 'en-US-AriaNeural',
  pt: 'pt-BR-FranciscaNeural',
  fr: 'fr-FR-DeniseNeural',
  de: 'de-DE-KatjaNeural',
  it: 'it-IT-ElsaNeural',
};

const DEFAULT_STEP_PROVIDERS = {
  research: ['gemini', 'groq', 'wikipedia'],
  script: ['gemini', 'groq', 'openrouter'],
  storyboard: ['gemini', 'groq', 'openrouter'],
  illustration: ['gemini', 'groq', 'openrouter'],
  voice: ['elevenlabs', 'gemini_tts', 'edge_tts'],
  captions: ['groq_whisper', 'estimate'],
};

const KEYLESS_PROVIDERS = ['edge_tts', 'estimate', 'wikipedia'];

const STEP_ORDER = STEPS.map((s) => s.key);

function edgeVoice(language, chosen) {
  // Una voz de ElevenLabs no sirve para Edge
  if (chosen && String(chosen).trim() && !String(chosen).startsWith('elevenlabs:')) return String(chosen).trim();
  return DEFAULT_EDGE_VOICE[language] || DEFAULT_EDGE_VOICE.es;
}

module.exports = {
  STEPS,
  SECTIONS,
  LANGUAGES,
  DEFAULT_EDGE_VOICE,
  DEFAULT_STEP_PROVIDERS,
  KEYLESS_PROVIDERS,
  STEP_ORDER,
  edgeVoice,
};
