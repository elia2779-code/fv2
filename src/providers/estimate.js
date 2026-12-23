const { ProviderError } = require('../errors');
const { estimateWords, logSafe } = require('./common');

module.exports = {
  id: 'estimate',
  name: 'Estimaci\u00f3n por duraci\u00f3n',
  steps: ['captions'],
  needsKey: false,
  signupUrl: '',
  help: 'No necesita clave. Reparte los tiempos de las palabras proporcionalmente a su longitud sobre la duraci\u00f3n del audio.',
  options: [],
  async test(_cred, ctx) {
    logSafe(ctx, 'Estimaci\u00f3n de subt\u00edtulos disponible sin clave.');
    return { ok: true, message: 'Estimaci\u00f3n lista (sin clave).' };
  },
  async run(step, input, _cred, ctx) {
    if (step !== 'captions') throw new ProviderError(`estimate no implementa el paso ${step}`);
    const text = String(input.text || '').trim();
    const duration = Number(input.audio?.duration || input.duration);
    logSafe(ctx, 'Calculando tiempos de subt\u00edtulos por estimaci\u00f3n');
    const words = estimateWords(text, duration);
    return { words };
  },
};
