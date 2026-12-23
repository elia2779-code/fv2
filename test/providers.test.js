const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const gemini = require('../src/providers/gemini');
const geminiImage = require('../src/providers/gemini_image');
const geminiTts = require('../src/providers/gemini_tts');
const groq = require('../src/providers/groq');
const groqWhisper = require('../src/providers/groq_whisper');
const openrouter = require('../src/providers/openrouter');
const pexels = require('../src/providers/pexels');
const pixabay = require('../src/providers/pixabay');
const pollinations = require('../src/providers/pollinations');
const elevenlabs = require('../src/providers/elevenlabs');
const edgeTts = require('../src/providers/edge_tts');
const estimate = require('../src/providers/estimate');
const shotstack = require('../src/providers/shotstack');
const json2video = require('../src/providers/json2video');
const creatomate = require('../src/providers/creatomate');

function mockRes(body, { status = 200, headers = {} } = {}) {
  const text = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: async () => (Buffer.isBuffer(text) ? text.toString('utf8') : text),
    arrayBuffer: async () => (Buffer.isBuffer(text) ? text : Buffer.from(text)),
    body: null,
  };
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fv-prov-'));
}

function makeCtx(dir, fetchImpl, extra = {}) {
  const logs = [];
  return {
    ctx: {
      fetch: fetchImpl,
      dataDir: dir,
      videoId: 42,
      signUrl: (rel) => `https://videos.test/pub/${rel}?exp=9999999999&sig=ok`,
      log: (m) => logs.push(String(m)),
      pollIntervalMs: 0,
      ...extra,
    },
    logs,
  };
}

