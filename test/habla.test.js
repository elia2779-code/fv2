const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { prepararVoz, tiemposDelGuion, corregirCifras, enLetras } = require('../src/habla');
const { alargarPausas } = require('../src/pausas');
const { buildBeats, buildTimeline, sanitizeStoryboard } = require('../src/motor/plan');

const FF = process.env.FFMPEG_PATH || require('@ffmpeg-installer/ffmpeg').path;
const di = (t) => prepararVoz(t).texto;

test('los años y las cifras se dicen con palabras', () => {
  for (const [a, b] of [
    ['despegó en 1986.', 'despegó en mil novecientos ochenta y seis.'],
    ['el 21 de julio de 2011.', 'el veintiuno de julio de dos mil once.'],
    ['En 2003 Columbia se desintegró', 'En dos mil tres, Columbia se desintegró'],
    ['En 2010 y 2011 hubo', 'En dos mil diez y dos mil once hubo'],
    ['solo 4\u20115 al año', 'solo cuatro o cinco al año'],
    ['entre 1981-2011', 'entre mil novecientos ochenta y uno y dos mil once'],
    ['Atlantis STS\u2011135, aterrizó', 'Atlantis STS ciento treinta y cinco, aterrizó'],
    ['costó $15 millones.', 'costó quince millones de dólares.'],
    ['$196.5 mil millones en total', 'ciento noventa y seis punto cinco mil millones de dólares en total'],
    ['$15 millones de dólares', 'quince millones de dólares'],
    ['200 mil personas y 21 años', 'doscientas mil personas y veintiún años'],
    ['45% a 28.000 km/h', 'cuarenta y cinco por ciento a veintiocho mil kilómetros por hora'],
    ['1\u202f500 metros', 'mil quinientos metros'],
    ['el 1 de mayo', 'el primero de mayo'],
    ['a las 10:30 en EE. UU.', 'a las 10:30 en EE. UU.'],
  ]) assert.equal(di(a), b);
  assert.equal(enLetras(1000000), 'un millón');
  assert.equal(enLetras(121021), 'ciento veintiún mil veintiuno');
  assert.equal(prepararVoz('In 1986, 4\u20115 times', 'en').texto, 'In 1986, 4-5 times');
});

test('los subtítulos conservan las cifras del guion con el tiempo de lo que se dijo', () => {
  const { texto, partes } = prepararVoz('Pasó en 1986, sí.');
  const words = texto.split(' ').map((w, i) => ({ w, start: i, end: i + 0.9 }));
  const r = tiemposDelGuion(partes, words, 10);
  assert.deepEqual(r.map((x) => x.w), ['Pasó', 'en', '1986,', 'sí.']);
  assert.deepEqual([r[2].start, r[2].end, r[3].start], [2, 6.9, 7]);
  const script = { hook: 'Pasó en 1986, sí.', scenes: [], cta: 'Vuelo STS\u2011135.' };
  assert.equal(buildBeats(script)[1].text, 'Vuelo STS-135.');
  const tl = buildTimeline({ script, storyboard: sanitizeStoryboard(null, script), words: r, duration: 10 });
  assert.equal(tl.scenes[0].palabras[2].s, 2);
});

test('corregirCifras recupera el decimal que perdió la IA y no toca lo demás', () => {
  const f = '- Total: $196.5\u202fmil\u202fmillones\n- $1.5 mil millones por misión, $1.2 mil millones de operación\n- 135 misiones, 30 años';
  assert.equal(corregirCifras('costó $1965 millones', f), 'costó $196.5 mil millones');
  assert.equal(corregirCifras('cerca de $15 millones.', f), 'cerca de $1.5 mil millones.');
  for (const s of ['12 personas en 135 misiones y 30 años', 'costó $1.5 mil millones', '$77 millones', 'en 1986']) assert.equal(corregirCifras(s, f), s);
  assert.equal(corregirCifras('$15 millones', ''), '$15 millones');
});

test('alargarPausas da a la coma su pausa y mueve los tiempos', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-pausa-')); const f = path.join(dir, 'v.mp3');
  try {
    assert.equal(spawnSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=300:duration=2', '-ar', '24000', f]).status, 0);
    const words = [{ w: 'uno', start: 0.1, end: 0.6 }, { w: 'dos', start: 0.8, end: 1.2 }, { w: 'tres', start: 1.21, end: 1.8 }];
    const r = await alargarPausas(f, 'uno, dos tres.', words);
    assert.ok(Math.abs(r[1].start - 1.05) < 1e-6 && Math.abs(r[2].end - 2.05) < 1e-6 && r[0].end === 0.6);
    const info = spawnSync(FF, ['-hide_banner', '-i', f]).stderr.toString().match(/Duration: 00:00:(\d+\.\d+)/);
    assert.ok(Number(info[1]) > 2.2 && Number(info[1]) < 2.45, info[1]);
    assert.deepEqual(fs.readdirSync(dir), ['v.mp3']);
    // Una coma sin hueco real no se corta
    assert.equal(await alargarPausas(f, 'uno dos, tres.', r), r);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
