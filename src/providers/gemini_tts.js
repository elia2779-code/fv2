const gemini = require('./gemini');
const { ProviderError } = require('../errors');

module.exports = {
  id: 'gemini_tts',
  name: 'Gemini (voz)',
  steps: ['voice'],
  needsKey: true,
  keyFrom: 'gemini',
  signupUrl: gemini.signupUrl,
  help: 'Usa la clave gratis de Google AI Studio. Convierte el texto en audio PCM y lo guarda como WAV.',
  options: [],
  test: (cred, ctx) => gemini.test({ ...cred, options: {} }, ctx),
  async run(step, input, cred, ctx) {
    if (step !== 'voice') throw new ProviderError('Este proveedor solo genera voz');
    return gemini.run('voice', input, cred, ctx);
  },
};
