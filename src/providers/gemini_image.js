const gemini = require('./gemini');
const { ProviderError } = require('../errors');

module.exports = {
  id: 'gemini_image',
  name: 'Gemini (imagen)',
  steps: ['image'],
  needsKey: true,
  keyFrom: 'gemini',
  signupUrl: gemini.signupUrl,
  help: 'Usa la misma clave gratis de Google AI Studio. Modelo de imagen gemini-2.5-flash-image, solo como respaldo si no hay clip.',
  options: [],
  test: (cred, ctx) => gemini.test({ ...cred, options: {} }, ctx),
  async run(step, input, cred, ctx) {
    if (step !== 'image') throw new ProviderError('Este proveedor solo genera im\u00e1genes');
    const out = await gemini.run('image', input, cred, ctx);
    return { ...out, provider: 'gemini_image' };
  },
};
