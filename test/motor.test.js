const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sanitizeStoryboard, buildTimeline, alignWords, parseNumeros, buildBeats } = require('../src/motor/plan');
const { buscarObjeto, nombreObjeto, archivoObjeto } = require('../src/motor/objetos');
const { renderVideo } = require('../src/motor');
const { pcmToWav } = require('../src/providers/common');
const { normalizePublicUrl } = require('../src/pipeline');

const script = {
  hook: '¿Sabías que un rayo calienta más que el Sol?',
  scenes: [
    { text: 'La lava ronda los 1200 grados, el Sol 5500 y un rayo 30 mil.', keywords: ['volcano'] },
    { text: 'Es más de 5 veces.', keywords: ['fire'] },
  ],
  cta: 'Sígueme para más.',
};

test('parseNumeros entiende miles, decimales y multiplicadores', () => {
  assert.ok(parseNumeros('30 mil').includes(30000));
  assert.ok(parseNumeros('$500,000').includes(500000));
  assert.ok(parseNumeros('1.200 grados').includes(1200));
  assert.ok(parseNumeros('2,5 millones de sacos').includes(2500000));
  assert.ok(parseNumeros('Año 2020').includes(2020));
});

test('normalizePublicUrl añade https:// cuando falta', () => {
  assert.equal(normalizePublicUrl('videos.midominio.com/'), 'https://videos.midominio.com');
  assert.equal(normalizePublicUrl('http://192.168.1.2:80'), 'http://192.168.1.2:80');
  assert.equal(normalizePublicUrl(''), '');
});

test('buscarObjeto encuentra un dibujo que existe en disco', () => {
  for (const [q, n] of [['lightning', 'high voltage'], ['rocket launch', 'rocket'], ['smartphone', 'mobile phone'], ['trophies', 'trophy'], ['old television', 'television']]) {
    const id = buscarObjeto(q);
    assert.equal(nombreObjeto(id), n);
    assert.ok(fs.existsSync(archivoObjeto(id)));
  }
  assert.equal(buscarObjeto(''), null);
});

test('sanitizeStoryboard descarta cifras inventadas y siempre devuelve una escena por tramo', () => {
  const ok = { tipo: 'grafica', unidad: '°C', puntos: [{ nombre: 'Lava', valor: 1200 }, { nombre: 'Sol', valor: '5.500' }, { nombre: 'Rayo', valor: 30000 }] };
  const a = sanitizeStoryboard({ paleta: 'rojo', fondo: 'tormenta', protagonista: 'lightning', escenas: [{ tipo: 'titulo', objeto: 'sun' }, ok] }, script);
  assert.equal(a.escenas.length, 4);
  assert.equal(a.escenas[1].tipo, 'grafica');
  assert.deepEqual(a.escenas[1].puntos.map((p) => p.valor), [1200, 5500, 30000]);
  const mala = { ...ok, puntos: [{ nombre: 'Lava', valor: 1200 }, { nombre: 'Marte', valor: 777 }] };
  assert.equal(sanitizeStoryboard({ escenas: [null, mala] }, script).escenas[1].tipo, 'titulo');
  for (const raro of [null, 'x', [], { escenas: 'no' }, { escenas: [1, { tipo: 'nada' }, { tipo: 'lista', items: [null] }, { tipo: 'comparacion' }] }]) {
    const s = sanitizeStoryboard(raro, script);
    assert.equal(s.escenas.length, 4);
    assert.ok(s.escenas.every((e) => e.objeto));
  }
});

test('alignWords conserva el texto del guion y usa los tiempos de la voz aunque falten palabras', () => {
  const t = alignWords(['Hola,', 'mundo', 'nuevo', 'hoy.'], [{ w: 'hola', start: 0.2, end: 0.6 }, { w: 'hoy', start: 2, end: 2.4 }], 3);
  assert.deepEqual(t[0], { s: 0.2, e: 0.6 });
  assert.deepEqual(t[3], { s: 2, e: 2.4 });
  assert.ok(t[1].s >= 0.6 && t[2].e <= 2 && t[1].s < t[2].s);
});

test('buildTimeline: escenas seguidas, sin huecos, y elementos dentro de su escena', () => {
  const storyboard = sanitizeStoryboard({ escenas: [null, { tipo: 'grafica', puntos: [{ nombre: 'Lava', valor: 1200 }, { nombre: 'Sol', valor: 5500 }, { nombre: 'Rayo', valor: 30000 }] }] }, script);
  const { scenes, chunks, total } = buildTimeline({ script, storyboard, words: [], duration: 12 });
  assert.equal(scenes[0].start, 0);
  scenes.forEach((s, i) => { if (i) assert.equal(s.start, scenes[i - 1].end); assert.ok(s.end > s.start); s.cues.forEach((c) => assert.ok(c >= s.start && c < s.end)); });
  assert.equal(scenes.at(-1).end, total);
  assert.equal(chunks.flatMap((c) => c.palabras).map((p) => p.w).join(' '), buildBeats(script).map((b) => b.text).join(' '));
});

// Prueba real: dibuja y codifica un video corto. Si el servidor no puede, la versión nueva no se publica.
test('renderVideo crea un MP4 1080x1920 con sonido', { timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-motor-'));
  try {
    const sr = 24000; const pcm = Buffer.alloc(sr * 2 * 2);
    for (let i = 0; i < sr * 2; i += 1) pcm.writeInt16LE(Math.round(Math.sin(i / 20) * 6000), i * 2);
    const voiceFile = path.join(dir, 'voz.wav'); fs.writeFileSync(voiceFile, pcmToWav(pcm, sr));
    const corto = { hook: 'Un rayo llega a 30 mil grados', scenes: [], cta: 'Sígueme' };
    const storyboard = sanitizeStoryboard({ paleta: 'azul', fondo: 'tormenta', escenas: [{ tipo: 'dato', objeto: 'lightning', valor: '30 mil °C', texto: 'un rayo' }, { tipo: 'frase', texto: 'Sígueme' }] }, corto);
    const outFile = path.join(dir, 'v', '1.mp4'); const avances = [];
    const r = await renderVideo({ script: corto, storyboard, words: [], voiceFile, duration: 2, language: 'es', outFile }, (p) => avances.push(p));
    assert.ok(r.duration > 3 && r.duration < 3.6);
    assert.ok(avances.length > 3);
    const info = spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-hide_banner', '-i', outFile]).stderr.toString();
    assert.match(info, /Video: h264.*1080x1920/);
    assert.match(info, /Audio: aac/);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'v')), ['1.mp4']);
    await assert.rejects(renderVideo({ script: corto, storyboard, words: [], voiceFile: path.join(dir, 'no.wav'), duration: 2, language: 'es', outFile }), /audio de la voz/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