test('gemini script parsea JSON envuelto en bloque markdown y no filtra clave en logs', async () => {
  const dir = makeTempDir();
  let seenUrl = '';
  const { ctx, logs } = makeCtx(dir, async (url) => {
    seenUrl = url;
    return mockRes({
      candidates: [{
        content: {
          parts: [{
            text: '```json\n{"hook":"¿Sabías esto?","scenes":[{"text":"Escena uno.","keywords":["space","stars"]}],"cta":"Sígueme","title":"Espacio","description":"Desc","hashtags":["#espacio"]}\n```',
          }],
        },
      }],
    });
  });
  try {
    const out = await gemini.run('script', { topic: 'espacio', language: 'es', duration: 30 }, { id: 1, label: 'G1', secret: 'gem-secret-xyz', options: {} }, ctx);
    assert.ok(seenUrl.includes('key=gem-secret-xyz'));
    assert.equal(out.hook, '¿Sabías esto?');
    assert.equal(out.scenes.length, 1);
    assert.deepEqual(out.scenes[0].keywords, ['space', 'stars']);
    assert.equal(out.cta, 'Sígueme');
    assert.equal(out.title, 'Espacio');
    assert.deepEqual(out.hashtags, ['#espacio']);
    assert.ok(logs.every((l) => !l.includes('gem-secret-xyz')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('gemini_tts envuelve PCM en WAV con cabecera RIFF/WAVE válida', async () => {
  const dir = makeTempDir();
  const pcm = Buffer.alloc(24000 * 2); // 1 segundo mono 16-bit 24kHz
  const { ctx, logs } = makeCtx(dir, async () => mockRes({
    candidates: [{
      content: {
        parts: [{
          inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') },
        }],
      },
    }],
  }));
  try {
    const out = await geminiTts.run('voice', { videoId: 42, text: 'Hola mundo' }, { id: 1, label: 'GTTS', secret: 'tts-secret-1', options: {} }, ctx);
    assert.equal(out.file, 'media/42/voice.wav');
    assert.equal(out.duration, 1);
    assert.ok(out.url.includes('/pub/media/42/voice.wav'));
    const wav = fs.readFileSync(path.join(dir, out.file));
    assert.equal(wav.slice(0, 4).toString('ascii'), 'RIFF');
    assert.equal(wav.slice(8, 12).toString('ascii'), 'WAVE');
    assert.equal(wav.readUInt32LE(24), 24000);
    assert.equal(wav.length, 44 + pcm.length);
    assert.ok(logs.every((l) => !l.includes('tts-secret-1')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('gemini_image guarda imagen y devuelve URL firmada; test no usa el modelo de imagen', async () => {
  const dir = makeTempDir();
  let testUrl = '';
  const { ctx } = makeCtx(dir, async (url) => {
    testUrl = url;
    return mockRes({
      candidates: [{
        content: {
          parts: [{ inlineData: { mimeType: 'image/png', data: Buffer.from('PNGDATA').toString('base64') } }],
        },
      }],
    });
  });
  try {
    await geminiImage.test({ id: 1, label: 'GI', secret: 'img-secret', options: { model: 'gemini-2.5-flash-image' } }, ctx);
    assert.ok(testUrl.includes('gemini-2.5-flash:generateContent'));
    assert.ok(!testUrl.includes('gemini-2.5-flash-image'));

    const out = await geminiImage.run('image', { videoId: 42, scene: { index: 2, keywords: ['sunset'] } }, { id: 1, label: 'GI', secret: 'img-secret', options: {} }, ctx);
    assert.equal(out.type, 'image');
    assert.equal(out.provider, 'gemini_image');
    assert.equal(out.file, 'media/42/scene-2.png');
    assert.ok(out.url.includes('scene-2.png'));
    assert.equal(fs.readFileSync(path.join(dir, out.file)).toString(), 'PNGDATA');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('groq y openrouter envían Bearer token y parsean JSON', async () => {
  const dir = makeTempDir();
  const seen = [];
  const { ctx, logs } = makeCtx(dir, async (url, opts) => {
    seen.push({ url, auth: opts.headers.Authorization });
    return mockRes({
      choices: [{ message: { content: JSON.stringify({ hook: 'H', scenes: [{ text: 'T', keywords: ['ocean'] }], cta: 'C', title: 'Tit', description: 'D', hashtags: ['#a'] }) } }],
    });
  });
  try {
    const g = await groq.run('script', { topic: 'mar', duration: 30 }, { id: 1, label: 'GR', secret: 'grq-key', options: {} }, ctx);
    const o = await openrouter.run('script', { topic: 'mar', duration: 30 }, { id: 2, label: 'OR', secret: 'or-key', options: {} }, ctx);
    assert.equal(seen[0].auth, 'Bearer grq-key');
    assert.equal(seen[1].auth, 'Bearer or-key');
    assert.equal(g.title, 'Tit');
    assert.equal(o.scenes.length, 1);
    assert.ok(logs.every((l) => !l.includes('grq-key') && !l.includes('or-key')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pexels elige mp4 vertical más cercano a 1920 y evita repetir clips', async () => {
  const dir = makeTempDir();
  let authHeader = '';
  const payload = {
    videos: [
      {
        user: { name: 'Ana' },
        video_files: [
          { file_type: 'video/mp4', width: 1920, height: 1080, link: 'https://cdn.test/land.mp4' },
          { file_type: 'video/mp4', width: 720, height: 1280, link: 'https://cdn.test/hd720.mp4' },
          { file_type: 'video/mp4', width: 1080, height: 1920, link: 'https://cdn.test/fullhd.mp4' },
        ],
      },
      {
        user: { name: 'Luis' },
        video_files: [
          { file_type: 'video/mp4', width: 720, height: 1280, link: 'https://cdn.test/second.mp4' },
        ],
      },
    ],
  };
  const { ctx } = makeCtx(dir, async (_url, opts) => {
    authHeader = opts.headers.Authorization;
    return mockRes(payload);
  });
  try {
    const first = await pexels.run('visuals', { scene: { index: 0, keywords: ['city'] }, usedUrls: [] }, { id: 1, secret: 'px-key', options: {} }, ctx);
    assert.equal(authHeader, 'px-key');
    assert.equal(first.url, 'https://cdn.test/fullhd.mp4');
    assert.equal(first.type, 'video');
    assert.equal(first.provider, 'pexels');

    const second = await pexels.run('visuals', { scene: { index: 1, keywords: ['city'] }, usedUrls: [first.url] }, { id: 1, secret: 'px-key', options: {} }, ctx);
    assert.equal(second.url, 'https://cdn.test/second.mp4');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pixabay elige clip vertical y pollinations genera URL 1080x1920', async () => {
  const dir = makeTempDir();
  const { ctx } = makeCtx(dir, async () => mockRes({
    hits: [{
      user: 'Carlos',
      videos: {
        large: { width: 1080, height: 1920, url: 'https://pix.test/big.mp4' },
        medium: { width: 640, height: 360, url: 'https://pix.test/med.mp4' },
      },
    }],
  }));
  try {
    const px = await pixabay.run('visuals', { scene: { index: 0, keywords: ['forest'] } }, { id: 1, secret: 'pb-key', options: {} }, ctx);
    assert.equal(px.url, 'https://pix.test/big.mp4');
    assert.equal(px.provider, 'pixabay');

    const pol = await pollinations.run('image', { videoId: 42, scene: { index: 1, keywords: ['neon city'] } }, { id: 0, secret: '', options: {} }, ctx);
    assert.equal(pol.type, 'image');
    assert.ok(pol.url.includes('width=1080&height=1920'));
    assert.ok(pol.url.includes('neon%20city'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('elevenlabs convierte alignment de caracteres a palabras y guarda mp3', async () => {
  const dir = makeTempDir();
  let seenKey = '';
  const { ctx } = makeCtx(dir, async (_url, opts) => {
    seenKey = opts.headers['xi-api-key'];
    return mockRes({
      audio_base64: Buffer.from('MP3DATA').toString('base64'),
      alignment: {
        characters: ['H', 'o', 'l', 'a', ' ', 'S', 'o', 'l'],
        character_start_times_seconds: [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
        character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.9],
      },
    });
  });
  try {
    const out = await elevenlabs.run('voice', { videoId: 42, text: 'Hola Sol' }, { id: 1, secret: 'el-key', options: {} }, ctx);
    assert.equal(seenKey, 'el-key');
    assert.equal(out.file, 'media/42/voice.mp3');
    assert.deepEqual(out.words, [
      { w: 'Hola', start: 0, end: 0.4 },
      { w: 'Sol', start: 0.5, end: 0.9 },
    ]);
    assert.equal(out.duration, 0.9);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('edge_tts usa el sintetizador inyectado y devuelve duración y palabras', async () => {
  const dir = makeTempDir();
  const { ctx } = makeCtx(dir, async () => mockRes({}), {
    edgeSynthesize: async (_text, voice, outPath) => {
      assert.equal(voice, 'es-ES-AlvaroNeural');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, 'FAKE_MP3');
      return { words: [{ w: 'Hola', start: 0, end: 0.5 }] };
    },
  });
  try {
    const out = await edgeTts.run('voice', { videoId: 42, text: 'Hola', language: 'es', voice: 'es-ES-AlvaroNeural' }, { id: 0, secret: '', options: {} }, ctx);
    assert.equal(out.file, 'media/42/voice.mp3');
    assert.equal(out.duration, 0.9); // última palabra (0.5 s) + 0.4 s de margen
    assert.equal(out.words.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('groq_whisper envía multipart y devuelve words; estimate produce tiempos monótonos que acaban en duration', async () => {
  const dir = makeTempDir();
  fs.mkdirSync(path.join(dir, 'media', '42'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'media', '42', 'voice.mp3'), 'AUDIOBYTES');

  let seenAuth = '';
  let seenForm = null;
  const { ctx } = makeCtx(dir, async (_url, opts) => {
    seenAuth = opts.headers.Authorization;
    seenForm = opts.body;
    return mockRes({
      words: [
        { word: 'Uno', start: 0.1, end: 0.4 },
        { word: 'dos', start: 0.45, end: 0.8 },
      ],
    });
  });
  try {
    const wOut = await groqWhisper.run('captions', { language: 'es', audio: { file: 'media/42/voice.mp3' } }, { id: 1, secret: 'gw-key', options: {} }, ctx);
    assert.equal(seenAuth, 'Bearer gw-key');
    assert.ok(seenForm instanceof FormData);
    assert.equal(seenForm.get('model'), 'whisper-large-v3-turbo');
    assert.deepEqual(wOut.words, [
      { w: 'Uno', start: 0.1, end: 0.4 },
      { w: 'dos', start: 0.45, end: 0.8 },
    ]);

    const eOut = await estimate.run('captions', { text: 'Hola mundo extraordinario hoy', audio: { duration: 10 } }, { id: 0, secret: '', options: {} }, ctx);
    assert.equal(eOut.words.length, 4);
    assert.equal(eOut.words[0].start, 0);
    for (let i = 0; i < eOut.words.length; i += 1) {
      assert.ok(eOut.words[i].end > eOut.words[i].start);
      if (i > 0) assert.ok(Math.abs(eOut.words[i].start - eOut.words[i - 1].end) < 1e-9);
    }
    assert.ok(Math.abs(eOut.words[eOut.words.length - 1].end - 10) < 1e-9);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('proveedores de render construyen timeline 1080x1920 con audio y subtítulos, sondean y descargan MP4', async () => {
  const cases = [
    {
      name: 'shotstack',
      mod: shotstack,
      options: { env: 'stage' },
      checkBody: (b) => {
        assert.equal(b.output.size.width, 1080);
        assert.equal(b.output.size.height, 1920);
        assert.equal(b.timeline.soundtrack.src, 'https://videos.test/pub/voice.mp3');
        assert.ok(b.timeline.tracks.length === 2);
      },
      checkAuth: (h) => assert.equal(h['x-api-key'], 'r-key'),
      createRes: { response: { id: 'ss-1' } },
      poll1: { response: { status: 'rendering' } },
      poll2: { response: { status: 'done', url: 'https://cdn.render/final.mp4' } },
    },
    {
      name: 'json2video',
      mod: json2video,
      checkBody: (b) => {
        assert.equal(b.width, 1080);
        assert.equal(b.height, 1920);
        assert.ok(b.elements.some((e) => e.type === 'audio'));
        assert.ok(b.elements.some((e) => e.type === 'text'));
      },
      checkAuth: (h) => assert.equal(h['x-api-key'], 'r-key'),
      createRes: { project: 'j2v-1' },
      poll1: { movie: { status: 'running' } },
      poll2: { movie: { status: 'done', url: 'https://cdn.render/final.mp4' } },
    },
    {
      name: 'creatomate',
      mod: creatomate,
      checkBody: (b) => {
        assert.equal(b.source.width, 1080);
        assert.equal(b.source.height, 1920);
        assert.ok(b.source.elements.some((e) => e.type === 'audio'));
        assert.ok(b.source.elements.some((e) => e.type === 'text'));
      },
      checkAuth: (h) => assert.equal(h.Authorization, 'Bearer r-key'),
      createRes: [{ id: 'cm-1' }],
      poll1: { status: 'planned' },
      poll2: { status: 'succeeded', url: 'https://cdn.render/final.mp4' },
    },
  ];

  for (const c of cases) {
    const dir = makeTempDir();
    let step = 0;
    const { ctx } = makeCtx(dir, async (url, opts = {}) => {
      if (url === 'https://cdn.render/final.mp4') {
        return mockRes(Buffer.from('MP4BYTES'));
      }
      step += 1;
      if (step === 1) {
        c.checkAuth(opts.headers);
        c.checkBody(JSON.parse(opts.body));
        return mockRes(c.createRes);
      }
      if (step === 2) return mockRes(c.poll1);
      return mockRes(c.poll2);
    });
    try {
      const out = await c.mod.run('render', {
        videoId: 42,
        audio: { url: 'https://videos.test/pub/voice.mp3', duration: 6 },
        scenes: [{ type: 'video', url: 'https://cdn.test/clip.mp4', text: 'Uno dos tres' }],
        words: [{ w: 'Uno', start: 0, end: 1 }, { w: 'dos', start: 1, end: 2 }],
      }, { id: 1, secret: 'r-key', options: c.options || {} }, ctx);
      assert.equal(out.provider, c.name);
      assert.equal(out.file, 'videos/42.mp4');
      assert.equal(out.remoteUrl, 'https://cdn.render/final.mp4');
      assert.equal(fs.readFileSync(path.join(dir, out.file)).toString(), 'MP4BYTES');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
