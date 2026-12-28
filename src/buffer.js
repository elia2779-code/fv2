// Cliente de la API de Buffer (GraphQL en https://api.buffer.com + subidas en https://uploads.buffer.com).
// Flujo para publicar un video (documentación oficial, dic. 2026):
//   1. account { organizations { id } } y channels(input:{organizationId}) para saber el servicio y la organización.
//   2. Subir el MP4 a Buffer (protocolo tus, una sola petición si pesa < 100 MB) -> id del asset.
//      Requiere que el token tenga los permisos assets:write y assets:read.
//   3. createPost con assets:[{ video:{ id } }] y los metadatos que exige cada red (reel, título de YouTube…).
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { describeNetworkError } = require('./providers/common');

const BUFFER_API = 'https://api.buffer.com';
const UPLOADS_API = 'https://uploads.buffer.com/uploads';

async function graphql(token, query, variables, fetchImpl = globalThis.fetch) {
  if (!token) throw new Error('Falta el token de Buffer en Ajustes.');
  let res;
  try {
    res = await fetchImpl(BUFFER_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (err) {
    throw new Error(describeNetworkError(err, BUFFER_API));
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Buffer devolvi\u00f3 una respuesta no v\u00e1lida (HTTP ${res.status}).`);
  }
  if (res.status === 401) {
    throw new Error('Buffer rechaz\u00f3 el token. Crea una clave nueva en Buffer \u2192 Settings \u2192 API y p\u00e9gala en Ajustes.');
  }
  if (!res.ok) {
    throw new Error(`Error de Buffer (HTTP ${res.status}): ${json?.errors?.[0]?.message || text.slice(0, 200)}`);
  }
  if (Array.isArray(json?.errors) && json.errors.length) {
    throw new Error(`Error de Buffer: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  return json?.data || {};
}

async function listChannels(token, fetchImpl = globalThis.fetch) {
  const orgData = await graphql(token, 'query { account { organizations { id name } } }', {}, fetchImpl);
  const orgs = orgData?.account?.organizations;
  if (!Array.isArray(orgs)) {
    throw new Error('La respuesta de Buffer no incluye organizaciones.');
  }
  const channels = [];
  for (const org of orgs) {
    const chData = await graphql(
      token,
      'query Channels($organizationId: OrganizationId!) { channels(input: { organizationId: $organizationId }) { id name displayName service avatar isQueuePaused } }',
      { organizationId: org.id },
      fetchImpl,
    );
    const list = Array.isArray(chData?.channels) ? chData.channels : [];
    for (const ch of list) {
      channels.push({
        id: ch.id,
        name: ch.displayName || ch.name,
        service: ch.service,
        avatar: ch.avatar || null,
        organizationId: org.id,
        isQueuePaused: Boolean(ch.isQueuePaused),
      });
    }
  }
  return channels;
}

function b64(value) {
  return Buffer.from(String(value), 'utf8').toString('base64');
}

// Sube el archivo a Buffer en una sola petición tus. Devuelve el asset ({ id, status, ... }).
async function uploadVideo({ token, organizationId, filePath, fetchImpl = globalThis.fetch }) {
  const stat = await fs.promises.stat(filePath);
  if (stat.size > 100 * 1024 * 1024) {
    throw new Error('El video pesa m\u00e1s de 100 MB; Buffer no lo acepta en una sola subida.');
  }
  const name = path.basename(filePath);
  let res;
  try {
    res = await fetchImpl(UPLOADS_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Tus-Resumable': '1.0.0',
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Length': String(stat.size),
        'Upload-Metadata': `filename ${b64(name)},organizationId ${b64(organizationId)}`,
      },
      body: Readable.toWeb(fs.createReadStream(filePath)),
      duplex: 'half',
    });
  } catch (err) {
    throw new Error(`No se pudo subir el video a Buffer: ${describeNetworkError(err, UPLOADS_API)}`);
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* sin JSON */ }
  if (res.status === 401) throw new Error('Buffer rechaz\u00f3 el token al subir el video.');
  if (res.status === 403) {
    const err = new Error('Tu clave de Buffer no tiene permiso para subir archivos. Crea una clave nueva en Buffer \u2192 Settings \u2192 API marcando los permisos assets:write y assets:read, y p\u00e9gala en Ajustes.');
    err.code = 'MISSING_SCOPE';
    throw err;
  }
  if (!res.ok || !json?.id) {
    throw new Error(`Buffer no acept\u00f3 la subida del video (HTTP ${res.status}): ${(json?.error || text || '').slice(0, 200)}`);
  }
  return json;
}

function cleanForYoutube(text) {
  return String(text || '').replace(/[<>]/g, '');
}

// Metadatos obligatorios según la red (ver "Post requirements by network" en la documentación de Buffer).
function metadataFor(service, { title }) {
  const s = String(service || '').toLowerCase();
  if (s === 'instagram') return { instagram: { type: 'reel', shouldShareToFeed: true } };
  if (s === 'facebook') return { facebook: { type: 'reel' } };
  if (s === 'youtube') {
    return {
      youtube: {
        title: cleanForYoutube(title).slice(0, 100) || 'Video',
        categoryId: '22',
        type: 'short',
      },
    };
  }
  return null;
}

function textFor(service, text) {
  const s = String(service || '').toLowerCase();
  let out = String(text || '');
  if (s === 'youtube') out = cleanForYoutube(out).slice(0, 5000);
  if (s === 'tiktok') out = out.slice(0, 2200);
  if (s === 'instagram') out = out.slice(0, 2200);
  if (s === 'threads') out = out.slice(0, 500);
  if (s === 'bluesky') out = out.slice(0, 300);
  if (s === 'twitter') out = out.slice(0, 280);
  return out;
}

async function createPost({
  token, channelId, service, text, title, assetId, videoUrl, fetchImpl = globalThis.fetch,
}) {
  const video = assetId ? { id: assetId } : { url: videoUrl };
  const input = {
    channelId,
    text: textFor(service, text),
    schedulingType: 'automatic',
    mode: 'shareNow', // sale en el momento, sin esperar turno en la cola
    assets: [{ video }],
  };
  const metadata = metadataFor(service, { title });
  if (metadata) input.metadata = metadata;
  const data = await graphql(
    token,
    `mutation CreatePost($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { id } }
        ... on MutationError { message }
      }
    }`,
    { input },
    fetchImpl,
  );
  const payload = data?.createPost;
  if (!payload) throw new Error('Buffer no devolvi\u00f3 resultado al crear la publicaci\u00f3n.');
  if (payload.message) throw new Error(`Buffer rechaz\u00f3 la publicaci\u00f3n: ${payload.message}`);
  return { postId: payload.post?.id || null };
}

// Publica un video en varios canales. Sube el archivo una vez por organización.
// Si la clave no tiene permiso de subida y hay URL pública, intenta adjuntar el video por URL.
async function publishVideo({
  token, channelIds, filePath, text, title, videoUrl, fetchImpl = globalThis.fetch,
}) {
  const all = await listChannels(token, fetchImpl);
  const byId = new Map(all.map((c) => [String(c.id), c]));
  const assets = new Map(); // organizationId -> { id } | { error }
  const results = [];
  for (const channelId of channelIds) {
    const ch = byId.get(String(channelId));
    if (!ch) {
      results.push({ channelId, ok: false, error: 'El canal ya no existe en tu cuenta de Buffer.' });
      continue;
    }
    try {
      if (!assets.has(ch.organizationId)) {
        try {
          const asset = await uploadVideo({ token, organizationId: ch.organizationId, filePath, fetchImpl });
          assets.set(ch.organizationId, { id: asset.id });
        } catch (err) {
          assets.set(ch.organizationId, { error: err });
        }
      }
      const asset = assets.get(ch.organizationId);
      if (asset.error && !(asset.error.code === 'MISSING_SCOPE' && videoUrl)) throw asset.error;
      const created = await createPost({
        token,
        channelId: ch.id,
        service: ch.service,
        text,
        title,
        assetId: asset.id,
        videoUrl: asset.id ? undefined : videoUrl,
        fetchImpl,
      });
      results.push({
        channelId, name: ch.name, service: ch.service, ok: true, postId: created.postId,
      });
    } catch (err) {
      results.push({
        channelId, name: ch.name, service: ch.service, ok: false, error: err?.message || 'Error al publicar.',
      });
    }
  }
  return results;
}

module.exports = {
  listChannels,
  uploadVideo,
  createPost,
  publishVideo,
  metadataFor,
  textFor,
};
