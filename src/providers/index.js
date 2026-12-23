const gemini = require('./gemini');
const geminiImage = require('./gemini_image');
const geminiTts = require('./gemini_tts');
const groq = require('./groq');
const groqWhisper = require('./groq_whisper');
const openrouter = require('./openrouter');
const pexels = require('./pexels');
const pixabay = require('./pixabay');
const pollinations = require('./pollinations');
const elevenlabs = require('./elevenlabs');
const edgeTts = require('./edge_tts');
const estimate = require('./estimate');
const wikipedia = require('./wikipedia');
const shotstack = require('./shotstack');
const json2video = require('./json2video');
const creatomate = require('./creatomate');

const LIST = [
  gemini,
  groq,
  openrouter,
  pexels,
  pixabay,
  pollinations,
  geminiImage,
  elevenlabs,
  geminiTts,
  edgeTts,
  groqWhisper,
  estimate,
  wikipedia,
  shotstack,
  json2video,
  creatomate,
];

const BY_ID = new Map(LIST.map((p) => [p.id, p]));

function getProvider(id) {
  return BY_ID.get(id) || null;
}

function listProviders() {
  return LIST;
}

module.exports = {
  PROVIDERS: LIST,
  getProvider,
  listProviders,
};
