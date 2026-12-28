/* ==========================================================================
   Fábrica Viral — SPA en vanilla JS (ES module, sin build, sin CDNs)
   Cumple estrictamente el contrato HTTP de SPEC.md.
   ========================================================================== */

// ---------------------------------------------------------------------------
// Estado global
// ---------------------------------------------------------------------------
const state = {
  authChecked: false,
  setupNeeded: false,
  user: null, // { email } | null
  catalog: null,
  settings: null,
  ai: null,
  route: '#/',
  videoFilter: 'all',
  pollTimer: null,
  pollVideoId: null,
  activeVideo: null,
  selectedStepKey: null,
  openRawSteps: new Set(),
  aiTestResults: new Map(), // `${section}:${credId}` -> { ok, message, ms }
  aiOpenForms: new Map(), // `${section}:${providerId}` -> { mode:'add'|'edit', credId? }
  bufferChannels: null, // [{ id, name, service, avatar }] | null
  bufferChannelsError: null,
  reviewDraft: null, // estado temporal del formulario de revisión por videoId
};

const appEl = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');
const modalRoot = document.getElementById('modal-root');
const drawerRoot = document.getElementById('drawer-root');

const KEY_SECTIONS = ['research', 'script', 'storyboard', 'illustration', 'voice'];
const POLLABLE_VIDEO_STATUSES = new Set(['queued', 'running', 'publishing']);
const FALLBACK_STEP_ORDER = [
  { key: 'research', name: 'Investigación' },
  { key: 'script', name: 'Guion' },
  { key: 'visuals', name: 'Escenas' },
  { key: 'voice', name: 'Voz' },
  { key: 'captions', name: 'Subtítulos' },
  { key: 'render', name: 'Animación' },
  { key: 'review', name: 'Revisión' },
  { key: 'publish', name: 'Publicar' },
];

// ---------------------------------------------------------------------------
// Iconos SVG inline
// ---------------------------------------------------------------------------
const ICONS = {
  play: '<svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10-6.5-10-6.5z"/></svg>',
  spark: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 17l.9 2.1L22 20l-2.1.9L19 23l-.9-2.1L16 20l2.1-.9L19 17z"/></svg>',
  film: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
  cpu: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/></svg>',
  settings: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33h.01a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51h.01a1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v.01a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg>',
  logout: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
  warn: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  check: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  x: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  trash: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>',
  edit: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 113 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  download: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  refresh: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>',
  arrowLeft: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>',
  flowArrow: '<svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="1" y1="8" x2="21" y2="8"/><polyline points="16 3 22 8 16 13"/></svg>',
  up: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"/></svg>',
  down: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',
  plus: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  grip: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  external: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  send: '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
  script: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/></svg>',
  research: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.2" y2="16.2"/></svg>',
  visuals: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>',
  voice: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z"/><path d="M19 10v2a7 7 0 01-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>',
  captions: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="11" x2="12" y2="11"/><line x1="14" y1="11" x2="18" y2="11"/><line x1="6" y1="15" x2="10" y2="15"/><line x1="12" y1="15" x2="18" y2="15"/></svg>',
  render: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l9 5v10l-9 5-9-5V7l9-5z"/><path d="M3 7l9 5 9-5M12 12v10"/></svg>',
  review: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
  publish: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>',
};

function stepIcon(stepKey) {
  return ICONS[stepKey] || ICONS.spark;
}

// ---------------------------------------------------------------------------
// Utilidades seguras
// ---------------------------------------------------------------------------
const ESTILOS = [
  { id: 'titulares', nombre: 'Titulares', detalle: 'Letras gigantes, ilustraciones y un color por escena' },
  { id: 'presentador', nombre: 'Presentador 3D', detalle: 'Un personaje lo cuenta desde un estudio con pantalla' },
];
const otroEstilo = (video) => (video.estilo === 'presentador' ? 'titulares' : 'presentador');
const estiloNombre = (id) => ESTILOS.find((x) => x.id === id)?.nombre || 'Titulares';

function esc(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const u = new URL(trimmed, window.location.origin);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch {
    return '';
  }
  return '';
}

function videoStatusLabel(status) {
  const map = {
    queued: 'En cola',
    running: 'Ejecutando',
    review: 'En revisión',
    publishing: 'Publicando',
    published: 'Publicado',
    failed: 'Error',
  };
  return map[status] || status || 'Desconocido';
}

function stepStatusLabel(status) {
  const map = {
    pending: 'Pendiente',
    running: 'Ejecutando…',
    done: 'Listo',
    error: 'Error',
    skipped: 'Omitido',
    waiting: 'Esperando',
  };
  return map[status] || status || 'Pendiente';
}

function outcomeLabel(outcome) {
  const map = {
    ok: 'OK',
    quota: 'Cuota agotada',
    auth: 'Error de clave',
    error: 'Error',
  };
  return map[outcome] || outcome || '—';
}

function outcomeBadgeClass(outcome) {
  if (outcome === 'ok') return 'badge-ok';
  if (outcome === 'quota') return 'badge-warn';
  if (outcome === 'auth' || outcome === 'error') return 'badge-err';
  return '';
}

function getStepMeta(stepKey) {
  const list = state.catalog?.steps || FALLBACK_STEP_ORDER;
  return list.find((s) => s.key === stepKey) || FALLBACK_STEP_ORDER.find((s) => s.key === stepKey) || { key: stepKey, name: stepKey };
}

function getProviderCatalog(providerId) {
  return state.catalog?.providers?.find((p) => p.id === providerId) || null;
}

function getLanguageName(code) {
  const lang = state.catalog?.languages?.find((l) => l.code === code);
  return lang ? lang.name : code || '—';
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTimeHHMM(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

function formatDurationMs(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0).replace('.', ',')} s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

function stepDurationMs(step) {
  if (!step?.started_at) return null;
  const start = new Date(step.started_at).getTime();
  const end = step.finished_at ? new Date(step.finished_at).getTime() : (step.status === 'running' ? Date.now() : NaN);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return end - start;
}

function isFutureIso(iso) {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return !Number.isNaN(t) && t > Date.now();
}

function normalizeHashtagsArray(input) {
  if (Array.isArray(input)) {
    return input.map((h) => String(h).trim()).filter(Boolean);
  }
  if (typeof input === 'string') {
    return input
      .split(/[\s,]+/)
      .map((h) => h.trim())
      .filter(Boolean)
      .map((h) => (h.startsWith('#') ? h : `#${h}`));
  }
  return [];
}

function buildDefaultPostText(title, description, hashtags) {
  const tags = normalizeHashtagsArray(hashtags).join(' ');
  return [String(title || '').trim(), String(description || '').trim(), tags].filter(Boolean).join('\n\n');
}

function extractScriptFromVideo(video) {
  const steps = Array.isArray(video?.steps) ? video.steps : [];
  const polish = steps.find((s) => s.step === 'polish')?.output;
  const script = steps.find((s) => s.step === 'script')?.output;
  const base = polish && (Array.isArray(polish.scenes) || polish.hook) ? polish : (script || {});
  const scenes = Array.isArray(base.scenes)
    ? base.scenes.map((sc) => ({
        text: String(sc?.text || ''),
        keywords: Array.isArray(sc?.keywords) ? sc.keywords.join(', ') : String(sc?.keywords || ''),
      }))
    : [{ text: '', keywords: '' }];
  return {
    hook: String(base.hook || ''),
    scenes,
    cta: String(base.cta || ''),
    title: String(video?.title || base.title || ''),
    description: String(video?.description || base.description || ''),
    hashtags: normalizeHashtagsArray(video?.hashtags ?? base.hashtags),
  };
}

// ---------------------------------------------------------------------------
// Toasts & Modal de confirmación
// ---------------------------------------------------------------------------
function toast(message, type = 'ok', ms = 4200) {
  const el = document.createElement('div');
  el.className = `toast toast-${type === 'error' ? 'err' : type === 'warn' ? 'warn' : 'ok'}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const icon = type === 'error' ? ICONS.x : type === 'warn' ? ICONS.warn : ICONS.check;
  el.innerHTML = `<span>${icon}</span><span>${esc(message)}</span>`;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, ms);
}

function confirmDialog({ title, message, confirmLabel = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title-id">
        <h3 class="modal-title" id="modal-title-id">${esc(title)}</h3>
        <p class="modal-body">${esc(message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn" data-action="cancel">Cancelar</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">${esc(confirmLabel)}</button>
        </div>
      </div>
    `;

    const cleanup = (val) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(val);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(false);
    });
    backdrop.querySelector('[data-action="cancel"]').addEventListener('click', () => cleanup(false));
    backdrop.querySelector('[data-action="confirm"]').addEventListener('click', () => cleanup(true));
    document.addEventListener('keydown', onKey);
    modalRoot.appendChild(backdrop);
    backdrop.querySelector('[data-action="confirm"]').focus();
  });
}

// Lista de voces para escuchar y elegir. Devuelve { id, name } o null.
function chooseVoice(language, current = '') {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const audio = new Audio();
    let playing = null;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-card voice-modal" role="dialog" aria-modal="true" aria-labelledby="voice-title">
        <h3 class="modal-title" id="voice-title">Escucha y elige una voz</h3>
        <div class="voice-list" id="voice-list"><p class="small muted"><span class="spinner spinner-sm"></span> Cargando voces…</p></div>
        <div class="modal-actions"><button type="button" class="btn" data-action="cancel">Cerrar</button></div>
      </div>`;
    const done = (val) => {
      audio.pause();
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      prevFocus?.focus?.();
      resolve(val);
    };
    const onKey = (e) => { if (e.key === 'Escape') done(null); };
    const list = backdrop.querySelector('#voice-list');
    const label = (btn, html) => { if (btn) btn.innerHTML = html; };
    const stop = () => { audio.pause(); label(playing, `${ICONS.play}<span>Escuchar</span>`); playing = null; };
    audio.addEventListener('ended', stop);
    audio.addEventListener('playing', () => label(playing, `${ICONS.x}<span>Parar</span>`));
    audio.addEventListener('error', () => { if (playing) { stop(); toast('No se pudo reproducir esa muestra. Prueba otra voz.', 'error'); } });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-action="cancel"]')) { done(null); return; }
      const play = e.target.closest('[data-play]');
      if (play) {
        const same = play === playing;
        stop();
        if (same) return;
        playing = play;
        label(play, '<span class="spinner spinner-sm"></span><span>Preparando…</span>');
        audio.src = play.getAttribute('data-play');
        audio.play().catch(() => {});
        return;
      }
      const pick = e.target.closest('[data-pick]');
      if (pick) done({ id: pick.getAttribute('data-pick'), name: pick.getAttribute('data-name') });
    });
    document.addEventListener('keydown', onKey);
    modalRoot.appendChild(backdrop);
    backdrop.querySelector('[data-action="cancel"]').focus();

    api(`/api/voices?language=${encodeURIComponent(language)}`).then((res) => {
      const row = (v) => `
        <div class="voice-row ${v.id === current ? 'is-current' : ''}">
          <div class="voice-info"><strong>${esc(v.name)}</strong><span class="xs muted">${esc(v.detail || '')}</span></div>
          ${v.sample ? `<button type="button" class="btn btn-sm" data-play="${esc(v.sample)}" aria-label="Escuchar ${esc(v.name)}">${ICONS.play}<span>Escuchar</span></button>` : ''}
          <button type="button" class="btn btn-sm btn-primary" data-pick="${esc(v.id)}" data-name="${esc(v.name)}" aria-label="Usar ${esc(v.name)}">${v.id === current ? 'En uso' : 'Usar'}</button>
        </div>`;
      const group = (title, note, vs) => (vs.length ? `<h4 class="drawer-block-title">${title}</h4><p class="xs muted" style="margin:0 0 4px;">${note}</p>${vs.map(row).join('')}` : '');
      list.innerHTML = group('Voces gratuitas (Microsoft Edge)', 'Sin clave y sin gastar cuota.', res.voices.filter((v) => v.provider === 'edge_tts'))
        + (res.warning ? `<div class="alert alert-warn">${ICONS.warn}<span>${esc(res.warning)}</span></div>` : '')
        + group('Voces de tu cuenta de ElevenLabs', 'Escuchar no gasta cuota; crear el video, sí.', res.voices.filter((v) => v.provider === 'elevenlabs'));
    }).catch((err) => { list.innerHTML = `<div class="alert alert-error">${ICONS.warn}<span>${esc(err.message)}</span></div>`; });
  });
}

function voiceName(id) {
  if (!id) return 'Automática';
  if (id.startsWith('elevenlabs:')) return 'Voz de ElevenLabs';
  for (const l of state.catalog?.languages || []) { const v = l.voices.find((x) => x.id === id); if (v) return v.name; }
  return id;
}

// ---------------------------------------------------------------------------
// Cliente API (credentials: 'same-origin', nunca lee cookies)
// ---------------------------------------------------------------------------
class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function api(path, { method = 'GET', body = undefined, skipAuthRedirect = false } = {}) {
  const opts = {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch {
    throw new ApiError('No se pudo conectar con el servidor.', 0, null);
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const msg = data?.error || `Error del servidor (${res.status})`;
    if (res.status === 401 && !skipAuthRedirect) {
      stopPolling();
      closeDrawer();
      state.user = null;
      if (window.location.hash !== '#/login' && window.location.hash !== '#/setup') {
        navigate('#/login');
      }
    }
    throw new ApiError(msg, res.status, data);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Enrutado por hash y polling
// ---------------------------------------------------------------------------
function navigate(hash) {
  if (window.location.hash === hash) {
    handleRoute();
  } else {
    window.location.hash = hash;
  }
}

function stopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
  state.pollVideoId = null;
}

function closeDrawer() {
  state.selectedStepKey = null;
  drawerRoot.innerHTML = '';
}

function parseRoute(rawHash) {
  const hash = rawHash || '#/';
  if (hash === '#/setup') return { name: 'setup' };
  if (hash === '#/login') return { name: 'login' };
  if (hash === '#/' || hash === '#') return { name: 'create' };
  if (hash === '#/videos') return { name: 'videos' };
  if (hash === '#/ai') return { name: 'ai' };
  if (hash === '#/settings') return { name: 'settings' };
  const m = hash.match(/^#\/videos\/([^/?#]+)/);
  if (m) return { name: 'videoDetail', id: decodeURIComponent(m[1]) };
  return { name: 'create' };
}

// ---------------------------------------------------------------------------
// Carga inicial de datos comunes
// ---------------------------------------------------------------------------
async function loadAuthState() {
  const data = await api('/api/auth/state', { skipAuthRedirect: true });
  state.authChecked = true;
  state.setupNeeded = Boolean(data?.setupNeeded);
  state.user = data?.user || null;
}

async function loadCommonData({ force = false } = {}) {
  if (!state.user) return;
  const tasks = [];
  if (force || !state.catalog) {
    tasks.push(
      api('/api/catalog').then((d) => {
        state.catalog = d;
      }),
    );
  }
  if (force || !state.settings) {
    tasks.push(
      api('/api/settings').then((d) => {
        state.settings = d;
      }),
    );
  }
  if (force || !state.ai) {
    tasks.push(
      api('/api/ai').then((d) => {
        state.ai = d;
      }),
    );
  }
  if (tasks.length) await Promise.all(tasks);
}

// ---------------------------------------------------------------------------
// Banner de advertencia (URL pública o credenciales clave faltantes)
// ---------------------------------------------------------------------------
function getWarnings() {
  const warnings = [];
  if (state.ai && Array.isArray(state.ai.sections)) {
    const missing = [];
    for (const key of KEY_SECTIONS) {
      const sec = state.ai.sections.find((s) => s.key === key);
      if (!sec) continue;
      const hasAnyCred = (sec.providers || []).some(
        (p) => p.enabled && (p.credentials || []).some((c) => c.enabled),
      );
      if (!hasAnyCred) missing.push(sec.name || key);
    }
    if (missing.length > 0) {
      warnings.push({
        text: `No hay credenciales activas en: ${missing.join(', ')}.`,
        linkText: 'Configurar IA',
        href: '#/ai',
      });
    }
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// Shell autenticado (navegación superior + banners)
// ---------------------------------------------------------------------------
function renderShell(routeName, innerHtml) {
  const warnings = getWarnings();
  const warningHtml = warnings.length
    ? `<div class="warning-banner-wrap">
        ${warnings
          .map(
            (w) => `
          <div class="warning-banner" role="status">
            ${ICONS.warn}
            <span>${esc(w.text)}</span>
            <a href="${esc(w.href)}">${esc(w.linkText)} →</a>
          </div>`,
          )
          .join('')}
      </div>`
    : '';

  const isActive = (target) => (routeName === target ? 'active' : '');
  const videosActive = routeName === 'videos' || routeName === 'videoDetail' ? 'active' : '';

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <a href="#/" class="brand" aria-label="fv2 — Inicio">
          <span class="brand-mark">${ICONS.play}</span>
          <span>fv2</span>
        </a>

        <nav class="nav-links" aria-label="Navegación principal">
          <a class="nav-link ${isActive('create')}" href="#/">${ICONS.spark}<span>Crear</span></a>
          <a class="nav-link ${videosActive}" href="#/videos">${ICONS.film}<span>Videos</span></a>
          <a class="nav-link ${isActive('ai')}" href="#/ai">${ICONS.cpu}<span>IA</span></a>
          <a class="nav-link ${isActive('settings')}" href="#/settings">${ICONS.settings}<span>Ajustes</span></a>
        </nav>

        <div class="nav-right">
          ${state.user?.email ? `<span class="user-pill" title="${esc(state.user.email)}">${esc(state.user.email)}</span>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" id="btn-logout" title="Cerrar sesión">
            ${ICONS.logout}
            <span>Salir</span>
          </button>
        </div>
      </div>
    </header>

    ${warningHtml}

    <main id="main-content" class="main-content" tabindex="-1">
      ${innerHtml}
    </main>
  `;

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } catch {
      // continuar igualmente
    }
    stopPolling();
    closeDrawer();
    state.user = null;
    state.catalog = null;
    state.settings = null;
    state.ai = null;
    state.bufferChannels = null;
    navigate('#/login');
  });
}

function renderLoadingInShell(routeName, text = 'Cargando…') {
  renderShell(
    routeName,
    `<div class="initial-loader" role="status"><span class="spinner" aria-hidden="true"></span><span>${esc(text)}</span></div>`,
  );
}

// ---------------------------------------------------------------------------
// Pantallas de autenticación (#/setup y #/login)
// ---------------------------------------------------------------------------
function renderSetup() {
  stopPolling();
  closeDrawer();
  appEl.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          <span class="brand-mark" style="width:40px;height:40px;border-radius:12px;">${ICONS.play}</span>
          <div>
            <h1>fv2</h1>
            <p>Configuración inicial del servidor</p>
          </div>
        </div>
        <h2 class="auth-title">Crear administrador</h2>
        <p class="auth-desc">Crea la única cuenta administradora para proteger tus claves de API y tus videos.</p>

        <div id="auth-error" class="alert alert-error" hidden role="alert" style="margin-bottom:14px;"></div>

        <form id="setup-form" class="form-stack" novalidate>
          <div class="field">
            <label class="field-label" for="setup-email">Correo electrónico</label>
            <input class="input" id="setup-email" name="email" type="email" autocomplete="email" placeholder="admin@tudominio.com" required />
          </div>
          <div class="field">
            <label class="field-label" for="setup-password">Contraseña</label>
            <input class="input" id="setup-password" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="Mínimo 8 caracteres" required />
          </div>
          <div class="field">
            <label class="field-label" for="setup-confirm">Confirmar contraseña</label>
            <input class="input" id="setup-confirm" name="confirm" type="password" autocomplete="new-password" minlength="8" placeholder="Repite la contraseña" required />
          </div>
          <button type="submit" class="btn btn-primary btn-lg" id="setup-submit">Crear cuenta y entrar</button>
        </form>
      </div>
    </div>
  `;

  const form = document.getElementById('setup-form');
  const errEl = document.getElementById('auth-error');
  const submitBtn = document.getElementById('setup-submit');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const email = form.email.value.trim();
    const password = form.password.value;
    const confirm = form.confirm.value;

    if (!email || !email.includes('@')) {
      errEl.textContent = 'Introduce un correo electrónico válido.';
      errEl.hidden = false;
      return;
    }
    if (password.length < 8) {
      errEl.textContent = 'La contraseña debe tener al menos 8 caracteres.';
      errEl.hidden = false;
      return;
    }
    if (password !== confirm) {
      errEl.textContent = 'Las contraseñas no coinciden.';
      errEl.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner spinner-sm"></span><span>Creando cuenta…</span>`;
    try {
      await api('/api/auth/setup', { method: 'POST', body: { email, password }, skipAuthRedirect: true });
      await loadAuthState();
      await loadCommonData({ force: true });
      toast('Cuenta de administrador creada correctamente.');
      navigate('#/');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Crear cuenta y entrar';
    }
  });
}

function renderLogin() {
  stopPolling();
  closeDrawer();
  appEl.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          <span class="brand-mark" style="width:40px;height:40px;border-radius:12px;">${ICONS.play}</span>
          <div>
            <h1>fv2</h1>
            <p>Panel de producción automática</p>
          </div>
        </div>
        <h2 class="auth-title">Iniciar sesión</h2>
        <p class="auth-desc">Introduce tus credenciales de administrador.</p>

        <div id="auth-error" class="alert alert-error" hidden role="alert" style="margin-bottom:14px;"></div>

        <form id="login-form" class="form-stack" novalidate>
          <div class="field">
            <label class="field-label" for="login-email">Correo electrónico</label>
            <input class="input" id="login-email" name="email" type="email" autocomplete="email" placeholder="admin@tudominio.com" required />
          </div>
          <div class="field">
            <label class="field-label" for="login-password">Contraseña</label>
            <input class="input" id="login-password" name="password" type="password" autocomplete="current-password" placeholder="••••••••" required />
          </div>
          <button type="submit" class="btn btn-primary btn-lg" id="login-submit">Entrar</button>
        </form>
      </div>
    </div>
  `;

  const form = document.getElementById('login-form');
  const errEl = document.getElementById('auth-error');
  const submitBtn = document.getElementById('login-submit');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) {
      errEl.textContent = 'Completa el correo y la contraseña.';
      errEl.hidden = false;
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner spinner-sm"></span><span>Entrando…</span>`;
    try {
      await api('/api/auth/login', { method: 'POST', body: { email, password }, skipAuthRedirect: true });
      await loadAuthState();
      await loadCommonData({ force: true });
      navigate('#/');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Entrar';
    }
  });
}

// ---------------------------------------------------------------------------
// Helpers de tarjetas de video
// ---------------------------------------------------------------------------
function normalizeVideosList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.videos)) return data.videos;
  return [];
}

function renderVideoCard(v) {
  const titleText = v.title || v.topic || `Video #${v.id}`;
  const showTopicSub = Boolean(v.title && v.topic && v.title !== v.topic);
  const currentStepName = v.current_step ? getStepMeta(v.current_step).name : '';
  return `
    <article class="video-card" data-video-id="${esc(v.id)}" tabindex="0" role="button" aria-label="Abrir video ${esc(titleText)}">
      <div class="video-card-top">
        <span class="badge status-${esc(v.status)}">
          <span class="badge-dot" aria-hidden="true"></span>
          ${esc(videoStatusLabel(v.status))}
        </span>
        <div class="video-card-actions">
          <button type="button" class="btn btn-ghost btn-icon" data-delete-video="${esc(v.id)}" title="Eliminar video" aria-label="Eliminar video ${esc(titleText)}">
            ${ICONS.trash}
          </button>
        </div>
      </div>

      <h3 class="video-card-title">${esc(titleText)}</h3>
      ${showTopicSub ? `<p class="video-card-topic">${esc(v.topic)}</p>` : ''}

      <div class="video-card-meta">
        ${currentStepName ? `<span class="chip chip-violet">Paso: ${esc(currentStepName)}</span>` : ''}
        ${v.language ? `<span class="chip">${esc(v.language.toUpperCase())}</span>` : ''}
        ${v.duration ? `<span class="chip">${esc(v.duration)} s</span>` : ''}
        <span style="margin-left:auto;">${esc(formatDate(v.created_at))}</span>
      </div>
    </article>
  `;
}

function bindVideoCardEvents(container, onDeleted) {
  container.querySelectorAll('.video-card').forEach((card) => {
    const id = card.getAttribute('data-video-id');
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-delete-video]')) return;
      navigate(`#/videos/${encodeURIComponent(id)}`);
    });
    card.addEventListener('keydown', (e) => {
      if (e.target.closest('[data-delete-video]')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        navigate(`#/videos/${encodeURIComponent(id)}`);
      }
    });
  });

  container.querySelectorAll('[data-delete-video]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-delete-video');
      const ok = await confirmDialog({
        title: 'Eliminar video',
        message: 'Se eliminará este video y sus archivos asociados (voz, imágenes y MP4). Esta acción no se puede deshacer.',
        confirmLabel: 'Eliminar',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/api/videos/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('Video eliminado.');
        if (onDeleted) onDeleted(id);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Pantalla: #/ (Crear video + últimos 5 videos)
// ---------------------------------------------------------------------------
async function renderCreate() {
  stopPolling();
  closeDrawer();
  renderLoadingInShell('create', 'Cargando formulario…');

  let videos = [];
  try {
    await loadCommonData();
    const res = await api('/api/videos');
    videos = normalizeVideosList(res).slice(0, 5);
  } catch (err) {
    if (err.status === 401) return;
    toast(err.message, 'error');
  }

  const languages = state.catalog?.languages || [];
  const defaultLang =
    (state.settings?.default_language && languages.some((l) => l.code === state.settings.default_language)
      ? state.settings.default_language
      : languages[0]?.code) || '';

  const voicesFor = (code) => languages.find((l) => l.code === code)?.voices || [];
  // Opciones del menú; incluye la voz guardada aunque sea de ElevenLabs
  const voiceOptions = (code, sel = state.settings?.default_voices?.[code] || '', name = '') => {
    const vs = voicesFor(code);
    const extra = sel && !vs.some((v) => v.id === sel) ? `<option value="${esc(sel)}" selected>${esc(name || voiceName(sel))}</option>` : '';
    return `<option value="">Automática (según proveedor)</option>${extra}${vs.map((v) => `<option value="${esc(v.id)}" ${v.id === sel ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}`;
  };

  const recentHtml = videos.length
    ? `<div class="videos-grid" id="recent-videos-grid">${videos.map(renderVideoCard).join('')}</div>`
    : `<div class="empty-state">
        <div class="empty-state-icon">${ICONS.film}</div>
        <h3>Aún no has creado ningún video</h3>
        <p>Escribe un tema arriba y pulsa «Crear video» para lanzar el flujo de 8 pasos.</p>
      </div>`;

  renderShell(
    'create',
    `
    <div class="page-header">
      <div>
        <h1 class="page-title">Crear video animado</h1>
        <p class="page-subtitle">Escribe el tema: la IA lo investiga en internet, escribe el guion y tu servidor dibuja el video animado con voz, música y subtítulos.</p>
      </div>
    </div>

    <section class="create-card" aria-label="Formulario de nuevo video">
      <form id="create-video-form" class="form-stack" novalidate>
        <div class="field">
          <label class="field-label" for="topic-input">Tema del video</label>
          <textarea
            id="topic-input"
            name="topic"
            class="textarea textarea-hero"
            placeholder="Ej.: 5 curiosidades sobre los agujeros negros que casi nadie conoce"
            required
          ></textarea>
          <span class="field-hint">Sé específico. La investigación, el guion y las escenas parten de este texto.</span>
        </div>

        <fieldset class="field style-picker">
          <legend class="field-label">Estilo del video</legend>
          <div class="style-grid">
            ${ESTILOS.map((x, i) => `
              <label class="style-card">
                <input type="radio" name="estilo" value="${x.id}" ${i === 0 ? 'checked' : ''} />
                <img src="/estilos/${x.id}.webp" alt="" width="180" height="320" loading="lazy" />
                <span class="style-info"><strong>${x.nombre}</strong><span class="xs muted">${x.detalle}</span></span>
              </label>`).join('')}
          </div>
        </fieldset>

        <div class="form-grid-2">
          <div class="field">
            <label class="field-label" for="language-select">Idioma</label>
            <select id="language-select" name="language" class="select">
              ${languages.length
                ? languages.map((l) => `<option value="${esc(l.code)}" ${l.code === defaultLang ? 'selected' : ''}>${esc(l.name)}</option>`).join('')
                : '<option value="es">Español</option>'}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="voice-select">Voz (opcional)</label>
            <select id="voice-select" name="voice" class="select">
              ${voiceOptions(defaultLang)}
            </select>
            <button type="button" class="btn btn-sm" id="btn-listen-voices" style="align-self:flex-start;">${ICONS.voice}<span>Escuchar voces</span></button>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="duration-range">
            <span>Duración aproximada</span>
            <span class="muted xs" id="words-estimate">~113 palabras</span>
          </label>
          <div class="range-row">
            <span class="xs muted">30 s</span>
            <input id="duration-range" name="duration" class="range-input" type="range" min="30" max="90" step="1" value="60" />
            <span class="xs muted">90 s</span>
            <span class="duration-badge" id="duration-value">60 s</span>
          </div>
        </div>

        <div class="create-footer">
          <span class="small muted">Vertical 1080×1920 · ${state.settings?.steps_enabled?.auto_publish ? 'Se publicará solo, de inmediato, al terminar' : 'Lo revisas antes de publicar en Buffer'}</span>
          <button type="submit" class="btn btn-primary btn-lg" id="create-submit">
            ${ICONS.spark}
            <span>Crear video</span>
          </button>
        </div>
      </form>
    </section>

    <div class="section-heading">
      <h2>Últimos videos</h2>
      ${videos.length ? `<a href="#/videos" class="small">Ver todos →</a>` : ''}
    </div>
    ${recentHtml}
    `,
  );

  const langSelect = document.getElementById('language-select');
  const voiceSelect = document.getElementById('voice-select');
  const durationRange = document.getElementById('duration-range');
  const durationValue = document.getElementById('duration-value');
  const wordsEstimate = document.getElementById('words-estimate');
  const form = document.getElementById('create-video-form');
  const submitBtn = document.getElementById('create-submit');

  langSelect.addEventListener('change', () => {
    voiceSelect.innerHTML = voiceOptions(langSelect.value);
  });

  document.getElementById('btn-listen-voices').addEventListener('click', async () => {
    const code = langSelect.value;
    const v = await chooseVoice(code, voiceSelect.value);
    if (!v) return;
    voiceSelect.innerHTML = voiceOptions(code, v.id, v.name);
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { default_voices: { ...(state.settings?.default_voices || {}), [code]: v.id } } });
      toast(`Voz elegida: ${v.name}. Se usará también en los próximos videos.`);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  const updateDuration = () => {
    const sec = Number(durationRange.value);
    durationValue.textContent = `${sec} s`;
    wordsEstimate.textContent = `~${Math.round(sec * 2.5)} palabras`;
  };
  durationRange.addEventListener('input', updateDuration);
  updateDuration();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const topic = form.topic.value.trim();
    if (!topic) {
      toast('Escribe el tema del video.', 'warn');
      form.topic.focus();
      return;
    }
    const payload = {
      topic,
      language: langSelect.value,
      duration: Number(durationRange.value),
      estilo: form.querySelector('input[name="estilo"]:checked')?.value || 'titulares',
    };
    if (voiceSelect.value) payload.voice = voiceSelect.value;

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner spinner-sm"></span><span>Encolando video…</span>`;
    try {
      const res = await api('/api/videos', { method: 'POST', body: payload });
      toast('Video encolado. Iniciando el flujo de pasos…');
      navigate(`#/videos/${encodeURIComponent(res.id)}`);
    } catch (err) {
      toast(err.message, 'error');
      submitBtn.disabled = false;
      submitBtn.innerHTML = `${ICONS.spark}<span>Crear video</span>`;
    }
  });

  const recentGrid = document.getElementById('recent-videos-grid');
  if (recentGrid) {
    bindVideoCardEvents(recentGrid, () => renderCreate());
  }
}

// ---------------------------------------------------------------------------
// Pantalla: #/videos (lista completa con filtros)
// ---------------------------------------------------------------------------
async function renderVideos() {
  stopPolling();
  closeDrawer();
  renderLoadingInShell('videos', 'Cargando videos…');

  let allVideos = [];
  try {
    await loadCommonData();
    const res = await api('/api/videos');
    allVideos = normalizeVideosList(res);
  } catch (err) {
    if (err.status === 401) return;
    renderShell('videos', `<div class="alert alert-error">${ICONS.warn}<span>${esc(err.message)}</span></div>`);
    return;
  }

  const paint = () => {
    const filter = state.videoFilter;
    const filtered = allVideos.filter((v) => {
      if (filter === 'all') return true;
      if (filter === 'active') return POLLABLE_VIDEO_STATUSES.has(v.status);
      return v.status === filter;
    });

    const filters = [
      { id: 'all', label: `Todos (${allVideos.length})` },
      { id: 'active', label: `En curso (${allVideos.filter((v) => POLLABLE_VIDEO_STATUSES.has(v.status)).length})` },
      { id: 'review', label: `Revisión (${allVideos.filter((v) => v.status === 'review').length})` },
      { id: 'published', label: `Publicados (${allVideos.filter((v) => v.status === 'published').length})` },
      { id: 'failed', label: `Error (${allVideos.filter((v) => v.status === 'failed').length})` },
    ];

    const listHtml = filtered.length
      ? `<div class="videos-grid" id="videos-grid">${filtered.map(renderVideoCard).join('')}</div>`
      : allVideos.length
        ? `<div class="empty-state">
            <div class="empty-state-icon">${ICONS.film}</div>
            <h3>No hay videos en este estado</h3>
            <p>Cambia el filtro superior para ver el resto de tus videos.</p>
          </div>`
        : `<div class="empty-state">
            <div class="empty-state-icon">${ICONS.film}</div>
            <h3>Todavía no tienes videos</h3>
            <p>Crea tu primer video vertical a partir de un tema en pocos segundos.</p>
            <a href="#/" class="btn btn-primary">${ICONS.plus}<span>Crear primer video</span></a>
          </div>`;

    renderShell(
      'videos',
      `
      <div class="page-header">
        <div>
          <h1 class="page-title">Videos</h1>
          <p class="page-subtitle">Historial de producciones y estado del flujo de cada video.</p>
        </div>
        <a href="#/" class="btn btn-primary">${ICONS.plus}<span>Crear video</span></a>
      </div>

      ${allVideos.length ? `<div class="filter-bar" role="tablist" aria-label="Filtrar por estado">
        ${filters.map((f) => `<button type="button" class="filter-pill ${filter === f.id ? 'active' : ''}" data-filter="${f.id}">${esc(f.label)}</button>`).join('')}
      </div>` : ''}

      ${listHtml}
      `,
    );

    document.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.videoFilter = btn.getAttribute('data-filter');
        paint();
      });
    });

    const grid = document.getElementById('videos-grid');
    if (grid) {
      bindVideoCardEvents(grid, (deletedId) => {
        allVideos = allVideos.filter((v) => String(v.id) !== String(deletedId));
        paint();
      });
    }
  };

  paint();
}

// ---------------------------------------------------------------------------
// Pantalla: #/videos/:id (flujo estilo n8n + panel lateral + revisión)
// ---------------------------------------------------------------------------
function getOrderedSteps(video) {
  const stepOrder = (state.catalog?.steps || FALLBACK_STEP_ORDER).map((s) => s.key);
  const rawSteps = Array.isArray(video?.steps) ? video.steps : [];
  return stepOrder.map((key) => {
    const found = rawSteps.find((s) => s.step === key);
    return (
      found || {
        step: key,
        status: 'pending',
        provider_id: null,
        credential_label: null,
        output: null,
        error: null,
        attempts: [],
        started_at: null,
        finished_at: null,
      }
    );
  });
}

function renderFlowGridHtml(video) {
  const steps = getOrderedSteps(video);
  return steps
    .map((st, idx) => {
      const meta = getStepMeta(st.step);
      const dur = stepDurationMs(st);
      const enUso = st.status === 'running' && st.provider_id;
      const providerLabel = st.provider_id
        ? `${enUso ? 'Usando ' : ''}${st.provider_id}${st.credential_label ? ` · ${st.credential_label}` : ''}`
        : st.status === 'skipped'
          ? 'Paso omitido'
          : st.status === 'waiting'
            ? 'Acción manual'
            : st.status === 'running' && Number.isFinite(st.output?.progress)
              ? `Dibujando… ${st.output.progress} %`
              : '—';
      const arrowClass =
        st.status === 'done'
          ? 'done-line'
          : st.status === 'running'
            ? 'active-line'
            : '';
      const selected = state.selectedStepKey === st.step ? 'selected' : '';

      return `
        <div class="flow-node-wrap" data-index="${idx}">
          <button type="button" class="flow-node node-${esc(st.status)} ${selected}" data-step-key="${esc(st.step)}" aria-label="Paso ${idx + 1}: ${esc(meta.name)}, estado ${esc(stepStatusLabel(st.status))}">
            <div class="flow-node-head">
              <div class="flow-node-icon-wrap">
                <span class="flow-node-icon">${stepIcon(st.step)}</span>
                <span class="flow-node-num">#${idx + 1}</span>
              </div>
              <span class="badge status-${esc(st.status)}">
                <span class="badge-dot" aria-hidden="true"></span>
                ${esc(stepStatusLabel(st.status))}
              </span>
            </div>
            <div class="flow-node-title">${esc(meta.name)}</div>
            <div class="flow-node-foot">
              <span class="flow-node-provider" title="${esc(providerLabel)}">${esc(providerLabel)}</span>
              <span class="mono">${dur !== null ? esc(formatDurationMs(dur)) : ''}</span>
            </div>
          </button>
          ${idx < steps.length - 1 ? `<span class="flow-arrow ${arrowClass}" aria-hidden="true">${ICONS.flowArrow}</span>` : ''}
        </div>
      `;
    })
    .join('');
}

function renderStepOutputReadable(step, video) {
  const out = step.output;
  if (step.step === 'render' && out && out.progress !== undefined && !out.file) {
    return `<p class="small text-2">Dibujando el video: ${esc(out.progress)} %. Puede tardar varios minutos según la potencia de tu servidor. Puedes cerrar esta página.</p>`;
  }
  if (!out) {
    return `<p class="small muted">Este paso todavía no ha generado salida.</p>`;
  }

  if (step.step === 'review' && out.aviso) {
    return `<div class="alert alert-warn">${ICONS.warn}<span>${esc(out.aviso)}</span></div>`;
  }

  if (step.step === 'research') {
    const datos = Array.isArray(out.datos) ? out.datos : [];
    const fuentes = Array.isArray(out.fuentes) ? out.fuentes : [];
    return `
      <div class="output-scene-list">
        ${datos.map((d) => `<div class="output-scene">${esc(d)}</div>`).join('')}
        <div class="output-scene"><div class="xs muted" style="margin-bottom:4px;">Fuentes</div>
          ${fuentes.length
            ? fuentes.map((f) => { const u = safeUrl(f.url); return u ? `<div><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(f.titulo || u)} ${ICONS.external}</a></div>` : ''; }).join('')
            : '<span class="small muted">La IA buscó en internet, pero no devolvió enlaces. Comprueba los datos antes de publicar.</span>'}
        </div>
      </div>`;
  }

  if (step.step === 'script' || step.step === 'polish') {
    const scenes = Array.isArray(out.scenes) ? out.scenes : [];
    const tags = normalizeHashtagsArray(out.hashtags);
    return `
      <div class="output-scene-list">
        ${out.title ? `<div class="output-scene"><div class="xs muted">Título</div><strong>${esc(out.title)}</strong></div>` : ''}
        ${out.description ? `<div class="output-scene"><div class="xs muted">Descripción</div><div>${esc(out.description)}</div></div>` : ''}
        ${tags.length ? `<div class="output-scene"><div class="xs muted" style="margin-bottom:4px;">Hashtags</div><div class="btn-row">${tags.map((t) => `<span class="chip chip-violet">${esc(t)}</span>`).join('')}</div></div>` : ''}
        ${out.hook ? `<div class="output-scene"><div class="xs muted">Gancho</div><div>${esc(out.hook)}</div></div>` : ''}
        ${scenes
          .map(
            (sc, i) => `
          <div class="output-scene">
            <div class="xs muted" style="margin-bottom:3px;">Escena ${i + 1}</div>
            <div>${esc(sc.text || '')}</div>
            ${Array.isArray(sc.keywords) && sc.keywords.length
              ? `<div class="btn-row" style="margin-top:6px;">${sc.keywords.map((kw) => `<span class="chip">${esc(kw)}</span>`).join('')}</div>`
              : ''}
          </div>`,
          )
          .join('')}
        ${out.cta ? `<div class="output-scene"><div class="xs muted">Llamada a la acción (CTA)</div><div>${esc(out.cta)}</div></div>` : ''}
      </div>
    `;
  }

  if (step.step === 'visuals' && Array.isArray(out.escenas)) {
    const NOMBRES = { ilustracion: 'Ilustración', multitud: 'Multitud', informe: 'Informe', telefono: 'Teléfono', fecha: 'Fecha', titulo: 'Objeto en 3D', dato: 'Cifra gigante', grafica: 'Gráfica', barras: 'Barras', lista: 'Lista', comparacion: 'Comparación', tiempo: 'Línea de tiempo', frase: 'Cierre' };
    return `
      <div class="output-scene-list">
        ${out.sencillo ? `<div class="alert alert-warn">${ICONS.warn}<span>Ninguna IA pudo diseñar las escenas, así que se usaron escenas sencillas. Puedes reintentar este paso.</span></div>` : ''}
        <div class="btn-row"><span class="chip chip-violet">Color: ${esc(out.paleta)}</span>${out.ilustraciones?.pedidas ? `<span class="chip chip-violet">Ilustraciones: ${esc(out.ilustraciones.hechas)} de ${esc(out.ilustraciones.pedidas)}</span>` : ''}</div>
        ${out.escenas.map((e, i) => {
          const det = [e.titular, e.dibujo || e.valor || e.fecha || e.texto].filter(Boolean).join(' — ') || (e.puntos || []).map((p) => `${p.nombre}: ${p.valor}${e.unidad ? ` ${e.unidad}` : ''}`).join(' · ')
            || (e.items || []).map((p) => [p.fecha, p.texto].filter(Boolean).join(' ')).join(' · ') || (e.a ? `${e.a.nombre} / ${e.b?.nombre}` : '');
          return `<div class="output-scene"><div class="btn-row" style="margin-bottom:4px;"><span class="xs muted">Escena ${i + 1}</span><span class="chip">${esc(NOMBRES[e.tipo] || e.tipo)}</span></div>
            <div>${esc(out.textos?.[i] || '')}</div>${det ? `<div class="small muted" style="margin-top:4px;">${esc(det)}</div>` : ''}</div>`;
        }).join('')}
      </div>`;
  }

  if (step.step === 'visuals') {
    const scenes = Array.isArray(out.scenes) ? out.scenes : [];
    if (!scenes.length) return `<p class="small muted">Sin clips registrados.</p>`;
    return `
      <div class="clip-grid">
        ${scenes
          .map((sc, i) => {
            const url = safeUrl(sc.url);
            const isImg = sc.type === 'image';
            return `
              <div class="clip-card">
                ${url
                  ? isImg
                    ? `<img class="clip-thumb" src="${esc(url)}" alt="Escena ${esc((sc.index ?? i) + 1)}" loading="lazy" />`
                    : `<video class="clip-thumb" src="${esc(url)}" muted preload="metadata" playsinline></video>`
                  : `<div class="clip-thumb" style="display:grid;place-items:center;color:var(--text-muted);">Sin vista previa</div>`}
                <div class="clip-body">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                    <strong>Esc. ${esc((sc.index ?? i) + 1)}</strong>
                    <span class="chip">${isImg ? 'Imagen' : 'Clip'}</span>
                  </div>
                  <span class="muted">${esc(sc.provider || '—')}</span>
                  ${sc.credit ? `<span class="muted" style="font-size:11px;">${esc(sc.credit)}</span>` : ''}
                  ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir enlace ${ICONS.external}</a>` : ''}
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  if (step.step === 'voice') {
    const audioUrl = safeUrl(out.url);
    const wordsCount = Array.isArray(out.words) ? out.words.length : null;
    return `
      <div class="output-scene-list">
        <div class="kv-grid">
          <div class="kv-item">
            <div class="kv-label">Duración</div>
            <div class="kv-val">${out.duration ? `${esc(Number(out.duration).toFixed(1).replace('.', ','))} s` : '—'}</div>
          </div>
          <div class="kv-item">
            <div class="kv-label">Tiempos de palabra</div>
            <div class="kv-val">${wordsCount !== null ? `${wordsCount} palabras` : 'No incluidos'}</div>
          </div>
        </div>
        ${audioUrl
          ? `<div class="output-scene">
              <div class="xs muted" style="margin-bottom:6px;">Audio generado</div>
              <audio controls preload="metadata" src="${esc(audioUrl)}" style="width:100%;" id="voice-preview-audio"></audio>
              <div class="xs muted" id="voice-audio-fallback" hidden style="margin-top:6px;">
                No se pudo cargar el audio en el navegador. Verifica que la URL pública sea accesible.
                <a href="${esc(audioUrl)}" target="_blank" rel="noopener noreferrer">Abrir enlace</a>
              </div>
            </div>`
          : ''}
        ${out.file ? `<div class="xs muted mono">Archivo: ${esc(out.file)}</div>` : ''}
      </div>
    `;
  }

  if (step.step === 'captions') {
    const words = Array.isArray(out.words) ? out.words : [];
    return `
      <div class="output-scene-list">
        <div class="kv-item">
          <div class="kv-label">Palabras sincronizadas</div>
          <div class="kv-val">${words.length}</div>
        </div>
        ${words.length
          ? `<div class="word-chips">
              ${words.slice(0, 60).map((w) => `<span class="chip mono">${esc(w.w)} <span class="muted">${Number(w.start || 0).toFixed(1)}s</span></span>`).join('')}
              ${words.length > 60 ? `<span class="chip muted">+${words.length - 60} más</span>` : ''}
            </div>`
          : ''}
      </div>
    `;
  }

  if (step.step === 'render') {
    const playerUrl = safeUrl(video?.videoUrl);
    const remoteUrl = safeUrl(out.remoteUrl);
    return `
      <div class="output-scene-list">
        <div class="kv-grid">
          <div class="kv-item">
            <div class="kv-label">Proveedor</div>
            <div class="kv-val">${esc(out.provider === 'motor' ? 'Tu servidor' : out.provider || step.provider_id || '—')}</div>
          </div>
          <div class="kv-item">
            <div class="kv-label">Archivo</div>
            <div class="kv-val mono small">${esc(out.file || '—')}</div>
          </div>
        </div>
        ${remoteUrl ? `<a class="small" href="${esc(remoteUrl)}" target="_blank" rel="noopener noreferrer">Abrir URL remota ${ICONS.external}</a>` : ''}
        ${playerUrl
          ? `<div class="video-player-frame" style="max-height:360px;">
              <video controls playsinline preload="metadata" src="${esc(playerUrl)}"></video>
            </div>`
          : ''}
      </div>
    `;
  }

  if (step.step === 'publish') {
    const results = Array.isArray(out.results) ? out.results : [];
    if (!results.length) return `<p class="small muted">Sin resultados de publicación.</p>`;
    return `
      <div class="attempt-list">
        ${results
          .map((r) => {
            const ch = state.bufferChannels?.find((c) => c.id === r.channelId);
            const chLabel = ch ? `${ch.name} (${ch.service})` : r.channelId;
            return `
              <div class="attempt-item">
                <div class="attempt-head">
                  <strong>${esc(chLabel)}</strong>
                  <span class="badge ${r.ok ? 'badge-ok' : 'badge-err'}">${r.ok ? 'Publicado' : 'Error'}</span>
                </div>
                ${r.postId ? `<div class="attempt-msg mono">ID: ${esc(r.postId)}</div>` : ''}
                ${r.error ? `<div class="attempt-msg" style="color:#fda4af;">${esc(r.error)}</div>` : ''}
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  if (step.step === 'review') {
    return `<p class="small text-2">Cuando el video está en revisión, puedes previsualizarlo, editar los metadatos o el guion, y aprobar la publicación en Buffer desde el panel principal.</p>`;
  }

  return `<pre class="json-pre">${esc(JSON.stringify(out, null, 2))}</pre>`;
}

function renderStepDrawer(video, stepKey) {
  if (!stepKey || !video) {
    drawerRoot.innerHTML = '';
    return;
  }
  const steps = getOrderedSteps(video);
  const step = steps.find((s) => s.step === stepKey);
  if (!step) {
    drawerRoot.innerHTML = '';
    return;
  }
  const meta = getStepMeta(step.step);
  const attempts = Array.isArray(step.attempts) ? step.attempts : [];
  const enCurso = step.status === 'running' && step.provider_id
    ? `<div class="attempt-item">
        <div class="attempt-head">
          <div><strong>${esc(step.provider_id)}</strong><span class="muted"> · ${esc(step.credential_label || '—')}</span></div>
          <span class="badge status-running"><span class="badge-dot" aria-hidden="true"></span>En uso</span>
        </div>
      </div>`
    : '';
  const dur = stepDurationMs(step);
  const rawOpen = state.openRawSteps.has(step.step);
  const isBusy = video.status === 'publishing';

  drawerRoot.innerHTML = `
    <div class="drawer-backdrop" id="step-drawer-backdrop">
      <aside class="drawer-panel" role="dialog" aria-modal="true" aria-labelledby="drawer-step-title">
        <div class="drawer-header">
          <div>
            <div class="btn-row" style="margin-bottom:6px;">
              <span class="flow-node-icon" style="width:28px;height:28px;">${stepIcon(step.step)}</span>
              <h3 id="drawer-step-title">${esc(meta.name)}</h3>
              <span class="badge status-${esc(step.status)}">
                <span class="badge-dot" aria-hidden="true"></span>
                ${esc(stepStatusLabel(step.status))}
              </span>
            </div>
            ${meta.description ? `<p class="small muted" style="margin:0;">${esc(meta.description)}</p>` : ''}
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="drawer-close-btn" aria-label="Cerrar panel">${ICONS.x}</button>
        </div>

        <div class="drawer-body">
          <div class="kv-grid">
            <div class="kv-item">
              <div class="kv-label">Proveedor</div>
              <div class="kv-val">${esc(step.provider_id || '—')}</div>
            </div>
            <div class="kv-item">
              <div class="kv-label">${step.status === 'running' && step.credential_label ? 'Credencial en uso' : 'Credencial'}</div>
              <div class="kv-val">${esc(step.credential_label || '—')}</div>
            </div>
            <div class="kv-item">
              <div class="kv-label">Duración</div>
              <div class="kv-val">${dur !== null ? esc(formatDurationMs(dur)) : '—'}</div>
            </div>
            <div class="kv-item">
              <div class="kv-label">Inicio</div>
              <div class="kv-val small">${step.started_at ? esc(formatDate(step.started_at)) : '—'}</div>
            </div>
          </div>

          ${step.error
            ? `<div>
                <h4 class="drawer-block-title">Error</h4>
                <div class="alert alert-error">${ICONS.warn}<span>${esc(step.error)}</span></div>
              </div>`
            : ''}

          <div>
            <h4 class="drawer-block-title">Intentos (${attempts.length})</h4>
            ${attempts.length || enCurso
              ? `<div class="attempt-list">
                  ${attempts
                    .map(
                      (a) => `
                    <div class="attempt-item">
                      <div class="attempt-head">
                        <div>
                          <strong>${esc(a.provider || '—')}</strong>
                          <span class="muted"> · ${esc(a.credential || '—')}${a.tarea ? ` · ${esc(a.tarea)}` : ''}</span>
                        </div>
                        <div class="btn-row" style="gap:6px;">
                          <span class="badge ${outcomeBadgeClass(a.outcome)}">${esc(outcomeLabel(a.outcome))}</span>
                          ${a.ms !== undefined ? `<span class="xs mono muted">${esc(formatDurationMs(a.ms))}</span>` : ''}
                        </div>
                      </div>
                      ${a.message ? `<div class="attempt-msg">${esc(a.message)}</div>` : ''}
                    </div>`,
                    )
                    .join('')}
                  ${enCurso}
                </div>`
              : `<p class="small muted" style="margin:0;">Sin intentos registrados para este paso.</p>`}
          </div>

          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <h4 class="drawer-block-title" style="margin:0;">Salida</h4>
              ${step.output ? `<button type="button" class="btn btn-ghost btn-sm" id="toggle-raw-json">${rawOpen ? 'Ver vista legible' : 'Ver JSON'}</button>` : ''}
            </div>
            ${rawOpen && step.output
              ? `<pre class="json-pre">${esc(JSON.stringify(step.output, null, 2))}</pre>`
              : renderStepOutputReadable(step, video)}
          </div>
        </div>

        <div class="drawer-footer">
          <button type="button" class="btn btn-ghost" id="drawer-close-foot">Cerrar</button>
          <button type="button" class="btn btn-primary" id="btn-retry-step" ${isBusy ? 'disabled' : ''}>
            ${ICONS.refresh}
            <span>Reintentar desde este paso</span>
          </button>
        </div>
      </aside>
    </div>
  `;

  const close = () => closeDrawer();
  document.getElementById('step-drawer-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'step-drawer-backdrop') close();
  });
  document.getElementById('drawer-close-btn')?.addEventListener('click', close);
  document.getElementById('drawer-close-foot')?.addEventListener('click', close);

  const audioEl = document.getElementById('voice-preview-audio');
  if (audioEl) {
    audioEl.addEventListener('error', () => {
      const fb = document.getElementById('voice-audio-fallback');
      if (fb) fb.hidden = false;
    });
  }

  document.getElementById('toggle-raw-json')?.addEventListener('click', () => {
    if (state.openRawSteps.has(step.step)) state.openRawSteps.delete(step.step);
    else state.openRawSteps.add(step.step);
    renderStepDrawer(state.activeVideo, step.step);
  });

  document.getElementById('btn-retry-step')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `Reintentar desde «${meta.name}»`,
      message: 'Este paso y todos los siguientes se reiniciarán a «pendiente» y el video volverá a la cola de ejecución.',
      confirmLabel: 'Reintentar',
    });
    if (!ok) return;
    try {
      await api(`/api/videos/${encodeURIComponent(video.id)}/retry`, {
        method: 'POST',
        body: { step: step.step },
      });
      toast(`Reiniciado desde «${meta.name}».`);
      closeDrawer();
      await loadAndRenderVideoDetail(video.id);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

function renderChannelAvatar(ch) {
  const initial = (ch.name || ch.service || '?').slice(0, 1).toUpperCase();
  const avUrl = safeUrl(ch.avatar);
  if (avUrl) {
    return `<img class="channel-avatar" src="${esc(avUrl)}" alt="" loading="lazy" data-avatar-fallback="${esc(initial)}" />`;
  }
  return `<span class="channel-avatar" aria-hidden="true">${esc(initial)}</span>`;
}

function wireAvatarFallbacks(container) {
  container.querySelectorAll('img[data-avatar-fallback]').forEach((img) => {
    img.addEventListener('error', () => {
      const span = document.createElement('span');
      span.className = 'channel-avatar';
      span.setAttribute('aria-hidden', 'true');
      span.textContent = img.getAttribute('data-avatar-fallback') || '?';
      img.replaceWith(span);
    });
  });
}

function renderReviewSectionHtml(video) {
  const playerUrl = safeUrl(video.videoUrl);
  const draft = state.reviewDraft;
  const channels = state.bufferChannels;
  const channelsError = state.bufferChannelsError;

  let channelsHtml = '';
  if (channelsError) {
    channelsHtml = `<div class="alert alert-warn">${ICONS.warn}<span>${esc(channelsError)} <a href="#/settings">Ir a Ajustes</a></span></div>`;
  } else if (channels === null) {
    channelsHtml = `<div class="small muted" style="display:flex;align-items:center;gap:8px;"><span class="spinner spinner-sm"></span><span>Cargando canales de Buffer…</span></div>`;
  } else if (!channels.length) {
    channelsHtml = `<div class="alert alert-warn">${ICONS.warn}<span>No se encontraron canales en tu cuenta de Buffer. Comprueba el token en <a href="#/settings">Ajustes</a>.</span></div>`;
  } else {
    channelsHtml = `<div class="channel-list" id="review-channels-list">
      ${channels
        .map((ch) => {
          const checked = draft.selectedChannels.includes(ch.id) ? 'checked' : '';
          return `
            <label class="channel-item">
              <input type="checkbox" name="buffer_channel" value="${esc(ch.id)}" ${checked} />
              ${renderChannelAvatar(ch)}
              <div class="channel-info">
                <div class="channel-name">${esc(ch.name)}</div>
                <div class="xs muted">${esc(ch.service || 'Buffer')}</div>
              </div>
            </label>
          `;
        })
        .join('')}
    </div>`;
  }

  return `
    <section class="card" style="margin-bottom:20px;" aria-label="Revisión y publicación en Buffer">
      <div class="section-heading" style="margin-top:0;">
        <h2>Revisión y publicación</h2>
        <span class="badge status-review"><span class="badge-dot"></span>Listo para aprobar</span>
      </div>

      <div class="review-grid">
        <div class="form-stack">
          <div class="video-player-frame">
            ${playerUrl
              ? `<video controls playsinline preload="metadata" src="${esc(playerUrl)}"></video>`
              : `<div class="small muted" style="padding:20px;text-align:center;">Video no disponible todavía.</div>`}
          </div>
          ${playerUrl
            ? `<a href="${esc(playerUrl)}" download="video-${esc(video.id)}.mp4" class="btn" style="width:100%;">
                ${ICONS.download}<span>Descargar MP4</span>
              </a>`
            : ''}
          <button type="button" class="btn" id="btn-change-voice" style="width:100%;">${ICONS.voice}<span>Cambiar la voz</span></button>
          <button type="button" class="btn" id="btn-change-style" style="width:100%;">${ICONS.refresh}<span>Verlo en estilo «${esc(estiloNombre(otroEstilo(video)))}»</span></button>
        </div>

        <form id="review-publish-form" class="form-stack" novalidate>
          <div class="field">
            <label class="field-label" for="rev-title">Título</label>
            <input id="rev-title" class="input" type="text" value="${esc(draft.title)}" placeholder="Título del video" />
          </div>

          <div class="field">
            <label class="field-label" for="rev-desc">Descripción</label>
            <textarea id="rev-desc" class="textarea" rows="3" placeholder="Descripción breve">${esc(draft.description)}</textarea>
          </div>

          <div class="field">
            <label class="field-label" for="rev-hashtags">Hashtags</label>
            <input id="rev-hashtags" class="input" type="text" value="${esc(draft.hashtagsText)}" placeholder="#viral #curiosidades #shorts" />
            <span class="field-hint">Separados por espacio o coma.</span>
          </div>

          <div class="field">
            <div class="field-label">
              <span>Canales de Buffer</span>
              <button type="button" class="btn btn-ghost btn-sm" id="btn-reload-channels">${ICONS.refresh}<span>Recargar</span></button>
            </div>
            ${channelsHtml}
          </div>

          <div class="field">
            <div class="field-label">
              <label for="rev-post-text">Texto de la publicación</label>
              <button type="button" class="btn btn-ghost btn-sm" id="btn-reset-post-text">Restablecer</button>
            </div>
            <textarea id="rev-post-text" class="textarea" rows="4" placeholder="Texto que se enviará a Buffer">${esc(draft.postText)}</textarea>
          </div>

          <div class="btn-row" style="justify-content:flex-end;">
            <button type="button" class="btn" id="btn-save-meta">Guardar metadatos</button>
            <button type="submit" class="btn btn-primary btn-lg" id="btn-approve-publish">
              ${ICONS.send}<span>Aprobar y publicar ahora</span>
            </button>
          </div>
        </form>
      </div>
    </section>
  `;
}

function renderScriptEditorHtml(video) {
  const draft = state.reviewDraft;
  return `
    <section class="card" aria-label="Editar guion y regenerar">
      <div class="section-heading" style="margin-top:0;">
        <h2>Editar guion</h2>
        <span class="small muted">Los cambios regeneran desde el paso «Escenas»</span>
      </div>

      <div class="form-stack" id="script-editor">
        <div class="field">
          <label class="field-label" for="sc-hook">Gancho inicial</label>
          <textarea id="sc-hook" class="textarea" rows="2">${esc(draft.script.hook)}</textarea>
        </div>

        <div class="field">
          <div class="field-label">
            <span>Escenas (${draft.script.scenes.length})</span>
            <button type="button" class="btn btn-sm" id="btn-add-scene">${ICONS.plus}<span>Añadir escena</span></button>
          </div>
          <div class="scene-editor-list" id="scene-editor-list">
            ${draft.script.scenes
              .map(
                (sc, idx) => `
              <div class="scene-editor-card" data-scene-idx="${idx}">
                <div class="scene-editor-head">
                  <span>Escena ${idx + 1}</span>
                  ${draft.script.scenes.length > 1
                    ? `<button type="button" class="btn btn-ghost btn-icon" data-remove-scene="${idx}" title="Quitar escena" aria-label="Quitar escena ${idx + 1}">${ICONS.trash}</button>`
                    : ''}
                </div>
                <textarea class="textarea" rows="2" data-scene-text="${idx}" placeholder="Texto narrado de la escena">${esc(sc.text)}</textarea>
                <input class="input" type="text" data-scene-keywords="${idx}" value="${esc(sc.keywords)}" placeholder="Objetos para dibujar, en inglés (ej.: rocket, trophy)" />
              </div>`,
              )
              .join('')}
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="sc-cta">Llamada a la acción (CTA)</label>
          <input id="sc-cta" class="input" type="text" value="${esc(draft.script.cta)}" placeholder="Ej.: Sígueme para más curiosidades" />
        </div>

        <div class="btn-row" style="justify-content:flex-end;">
          <button type="button" class="btn btn-primary" id="btn-save-regenerate">
            ${ICONS.refresh}<span>Guardar y volver a generar el video</span>
          </button>
        </div>
      </div>
    </section>
  `;
}

function renderPublishedResultsHtml(video) {
  const playerUrl = safeUrl(video.videoUrl);
  const pubStep = getOrderedSteps(video).find((s) => s.step === 'publish');
  const results = Array.isArray(pubStep?.output?.results) ? pubStep.output.results : [];
  if (!results.length && video.status !== 'published') return '';

  return `
    <section class="card" style="margin-bottom:20px;" aria-label="Resultados de publicación">
      <div class="section-heading" style="margin-top:0;">
        <h2>Resultado de la publicación</h2>
        <span class="badge status-${esc(video.status)}"><span class="badge-dot"></span>${esc(videoStatusLabel(video.status))}</span>
      </div>
      <div class="review-grid">
        <div class="form-stack">
          ${playerUrl
            ? `<div class="video-player-frame"><video controls playsinline preload="metadata" src="${esc(playerUrl)}"></video></div>
               <a href="${esc(playerUrl)}" download="video-${esc(video.id)}.mp4" class="btn" style="width:100%;">${ICONS.download}<span>Descargar MP4</span></a>`
            : `<p class="small muted">Sin archivo de video disponible.</p>`}
        </div>
        <div class="form-stack">
          ${video.title ? `<div><div class="xs muted">Título</div><strong style="font-size:17px;">${esc(video.title)}</strong></div>` : ''}
          ${video.description ? `<div><div class="xs muted">Descripción</div><div class="text-2">${esc(video.description)}</div></div>` : ''}
          ${normalizeHashtagsArray(video.hashtags).length
            ? `<div class="btn-row">${normalizeHashtagsArray(video.hashtags).map((t) => `<span class="chip chip-violet">${esc(t)}</span>`).join('')}</div>`
            : ''}
          <div>
            <h3 class="drawer-block-title" style="margin-top:8px;">Canales de Buffer</h3>
            ${results.length
              ? `<div class="attempt-list">
                  ${results
                    .map((r) => {
                      const ch = state.bufferChannels?.find((c) => c.id === r.channelId);
                      const label = ch ? `${ch.name} (${ch.service})` : r.channelId;
                      return `
                        <div class="attempt-item">
                          <div class="attempt-head">
                            <strong>${esc(label)}</strong>
                            <span class="badge ${r.ok ? 'badge-ok' : 'badge-err'}">${r.ok ? 'Publicado' : 'Error'}</span>
                          </div>
                          ${r.postId ? `<div class="attempt-msg mono">ID de publicación: ${esc(r.postId)}</div>` : ''}
                          ${r.error ? `<div class="attempt-msg" style="color:#fda4af;">${esc(r.error)}</div>` : ''}
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
              : `<p class="small muted">No se registraron canales en la respuesta de publicación.</p>`}
          </div>
        </div>
      </div>
    </section>
  `;
}

function initReviewDraft(video) {
  const script = extractScriptFromVideo(video);
  const hashtagsText = script.hashtags.join(' ');
  const defaultSel = Array.isArray(state.settings?.buffer_channels) ? [...state.settings.buffer_channels] : [];
  state.reviewDraft = {
    videoId: String(video.id),
    title: script.title,
    description: script.description,
    hashtagsText,
    postText: buildDefaultPostText(script.title, script.description, script.hashtags),
    postTextTouched: false,
    selectedChannels: defaultSel,
    script: {
      hook: script.hook,
      scenes: script.scenes,
      cta: script.cta,
    },
  };
}

async function fetchBufferChannelsForReview(videoId) {
  state.bufferChannelsError = null;
  try {
    const res = await api('/api/buffer/channels');
    state.bufferChannels = Array.isArray(res?.channels) ? res.channels : [];
    // Mantener solo IDs existentes si había selección previa
    if (state.reviewDraft && state.reviewDraft.videoId === String(videoId)) {
      const validIds = new Set(state.bufferChannels.map((c) => c.id));
      state.reviewDraft.selectedChannels = state.reviewDraft.selectedChannels.filter((id) => validIds.has(id));
    }
  } catch (err) {
    if (err.status === 401) return;
    state.bufferChannels = [];
    state.bufferChannelsError = err.message;
  }
}

function bindFlowNodeClicks(video) {
  document.querySelectorAll('[data-step-key]').forEach((node) => {
    node.addEventListener('click', () => {
      const key = node.getAttribute('data-step-key');
      state.selectedStepKey = key;
      document.querySelectorAll('[data-step-key]').forEach((n) => n.classList.toggle('selected', n.getAttribute('data-step-key') === key));
      renderStepDrawer(state.activeVideo, key);
    });
  });
}

function paintVideoDetail(video) {
  const playerUrl = safeUrl(video.videoUrl);
  const isPolling = POLLABLE_VIDEO_STATUSES.has(video.status);
  const showReview = video.status === 'review';
  const showScriptEditor = video.status === 'review' || video.status === 'failed';
  const showPublished = video.status === 'published' || Boolean(getOrderedSteps(video).find((s) => s.step === 'publish')?.output?.results?.length);

  if ((showReview || showScriptEditor) && (!state.reviewDraft || state.reviewDraft.videoId !== String(video.id))) {
    initReviewDraft(video);
  }

  renderShell(
    'videoDetail',
    `
    <a href="#/videos" class="back-link">${ICONS.arrowLeft}<span>Volver a Videos</span></a>

    <div class="detail-header">
      <div style="min-width:0;flex:1;">
        <h1 class="page-title" style="word-break:break-word;">${esc(video.title || video.topic || `Video #${video.id}`)}</h1>
        ${video.title && video.topic ? `<p class="page-subtitle">${esc(video.topic)}</p>` : ''}
        <div class="detail-meta" id="detail-status-meta">
          <span class="badge status-${esc(video.status)}">
            <span class="badge-dot" aria-hidden="true"></span>
            ${esc(videoStatusLabel(video.status))}
          </span>
          <span class="chip">${esc(getLanguageName(video.language))}</span>
          ${video.duration ? `<span class="chip">${esc(video.duration)} s</span>` : ''}
          <span class="chip">${esc(estiloNombre(video.estilo))}</span>
          ${video.voice ? `<span class="chip">${esc(voiceName(video.voice))}</span>` : ''}
          <span class="xs muted">${esc(formatDate(video.created_at))}</span>
        </div>
      </div>

      <div class="btn-row">
        ${playerUrl
          ? `<a href="${esc(playerUrl)}" download="video-${esc(video.id)}.mp4" class="btn">${ICONS.download}<span>Descargar MP4</span></a>`
          : ''}
        <button type="button" class="btn btn-danger btn-sm" id="btn-delete-current-video">${ICONS.trash}<span>Eliminar</span></button>
      </div>
    </div>

    ${video.error
      ? `<div class="alert alert-error" style="margin-bottom:18px;" role="alert">${ICONS.warn}<span>${esc(video.error)}</span></div>`
      : ''}

    ${video.status === 'queued'
      ? '<div class="alert alert-warn" style="margin-bottom:18px;"><span>En cola. Se hace un video a la vez: este empezará cuando termine el anterior.</span></div>'
      : ''}

    <section class="flow-canvas" aria-label="Flujo de 8 pasos del video">
      <div class="flow-canvas-bar">
        <span>Pulsa cualquier nodo para ver los intentos, la salida detallada o reintentar desde ese paso.</span>
        <span id="flow-live-indicator">
          ${isPolling
            ? `<span class="flow-live-pill"><span class="badge-dot"></span>Actualizando cada 2 s</span>`
            : `<span>Flujo detenido</span>`}
        </span>
      </div>
      <div class="flow-grid" id="flow-grid">
        ${renderFlowGridHtml(video)}
      </div>
    </section>

    <div id="detail-review-mount">
      ${showReview ? renderReviewSectionHtml(video) : ''}
      ${!showReview && showPublished ? renderPublishedResultsHtml(video) : ''}
      ${showScriptEditor ? renderScriptEditorHtml(video) : ''}
    </div>
    `,
  );

  bindFlowNodeClicks(video);
  wireAvatarFallbacks(appEl);

  document.getElementById('btn-delete-current-video')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Eliminar video',
      message: 'Se eliminará este video y todos sus archivos en disco. Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/videos/${encodeURIComponent(video.id)}`, { method: 'DELETE' });
      toast('Video eliminado.');
      stopPolling();
      closeDrawer();
      navigate('#/videos');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  if (showReview) {
    bindReviewFormEvents(video);
  }
  if (showScriptEditor) {
    bindScriptEditorEvents(video);
  }

  if (state.selectedStepKey) {
    renderStepDrawer(video, state.selectedStepKey);
  }
}

function bindReviewFormEvents(video) {
  document.getElementById('btn-change-style')?.addEventListener('click', async () => {
    const otro = otroEstilo(video);
    const ok = await confirmDialog({
      title: `Pasarlo a «${estiloNombre(otro)}»`,
      message: 'Se vuelve a dibujar con el mismo guion y la misma voz, y sustituye a este video. No gasta cuota de las IA. Tarda unos minutos.',
      confirmLabel: 'Cambiar estilo',
    });
    if (!ok) return;
    try {
      await api(`/api/videos/${encodeURIComponent(video.id)}`, { method: 'PATCH', body: { estilo: otro } });
      await api(`/api/videos/${encodeURIComponent(video.id)}/retry`, { method: 'POST', body: { step: 'render' } });
      toast('Dibujando el video con el otro estilo…');
      state.reviewDraft = null;
      await loadAndRenderVideoDetail(video.id);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  document.getElementById('btn-change-voice')?.addEventListener('click', async () => {
    const v = await chooseVoice(video.language, video.voice || '');
    if (!v) return;
    const ok = await confirmDialog({
      title: `Cambiar la voz a ${v.name}`,
      message: 'Se volverán a generar la voz y la animación con el mismo guion. Tarda unos minutos.',
      confirmLabel: 'Cambiar voz',
    });
    if (!ok) return;
    try {
      await api(`/api/videos/${encodeURIComponent(video.id)}`, { method: 'PATCH', body: { voice: v.id } });
      await api(`/api/videos/${encodeURIComponent(video.id)}/retry`, { method: 'POST', body: { step: 'voice' } });
      toast('Regenerando el video con la voz nueva…');
      state.reviewDraft = null;
      await loadAndRenderVideoDetail(video.id);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  const draft = state.reviewDraft;
  const titleEl = document.getElementById('rev-title');
  const descEl = document.getElementById('rev-desc');
  const tagsEl = document.getElementById('rev-hashtags');
  const postTextEl = document.getElementById('rev-post-text');
  const resetTextBtn = document.getElementById('btn-reset-post-text');
  const reloadChannelsBtn = document.getElementById('btn-reload-channels');
  const saveMetaBtn = document.getElementById('btn-save-meta');
  const form = document.getElementById('review-publish-form');
  const approveBtn = document.getElementById('btn-approve-publish');

  const syncAutoPostText = () => {
    if (!draft.postTextTouched) {
      draft.postText = buildDefaultPostText(draft.title, draft.description, draft.hashtagsText);
      if (postTextEl) postTextEl.value = draft.postText;
    }
  };

  titleEl?.addEventListener('input', () => {
    draft.title = titleEl.value;
    syncAutoPostText();
  });
  descEl?.addEventListener('input', () => {
    draft.description = descEl.value;
    syncAutoPostText();
  });
  tagsEl?.addEventListener('input', () => {
    draft.hashtagsText = tagsEl.value;
    syncAutoPostText();
  });
  postTextEl?.addEventListener('input', () => {
    draft.postText = postTextEl.value;
    draft.postTextTouched = true;
  });
  resetTextBtn?.addEventListener('click', () => {
    draft.postTextTouched = false;
    syncAutoPostText();
  });

  document.querySelectorAll('input[name="buffer_channel"]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const checked = Array.from(document.querySelectorAll('input[name="buffer_channel"]:checked')).map((el) => el.value);
      draft.selectedChannels = checked;
    });
  });

  reloadChannelsBtn?.addEventListener('click', async () => {
    reloadChannelsBtn.disabled = true;
    await fetchBufferChannelsForReview(video.id);
    if (state.activeVideo && String(state.activeVideo.id) === String(video.id)) {
      paintVideoDetail(state.activeVideo);
    }
  });

  saveMetaBtn?.addEventListener('click', async () => {
    saveMetaBtn.disabled = true;
    try {
      await api(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: 'PATCH',
        body: {
          title: draft.title.trim(),
          description: draft.description.trim(),
          hashtags: normalizeHashtagsArray(draft.hashtagsText),
        },
      });
      toast('Metadatos guardados.');
      state.activeVideo.title = draft.title.trim();
      state.activeVideo.description = draft.description.trim();
      state.activeVideo.hashtags = normalizeHashtagsArray(draft.hashtagsText);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      saveMetaBtn.disabled = false;
    }
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!draft.selectedChannels.length) {
      toast('Selecciona al menos un canal de Buffer.', 'warn');
      return;
    }
    approveBtn.disabled = true;
    approveBtn.innerHTML = `<span class="spinner spinner-sm"></span><span>Publicando…</span>`;
    try {
      await api(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: 'PATCH',
        body: {
          title: draft.title.trim(),
          description: draft.description.trim(),
          hashtags: normalizeHashtagsArray(draft.hashtagsText),
        },
      });
      await api(`/api/videos/${encodeURIComponent(video.id)}/approve`, {
        method: 'POST',
        body: {
          channels: draft.selectedChannels,
          text: draft.postText.trim(),
        },
      });
      toast('Publicación enviada a Buffer.');
      await loadAndRenderVideoDetail(video.id);
    } catch (err) {
      toast(err.message, 'error');
      approveBtn.disabled = false;
      approveBtn.innerHTML = `${ICONS.send}<span>Aprobar y publicar en Buffer</span>`;
    }
  });
}

function bindScriptEditorEvents(video) {
  const draft = state.reviewDraft;
  const hookEl = document.getElementById('sc-hook');
  const ctaEl = document.getElementById('sc-cta');
  const addBtn = document.getElementById('btn-add-scene');
  const saveRegenBtn = document.getElementById('btn-save-regenerate');

  const syncSceneInputs = () => {
    document.querySelectorAll('[data-scene-text]').forEach((el) => {
      const idx = Number(el.getAttribute('data-scene-text'));
      if (draft.script.scenes[idx]) draft.script.scenes[idx].text = el.value;
    });
    document.querySelectorAll('[data-scene-keywords]').forEach((el) => {
      const idx = Number(el.getAttribute('data-scene-keywords'));
      if (draft.script.scenes[idx]) draft.script.scenes[idx].keywords = el.value;
    });
    if (hookEl) draft.script.hook = hookEl.value;
    if (ctaEl) draft.script.cta = ctaEl.value;
  };

  hookEl?.addEventListener('input', () => { draft.script.hook = hookEl.value; });
  ctaEl?.addEventListener('input', () => { draft.script.cta = ctaEl.value; });
  document.querySelectorAll('[data-scene-text]').forEach((el) => {
    el.addEventListener('input', () => {
      draft.script.scenes[Number(el.getAttribute('data-scene-text'))].text = el.value;
    });
  });
  document.querySelectorAll('[data-scene-keywords]').forEach((el) => {
    el.addEventListener('input', () => {
      draft.script.scenes[Number(el.getAttribute('data-scene-keywords'))].keywords = el.value;
    });
  });

  addBtn?.addEventListener('click', () => {
    syncSceneInputs();
    draft.script.scenes.push({ text: '', keywords: '' });
    paintVideoDetail(state.activeVideo);
  });

  document.querySelectorAll('[data-remove-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncSceneInputs();
      const idx = Number(btn.getAttribute('data-remove-scene'));
      draft.script.scenes.splice(idx, 1);
      paintVideoDetail(state.activeVideo);
    });
  });

  saveRegenBtn?.addEventListener('click', async () => {
    syncSceneInputs();
    const cleanScenes = draft.script.scenes
      .map((s) => ({
        text: s.text.trim(),
        keywords: s.keywords
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      }))
      .filter((s) => s.text.length > 0);

    if (!cleanScenes.length) {
      toast('El guion debe tener al menos una escena con texto.', 'warn');
      return;
    }

    const ok = await confirmDialog({
      title: 'Guardar y volver a generar',
      message: 'Se guardará el guion editado y se volverán a generar las escenas, la voz, los subtítulos y la animación.',
      confirmLabel: 'Guardar y regenerar',
    });
    if (!ok) return;

    saveRegenBtn.disabled = true;
    saveRegenBtn.innerHTML = `<span class="spinner spinner-sm"></span><span>Guardando…</span>`;
    try {
      const scriptPayload = {
        hook: draft.script.hook.trim(),
        scenes: cleanScenes,
        cta: draft.script.cta.trim(),
        title: draft.title.trim(),
        description: draft.description.trim(),
        hashtags: normalizeHashtagsArray(draft.hashtagsText),
      };
      await api(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: 'PATCH',
        body: { script: scriptPayload },
      });
      await api(`/api/videos/${encodeURIComponent(video.id)}/retry`, {
        method: 'POST',
        body: { step: 'visuals' },
      });
      toast('Guion guardado. Regenerando el video…');
      state.reviewDraft = null;
      await loadAndRenderVideoDetail(video.id);
    } catch (err) {
      toast(err.message, 'error');
      saveRegenBtn.disabled = false;
      saveRegenBtn.innerHTML = `${ICONS.refresh}<span>Guardar y volver a generar el video</span>`;
    }
  });
}

function scheduleVideoPoll(videoId) {
  stopPolling();
  state.pollVideoId = String(videoId);
  state.pollTimer = setTimeout(async () => {
    if (state.pollVideoId !== String(videoId)) return;
    if (parseRoute(window.location.hash).name !== 'videoDetail') {
      stopPolling();
      return;
    }
    try {
      const updated = await api(`/api/videos/${encodeURIComponent(videoId)}`);
      if (state.pollVideoId !== String(videoId)) return;
      const prevStatus = state.activeVideo?.status;
      state.activeVideo = updated;

      if (POLLABLE_VIDEO_STATUSES.has(updated.status)) {
        // Actualización ligera del flujo para no perder foco ni scroll
        const flowGrid = document.getElementById('flow-grid');
        if (flowGrid) {
          flowGrid.innerHTML = renderFlowGridHtml(updated);
          bindFlowNodeClicks(updated);
        }
        const metaWrap = document.getElementById('detail-status-meta');
        if (metaWrap) {
          const badge = metaWrap.querySelector('.badge');
          if (badge) {
            badge.className = `badge status-${updated.status}`;
            badge.innerHTML = `<span class="badge-dot" aria-hidden="true"></span>${esc(videoStatusLabel(updated.status))}`;
          }
        }
        if (state.selectedStepKey) {
          renderStepDrawer(updated, state.selectedStepKey);
        }
        if (prevStatus !== updated.status) {
          paintVideoDetail(updated);
        }
        scheduleVideoPoll(videoId);
      } else {
        stopPolling();
        if (updated.status === 'review') {
          state.reviewDraft = null;
          paintVideoDetail(updated);
          await fetchBufferChannelsForReview(updated.id);
          if (state.activeVideo && String(state.activeVideo.id) === String(updated.id)) {
            paintVideoDetail(state.activeVideo);
          }
        } else {
          paintVideoDetail(updated);
        }
      }
    } catch (err) {
      if (err.status === 401 || err.status === 404) {
        stopPolling();
        return;
      }
      scheduleVideoPoll(videoId);
    }
  }, 2000);
}

async function loadAndRenderVideoDetail(videoId) {
  stopPolling();
  renderLoadingInShell('videoDetail', 'Cargando flujo del video…');
  try {
    await loadCommonData();
    const video = await api(`/api/videos/${encodeURIComponent(videoId)}`);
    state.activeVideo = video;
    state.reviewDraft = null;
    paintVideoDetail(video);

    if (video.status === 'review') {
      await fetchBufferChannelsForReview(video.id);
      if (state.activeVideo && String(state.activeVideo.id) === String(video.id)) {
        paintVideoDetail(state.activeVideo);
      }
    } else if (POLLABLE_VIDEO_STATUSES.has(video.status)) {
      scheduleVideoPoll(video.id);
    }
  } catch (err) {
    if (err.status === 401) return;
    renderShell(
      'videoDetail',
      `<a href="#/videos" class="back-link">${ICONS.arrowLeft}<span>Volver a Videos</span></a>
       <div class="alert alert-error">${ICONS.warn}<span>${esc(err.message)}</span></div>`,
    );
  }
}

// ---------------------------------------------------------------------------
// Pantalla: #/ai (Panel de IA — rotación de proveedores y credenciales)
// ---------------------------------------------------------------------------
function credStatusChip(cred) {
  if (!cred.enabled) {
    return `<span class="badge status-pending">Desactivada</span>`;
  }
  if (isFutureIso(cred.exhaustedUntil)) {
    return `<span class="badge badge-warn" title="Agotada hasta ${esc(formatDate(cred.exhaustedUntil))}">Agotada hasta ${esc(formatTimeHHMM(cred.exhaustedUntil))}</span>`;
  }
  if (cred.lastError) {
    const short = String(cred.lastError).length > 36 ? `${String(cred.lastError).slice(0, 36)}…` : String(cred.lastError);
    return `<span class="badge badge-err" title="${esc(cred.lastError)}">Error: ${esc(short)}</span>`;
  }
  return `<span class="badge badge-ok"><span class="badge-dot"></span>Activa</span>`;
}

function renderCredFormHtml({ sectionKey, providerId, catProvider, mode, cred }) {
  const options = Array.isArray(catProvider?.options) ? catProvider.options : [];
  const needsKey = catProvider?.needsKey !== false;
  const currentOpts = cred?.options || {};
  const formId = `cred-form-${sectionKey}-${providerId}`;
  return `
    <form class="cred-form-inline" id="${esc(formId)}" data-cred-form="${esc(mode)}" data-section="${esc(sectionKey)}" data-provider="${esc(providerId)}" ${cred ? `data-cred-id="${esc(cred.id)}"` : ''}>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <strong class="small">${mode === 'edit' ? `Editar credencial «${esc(cred?.label || '')}»` : `Añadir credencial para ${esc(catProvider?.name || providerId)}`}</strong>
        <button type="button" class="btn btn-ghost btn-icon" data-cancel-cred-form="${esc(sectionKey)}:${esc(providerId)}" aria-label="Cancelar">${ICONS.x}</button>
      </div>

      <div class="form-grid-2">
        <div class="field">
          <label class="field-label" for="${esc(formId)}-label">Etiqueta</label>
          <input id="${esc(formId)}-label" class="input" name="label" type="text" value="${esc(cred?.label || '')}" placeholder="Ej.: Cuenta principal" required />
        </div>
        ${needsKey
          ? `<div class="field">
              <label class="field-label" for="${esc(formId)}-secret">Clave de API ${mode === 'edit' ? '<span class="xs muted">(vacío = mantener)</span>' : ''}</label>
              <input id="${esc(formId)}-secret" class="input" name="secret" type="password" autocomplete="new-password" placeholder="${mode === 'edit' ? 'Déjalo vacío para mantener la actual' : 'Pega la clave secreta'}" ${mode === 'add' ? 'required' : ''} />
            </div>`
          : `<div class="field" style="justify-content:center;"><span class="chip chip-cyan">No necesita clave</span></div>`}
      </div>

      ${options.length
        ? `<div class="form-grid-2">
            ${options
              .map(
                (opt) => `
              <div class="field">
                <label class="field-label" for="${esc(formId)}-opt-${esc(opt.key)}">${esc(opt.label || opt.key)}</label>
                <input
                  id="${esc(formId)}-opt-${esc(opt.key)}"
                  class="input"
                  name="opt_${esc(opt.key)}"
                  type="text"
                  value="${esc(currentOpts[opt.key] || '')}"
                  placeholder="${esc(opt.placeholder || '')}"
                />
              </div>`,
              )
              .join('')}
          </div>`
        : ''}

      <div class="btn-row" style="justify-content:flex-end;">
        <button type="button" class="btn btn-sm" data-cancel-cred-form="${esc(sectionKey)}:${esc(providerId)}">Cancelar</button>
        <button type="submit" class="btn btn-primary btn-sm">${mode === 'edit' ? 'Guardar cambios' : 'Guardar credencial'}</button>
      </div>
    </form>
  `;
}

function paintAiScreen() {
  const sections = state.ai?.sections || [];

  const jumpBar = sections.length
    ? `<nav class="ai-jump-bar" aria-label="Saltar a sección">
        ${sections.map((s) => `<button type="button" class="filter-pill" data-jump-sec="${esc(s.key)}">${esc(s.name)}</button>`).join('')}
      </nav>`
    : '';

  const sectionsHtml = sections.length
    ? sections
        .map((sec) => {
          const providers = sec.providers || [];
          return `
            <section class="ai-section" id="ai-sec-${esc(sec.key)}" data-ai-section="${esc(sec.key)}">
              <div class="ai-section-head">
                <h2>${esc(sec.name)}</h2>
                <span class="small muted">Si una credencial agota su cuota pasa a la siguiente</span>
              </div>

              <div class="provider-list" data-provider-list="${esc(sec.key)}">
                ${providers
                  .map((prov, pIdx) => {
                    const cat = getProviderCatalog(prov.id);
                    const creds = prov.credentials || [];
                    const formKey = `${sec.key}:${prov.id}`;
                    const openForm = state.aiOpenForms.get(formKey);
                    const sharedSections = (cat?.steps || []).length > 1;
                    const signupUrl = safeUrl(cat?.signupUrl);
                    const hasOptions = Array.isArray(cat?.options) && cat.options.length > 0;

                    return `
                      <article
                        class="provider-card ${prov.enabled ? '' : 'disabled'}"
                        draggable="true"
                        data-prov-card="${esc(prov.id)}"
                        data-prov-sec="${esc(sec.key)}"
                        data-prov-idx="${pIdx}"
                      >
                        <div class="provider-head">
                          <div class="provider-title-row">
                            <span class="drag-handle" title="Arrastra para reordenar" aria-hidden="true">${ICONS.grip}</span>
                            <span class="priority-badge">#${pIdx + 1}</span>
                            <h3 class="provider-name">${esc(prov.name || cat?.name || prov.id)}</h3>
                            ${!prov.needsKey ? `<span class="chip chip-cyan">No necesita clave</span>` : ''}
                            ${prov.keyFrom ? `<span class="chip chip-cyan" title="Usa las mismas claves que ${esc(prov.keyFromName || prov.keyFrom)}">Usa las claves de ${esc(prov.keyFromName || prov.keyFrom)}</span>` : ''}
                            ${sharedSections ? `<span class="chip" title="Las credenciales se comparten en todas las secciones de este proveedor">Compartido</span>` : ''}
                          </div>

                          <div class="provider-controls">
                            <button type="button" class="btn btn-ghost btn-icon" data-prov-move="up" data-sec="${esc(sec.key)}" data-idx="${pIdx}" ${pIdx === 0 ? 'disabled' : ''} aria-label="Subir proveedor ${esc(prov.name)}">${ICONS.up}</button>
                            <button type="button" class="btn btn-ghost btn-icon" data-prov-move="down" data-sec="${esc(sec.key)}" data-idx="${pIdx}" ${pIdx === providers.length - 1 ? 'disabled' : ''} aria-label="Bajar proveedor ${esc(prov.name)}">${ICONS.down}</button>
                            <label class="switch" title="${prov.enabled ? 'Desactivar proveedor' : 'Activar proveedor'}">
                              <input type="checkbox" data-prov-toggle="${esc(prov.id)}" data-sec="${esc(sec.key)}" ${prov.enabled ? 'checked' : ''} aria-label="Activar ${esc(prov.name)} en ${esc(sec.name)}" />
                              <span class="switch-track"></span>
                            </label>
                          </div>
                        </div>

                        ${(cat?.help || signupUrl)
                          ? `<div class="provider-help">
                              ${cat?.help ? `<span>${esc(cat.help)}</span>` : ''}
                              ${signupUrl ? `<a href="${esc(signupUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:4px;">Conseguir clave gratis ${ICONS.external}</a>` : ''}
                            </div>`
                          : ''}

                        <div class="cred-list">
                          ${creds.length
                            ? creds
                                .map((cred, cIdx) => {
                                  const exhausted = isFutureIso(cred.exhaustedUntil);
                                  const testKey = `${sec.key}:${cred.id}`;
                                  const testRes = state.aiTestResults.get(testKey);
                                  return `
                                    <div class="cred-row">
                                      <div class="cred-row-top">
                                        <div class="cred-info">
                                          <label class="switch switch-sm" title="${cred.enabled ? 'Desactivar credencial' : 'Activar credencial'}">
                                            <input type="checkbox" data-cred-toggle="${esc(cred.id)}" ${cred.enabled ? 'checked' : ''} aria-label="Activar credencial ${esc(cred.label)}" />
                                            <span class="switch-track"></span>
                                          </label>
                                          <span class="cred-label">${esc(cred.label)}</span>
                                          ${prov.needsKey
                                            ? `<span class="cred-masked">${esc(cred.masked || '••••')}</span>`
                                            : `<span class="xs muted">No necesita clave</span>`}
                                          ${credStatusChip(cred)}
                                          <span class="xs muted" title="Usos hoy">${esc(cred.usesToday ?? 0)} usos hoy${cred.failuresToday ? ` · ${esc(cred.failuresToday)} fallos` : ''}</span>
                                        </div>

                                        <div class="cred-actions">
                                          <button type="button" class="btn btn-ghost btn-icon" data-cred-move="up" data-prov="${esc(prov.id)}" data-sec="${esc(sec.key)}" data-cidx="${cIdx}" ${cIdx === 0 ? 'disabled' : ''} aria-label="Subir credencial ${esc(cred.label)}">${ICONS.up}</button>
                                          <button type="button" class="btn btn-ghost btn-icon" data-cred-move="down" data-prov="${esc(prov.id)}" data-sec="${esc(sec.key)}" data-cidx="${cIdx}" ${cIdx === creds.length - 1 ? 'disabled' : ''} aria-label="Bajar credencial ${esc(cred.label)}">${ICONS.down}</button>
                                          <button type="button" class="btn btn-sm" data-cred-test="${esc(cred.id)}" data-sec="${esc(sec.key)}">Probar</button>
                                          ${exhausted ? `<button type="button" class="btn btn-sm" data-cred-reset="${esc(cred.id)}" data-sec="${esc(sec.key)}">Reactivar</button>` : ''}
                                          ${prov.keyFrom ? '' : `<button type="button" class="btn btn-sm" data-cred-edit="${esc(cred.id)}" data-prov="${esc(prov.id)}" data-sec="${esc(sec.key)}">${ICONS.edit}<span>Editar</span></button>`}
                                          ${prov.keyFrom ? '' : `<button type="button" class="btn btn-danger btn-icon" data-cred-del="${esc(cred.id)}" data-cred-label="${esc(cred.label)}" data-prov-name="${esc(prov.name)}" aria-label="Borrar credencial ${esc(cred.label)}">${ICONS.trash}</button>`}
                                        </div>
                                      </div>

                                      ${testRes
                                        ? `<div class="cred-test-result ${testRes.ok ? 'ok' : 'err'}">
                                            <strong>${testRes.ok ? '✓ OK' : '✗ Error'}</strong>
                                            ${testRes.ms !== undefined ? ` · <span class="mono">${esc(testRes.ms)} ms</span>` : ''}
                                            ${testRes.message ? ` — ${esc(testRes.message)}` : ''}
                                          </div>`
                                        : ''}
                                    </div>
                                  `;
                                })
                                .join('')
                            : `<p class="xs muted" style="margin:2px 0;">${prov.keyFrom
                                ? `Añade una clave de ${esc(prov.keyFromName || prov.keyFrom)} (por ejemplo en la sección Guion) y se usará aquí también.`
                                : 'Sin credenciales configuradas para este proveedor.'}</p>`}
                        </div>

                        ${prov.keyFrom
                          ? `<p class="xs muted" style="margin:6px 0 0;">Las claves se gestionan en ${esc(prov.keyFromName || prov.keyFrom)}. Aquí solo puedes probarlas, reordenarlas o activarlas.</p>`
                          : openForm
                          ? renderCredFormHtml({
                              sectionKey: sec.key,
                              providerId: prov.id,
                              catProvider: cat,
                              mode: openForm.mode,
                              cred: openForm.mode === 'edit' ? creds.find((c) => String(c.id) === String(openForm.credId)) : null,
                            })
                          : (prov.needsKey || hasOptions)
                            ? `<div class="btn-row" style="justify-content:space-between;">
                                <span class="xs muted">${sharedSections ? `Las claves se comparten entre todas las secciones de ${esc(prov.name)}.` : ''}</span>
                                <button type="button" class="btn btn-sm" data-open-add-cred="${esc(prov.id)}" data-sec="${esc(sec.key)}">${ICONS.plus}<span>Añadir credencial</span></button>
                              </div>`
                            : ''}
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `;
        })
        .join('')
    : `<div class="empty-state"><h3>No se encontraron secciones de IA</h3><p>Comprueba la respuesta de <code>/api/ai</code>.</p></div>`;

  renderShell(
    'ai',
    `
    <div class="page-header">
      <div>
        <h1 class="page-title">Panel de IA y rotación</h1>
        <p class="page-subtitle">Si una credencial agota su cuota pasa a la siguiente. Las claves se comparten entre todas las secciones de un mismo proveedor.</p>
      </div>
      <button type="button" class="btn btn-sm" id="btn-refresh-ai">${ICONS.refresh}<span>Actualizar</span></button>
    </div>

    ${jumpBar}
    ${sectionsHtml}
    `,
  );

  // Jump tabs
  document.querySelectorAll('[data-jump-sec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(`ai-sec-${btn.getAttribute('data-jump-sec')}`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  document.getElementById('btn-refresh-ai')?.addEventListener('click', async () => {
    await refreshAiAndPaint();
    toast('Estado de proveedores actualizado.');
  });

  // Guardar orden de proveedores
  const saveProviderOrder = async (secKey, providers) => {
    try {
      await api(`/api/ai/${encodeURIComponent(secKey)}/order`, {
        method: 'PUT',
        body: { providers: providers.map((p) => ({ id: p.id, enabled: Boolean(p.enabled) })) },
      });
      await refreshAiAndPaint();
    } catch (err) {
      toast(err.message, 'error');
      await refreshAiAndPaint();
    }
  };

  // Toggle proveedor
  document.querySelectorAll('[data-prov-toggle]').forEach((chk) => {
    chk.addEventListener('change', async () => {
      const secKey = chk.getAttribute('data-sec');
      const provId = chk.getAttribute('data-prov-toggle');
      const sec = state.ai.sections.find((s) => s.key === secKey);
      if (!sec) return;
      const updated = sec.providers.map((p) => (p.id === provId ? { ...p, enabled: chk.checked } : p));
      await saveProviderOrder(secKey, updated);
    });
  });

  // Subir / bajar proveedor
  document.querySelectorAll('[data-prov-move]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const dir = btn.getAttribute('data-prov-move');
      const secKey = btn.getAttribute('data-sec');
      const idx = Number(btn.getAttribute('data-idx'));
      const sec = state.ai.sections.find((s) => s.key === secKey);
      if (!sec) return;
      const list = [...sec.providers];
      const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= list.length) return;
      [list[idx], list[targetIdx]] = [list[targetIdx], list[idx]];
      await saveProviderOrder(secKey, list);
    });
  });

  // Drag & drop de proveedores dentro de la misma sección
  let dragCtx = null;
  document.querySelectorAll('[data-prov-card]').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest('input, button, textarea, form')) {
        e.preventDefault();
        return;
      }
      dragCtx = {
        secKey: card.getAttribute('data-prov-sec'),
        idx: Number(card.getAttribute('data-prov-idx')),
      };
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      document.querySelectorAll('.provider-card.drag-over').forEach((el) => el.classList.remove('drag-over'));
      dragCtx = null;
    });
    card.addEventListener('dragover', (e) => {
      if (!dragCtx || dragCtx.secKey !== card.getAttribute('data-prov-sec')) return;
      e.preventDefault();
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', () => {
      card.classList.remove('drag-over');
    });
    card.addEventListener('drop', async (e) => {
      if (!dragCtx || dragCtx.secKey !== card.getAttribute('data-prov-sec')) return;
      e.preventDefault();
      card.classList.remove('drag-over');
      const toIdx = Number(card.getAttribute('data-prov-idx'));
      const fromIdx = dragCtx.idx;
      if (toIdx === fromIdx) return;
      const sec = state.ai.sections.find((s) => s.key === dragCtx.secKey);
      if (!sec) return;
      const list = [...sec.providers];
      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      dragCtx = null;
      await saveProviderOrder(sec.key, list);
    });
  });

  // Abrir formulario Añadir credencial
  document.querySelectorAll('[data-open-add-cred]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const provId = btn.getAttribute('data-open-add-cred');
      const secKey = btn.getAttribute('data-sec');
      state.aiOpenForms.set(`${secKey}:${provId}`, { mode: 'add' });
      paintAiScreen();
    });
  });

  // Abrir formulario Editar credencial
  document.querySelectorAll('[data-cred-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const credId = btn.getAttribute('data-cred-edit');
      const provId = btn.getAttribute('data-prov');
      const secKey = btn.getAttribute('data-sec');
      state.aiOpenForms.set(`${secKey}:${provId}`, { mode: 'edit', credId });
      paintAiScreen();
    });
  });

  // Cancelar formulario credencial
  document.querySelectorAll('[data-cancel-cred-form]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.aiOpenForms.delete(btn.getAttribute('data-cancel-cred-form'));
      paintAiScreen();
    });
  });

  // Enviar formulario añadir / editar credencial
  document.querySelectorAll('[data-cred-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mode = form.getAttribute('data-cred-form');
      const secKey = form.getAttribute('data-section');
      const provId = form.getAttribute('data-provider');
      const credId = form.getAttribute('data-cred-id');
      const cat = getProviderCatalog(provId);
      const label = form.label.value.trim();
      if (!label) {
        toast('Introduce una etiqueta para la credencial.', 'warn');
        return;
      }
      const options = {};
      for (const opt of cat?.options || []) {
        const input = form.elements[`opt_${opt.key}`];
        if (input && input.value.trim()) options[opt.key] = input.value.trim();
      }
      const secretVal = form.secret ? form.secret.value.trim() : '';

      try {
        if (mode === 'add') {
          await api('/api/credentials', {
            method: 'POST',
            body: { provider_id: provId, label, secret: secretVal, options },
          });
          toast('Credencial añadida.');
        } else {
          const patch = { label, options };
          if (secretVal) patch.secret = secretVal;
          await api(`/api/credentials/${encodeURIComponent(credId)}`, {
            method: 'PATCH',
            body: patch,
          });
          toast('Credencial actualizada.');
        }
        state.aiOpenForms.delete(`${secKey}:${provId}`);
        await refreshAiAndPaint();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Toggle credencial
  document.querySelectorAll('[data-cred-toggle]').forEach((chk) => {
    chk.addEventListener('change', async () => {
      const id = chk.getAttribute('data-cred-toggle');
      try {
        await api(`/api/credentials/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: { enabled: chk.checked },
        });
        await refreshAiAndPaint();
      } catch (err) {
        toast(err.message, 'error');
        await refreshAiAndPaint();
      }
    });
  });

  // Reordenar credenciales dentro de proveedor
  document.querySelectorAll('[data-cred-move]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const dir = btn.getAttribute('data-cred-move');
      const secKey = btn.getAttribute('data-sec');
      const provId = btn.getAttribute('data-prov');
      const cIdx = Number(btn.getAttribute('data-cidx'));
      const sec = state.ai.sections.find((s) => s.key === secKey);
      const prov = sec?.providers?.find((p) => p.id === provId);
      if (!prov) return;
      const ids = prov.credentials.map((c) => c.id);
      const target = dir === 'up' ? cIdx - 1 : cIdx + 1;
      if (target < 0 || target >= ids.length) return;
      [ids[cIdx], ids[target]] = [ids[target], ids[cIdx]];
      try {
        await api('/api/credentials/order', {
          method: 'PUT',
          body: { provider_id: provId, ids },
        });
        await refreshAiAndPaint();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Probar credencial
  document.querySelectorAll('[data-cred-test]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-cred-test');
      const secKey = btn.getAttribute('data-sec');
      const testKey = `${secKey}:${id}`;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner spinner-sm"></span>`;
      try {
        const res = await api(`/api/credentials/${encodeURIComponent(id)}/test`, {
          method: 'POST',
          body: { section: secKey },
        });
        state.aiTestResults.set(testKey, {
          ok: Boolean(res?.ok),
          message: res?.message || (res?.ok ? 'Conexión correcta' : 'Error al probar'),
          ms: res?.ms,
        });
        await refreshAiAndPaint();
      } catch (err) {
        state.aiTestResults.set(testKey, { ok: false, message: err.message });
        paintAiScreen();
      }
    });
  });

  // Reactivar credencial agotada
  document.querySelectorAll('[data-cred-reset]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-cred-reset');
      const secKey = btn.getAttribute('data-sec');
      try {
        await api(`/api/credentials/${encodeURIComponent(id)}/reset`, {
          method: 'POST',
          body: { section: secKey },
        });
        toast('Credencial reactivada.');
        await refreshAiAndPaint();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Borrar credencial
  document.querySelectorAll('[data-cred-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-cred-del');
      const label = btn.getAttribute('data-cred-label');
      const provName = btn.getAttribute('data-prov-name');
      const ok = await confirmDialog({
        title: `Borrar credencial «${label}»`,
        message: `Esta credencial se eliminará de todas las secciones donde aparece ${provName}.`,
        confirmLabel: 'Borrar',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/api/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('Credencial eliminada.');
        await refreshAiAndPaint();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
}

async function refreshAiAndPaint() {
  try {
    state.ai = await api('/api/ai');
    paintAiScreen();
  } catch (err) {
    if (err.status === 401) return;
    toast(err.message, 'error');
  }
}

async function renderAi() {
  stopPolling();
  closeDrawer();
  renderLoadingInShell('ai', 'Cargando proveedores de IA…');
  try {
    await loadCommonData({ force: true });
    paintAiScreen();
  } catch (err) {
    if (err.status === 401) return;
    renderShell('ai', `<div class="alert alert-error">${ICONS.warn}<span>${esc(err.message)}</span></div>`);
  }
}

// ---------------------------------------------------------------------------
// Pantalla: #/settings (Ajustes)
// ---------------------------------------------------------------------------
async function renderSettings() {
  stopPolling();
  closeDrawer();
  renderLoadingInShell('settings', 'Cargando ajustes…');
  try {
    await loadCommonData({ force: true });
  } catch (err) {
    if (err.status === 401) return;
    renderShell('settings', `<div class="alert alert-error">${ICONS.warn}<span>${esc(err.message)}</span></div>`);
    return;
  }

  let selectedChannels = Array.isArray(state.settings?.buffer_channels) ? [...state.settings.buffer_channels] : [];
  let prog = null;
  try { prog = await api('/api/programacion'); } catch (err) { if (err.status === 401) return; }

  const horarioHtml = () => {
    if (!prog) return '';
    const c = prog.config; const zona = c.desde ? c.zona : (Intl.DateTimeFormat().resolvedOptions().timeZone || c.zona);
    return `
      <form id="prog-form" class="card form-stack" novalidate>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <h2 style="margin:0;font-size:17px;">Videos automáticos</h2>
          <span class="badge ${c.activo ? 'badge-ok' : 'status-pending'}"><span class="badge-dot"></span>${c.activo ? `Activo · ${esc(c.horas.join(' y '))}` : 'Apagado'}</span>
        </div>
        <p class="small muted" style="margin:0;">A cada hora elegida, fv2 busca un dato curioso nuevo, lo investiga y crea el video. El video sale cuando termina de dibujarse, unos 20 o 30 minutos después.</p>
        <div>
          <div class="toggle-row">
            <div><div class="toggle-row-title">Crear videos con horario</div></div>
            <label class="switch"><input type="checkbox" id="prog-activo" ${c.activo ? 'checked' : ''} aria-label="Crear videos con horario" /><span class="switch-track"></span></label>
          </div>
          <div class="toggle-row">
            <div><div class="toggle-row-title">Publicarlos sin mi aprobación</div>
            <div class="toggle-row-desc">Van de inmediato a tus canales por defecto de Buffer. Si una cifra del guion no aparece en la investigación, ese video espera tu revisión.</div></div>
            <label class="switch"><input type="checkbox" id="prog-publicar" ${c.publicar ? 'checked' : ''} aria-label="Publicarlos sin mi aprobación" /><span class="switch-track"></span></label>
          </div>
        </div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;">
          <div class="field" style="flex:1;min-width:130px;"><label class="field-label" for="prog-h1">Primera hora</label><input id="prog-h1" class="input" type="time" value="${esc(c.horas[0] || '')}" /></div>
          <div class="field" style="flex:1;min-width:130px;"><label class="field-label" for="prog-h2">Segunda hora</label><input id="prog-h2" class="input" type="time" value="${esc(c.horas[1] || '')}" /></div>
          <div class="field" style="flex:1;min-width:130px;"><label class="field-label" for="prog-estilo">Estilo</label><select id="prog-estilo" class="select"><option value="alternar" ${c.estilo === 'alternar' ? 'selected' : ''}>Uno de cada estilo</option><option value="presentador" ${c.estilo === 'presentador' ? 'selected' : ''}>Presentador 3D</option><option value="titulares" ${c.estilo === 'titulares' ? 'selected' : ''}>Titulares</option></select></div>
          <div class="field" style="flex:1;min-width:130px;"><label class="field-label" for="prog-dur">Duración</label><select id="prog-dur" class="select">${[...new Set([30, 45, 60, 75, 90, c.duracion])].sort((a, b) => a - b).map((d) => `<option value="${d}" ${d === c.duracion ? 'selected' : ''}>${d} s</option>`).join('')}</select></div>
        </div>
        <div class="field"><label class="field-label" for="prog-tema">Temática (opcional)</label><input id="prog-tema" class="input" type="text" maxlength="200" value="${esc(c.tematica)}" placeholder="Espacio, animales, historia…" /><span class="field-hint">Con «Uno de cada estilo», la primera hora sale en Titulares y la segunda en Presentador 3D. Temática vacía: va variando. No repite temas de tus últimos videos. Hora de <strong id="prog-zona">${esc(zona)}</strong>. Usa tu idioma y tu voz por defecto.</span></div>
        ${prog.ultimos.length ? `<div class="output-scene-list">${prog.ultimos.map((u) => `<div class="output-scene small">${esc(u.dia)} ${esc(u.hora)} · ${u.video_id ? `<a href="#/videos/${esc(u.video_id)}">${esc(u.title || u.topic)}</a> · ${esc(videoStatusLabel(u.status))}` : esc(u.error || 'Preparando…')}</div>`).join('')}</div>` : ''}
        <div class="btn-row" style="justify-content:flex-end;">
          <button type="button" class="btn" id="prog-probar">Crear uno ahora (sin publicar)</button>
          <button type="submit" class="btn btn-primary" id="prog-guardar">Guardar horario</button>
        </div>
      </form>`;
  };

  const paint = () => {
    const s = state.settings || {};
    const languages = state.catalog?.languages || [];
    const stepsEnabled = s.steps_enabled || { music: true, auto_publish: false };

    let channelsBlock = '';
    if (state.bufferChannelsError) {
      channelsBlock = `<div class="alert alert-warn">${ICONS.warn}<span>${esc(state.bufferChannelsError)}</span></div>`;
    } else if (Array.isArray(state.bufferChannels)) {
      if (!state.bufferChannels.length) {
        channelsBlock = `<p class="small muted">No se encontraron canales en tu cuenta de Buffer.</p>`;
      } else {
        channelsBlock = `<div class="channel-list" id="settings-channels-list">
          ${state.bufferChannels
            .map((ch) => {
              const checked = selectedChannels.includes(ch.id) ? 'checked' : '';
              return `
                <label class="channel-item">
                  <input type="checkbox" name="default_channel" value="${esc(ch.id)}" ${checked} />
                  ${renderChannelAvatar(ch)}
                  <div class="channel-info">
                    <div class="channel-name">${esc(ch.name)}</div>
                    <div class="xs muted">${esc(ch.service || 'Buffer')}</div>
                  </div>
                </label>
              `;
            })
            .join('')}
        </div>`;
      }
    } else {
      channelsBlock = `<p class="small muted">${selectedChannels.length ? `Tienes ${selectedChannels.length} canal(es) preseleccionado(s). Pulsa «Cargar canales» para editarlos.` : 'Pulsa «Cargar canales» tras guardar tu token de Buffer para elegir los canales por defecto.'}</p>`;
    }

    renderShell(
      'settings',
      `
      <div class="page-header">
        <div>
          <h1 class="page-title">Ajustes</h1>
          <p class="page-subtitle">Publicación en Buffer, música, marca y dominio.</p>
        </div>
      </div>

      <section class="card form-stack" style="margin-bottom:16px;">
        <div class="btn-row" style="justify-content:space-between;align-items:center;">
          <div>
            <h2 style="margin:0;font-size:17px;">Comprobar conexión</h2>
            <p class="xs muted" style="margin:4px 0 0;">Mira si el servidor llega a cada servicio de IA, a Buffer y a tu dominio.</p>
          </div>
          <button type="button" class="btn btn-sm" id="diag-run">Comprobar ahora</button>
        </div>
        <div id="diag-out" aria-live="polite"></div>
      </section>

      <section class="card form-stack" style="margin-bottom:16px;">
        <div>
          <h2 style="margin:0;font-size:17px;">Traer mis claves de la otra Fábrica Viral</h2>
          <p class="xs muted" style="margin:4px 0 0;">En la otra Fábrica Viral entra en Ajustes y descarga la copia de tus claves. Ábrela aquí con la contraseña de <strong>aquella</strong> cuenta.</p>
        </div>
        <form id="import-form" class="form-stack" novalidate>
          <div class="field"><label class="field-label" for="imp-file">Archivo de la copia</label><input id="imp-file" class="input" type="file" accept=".json,application/json" /></div>
          <div class="field"><label class="field-label" for="imp-pass">Contraseña de la otra Fábrica Viral</label><input id="imp-pass" class="input" type="password" autocomplete="off" /></div>
          <div id="imp-msg" class="alert" role="status" hidden></div>
          <div class="btn-row"><button type="submit" class="btn btn-primary" id="imp-btn">Traer claves</button></div>
        </form>
        <details><summary class="small">Descargar una copia de las claves de esta</summary>
          <form id="export-form" class="form-stack" style="margin-top:12px;" novalidate>
            <div class="field"><label class="field-label" for="exp-pass">Tu contraseña de esta cuenta</label><input id="exp-pass" class="input" type="password" autocomplete="off" />
            <span class="field-hint">El archivo sale cifrado con esa contraseña. Bórralo cuando ya no lo necesites.</span></div>
            <div class="btn-row"><button type="submit" class="btn" id="exp-btn">${ICONS.download}<span>Descargar copia</span></button></div>
          </form>
        </details>
      </section>

      ${horarioHtml()}

      <form id="settings-form" class="settings-stack" novalidate>
        <section class="card form-stack">
          <h2 style="margin:0;font-size:17px;">Dominio público</h2>
          <div class="field">
            <label class="field-label" for="set-public-url">URL pública del servidor</label>
            <input
              id="set-public-url"
              class="input"
              type="text"
              inputmode="url"
              name="public_url"
              value="${esc(s.public_url || '')}"
              placeholder="https://videos.tudominio.com"
            />
            <span class="field-hint">Tu dominio con Cloudflare/nginx (p. ej. <code>https://videos.tudominio.com</code>). Opcional: los videos se dibujan en tu servidor y se suben directamente a Buffer. Sirve para escuchar la voz en el paso «Voz».</span>
          </div>
        </section>

        <section class="card form-stack">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <h2 style="margin:0;font-size:17px;">Buffer (publicación)</h2>
            ${s.hasBufferToken
              ? `<span class="badge badge-ok"><span class="badge-dot"></span>Token guardado</span>`
              : `<span class="badge status-pending">Sin token</span>`}
          </div>

          <div class="field">
            <label class="field-label" for="set-buffer-token">Token de API de Buffer</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input
                id="set-buffer-token"
                class="input"
                type="password"
                name="buffer_token"
                autocomplete="new-password"
                placeholder="${s.hasBufferToken ? 'Guardado — déjalo vacío para mantenerlo' : 'Pega tu token Bearer de Buffer'}"
                style="flex:1;min-width:220px;"
              />
              ${s.hasBufferToken ? `<button type="button" class="btn btn-danger" id="btn-delete-buffer-token">${ICONS.trash}<span>Borrar token</span></button>` : ''}
            </div>
            <span class="field-hint">${s.hasBufferToken ? 'Déjalo vacío para mantener el token guardado.' : 'Se guarda cifrado en la base de datos.'} Créalo en Buffer → Settings → API marcando los permisos de publicar y de subir archivos (<code>assets:write</code> y <code>assets:read</code>); sin ellos Buffer no acepta el video.</span>
          </div>

          <div class="field">
            <div class="field-label">
              <span>Canales por defecto</span>
              <button type="button" class="btn btn-sm" id="btn-load-settings-channels">${ICONS.refresh}<span>Cargar canales</span></button>
            </div>
            ${channelsBlock}
          </div>
        </section>

        <section class="card form-stack">
          <h2 style="margin:0;font-size:17px;">Videos</h2>
          <div>
            <div class="toggle-row">
              <div>
                <div class="toggle-row-title">Publicar sin esperar mi aprobación</div>
                <div class="toggle-row-desc">Al terminar, el video se publica de inmediato en los canales por defecto de Buffer. Si está apagado, lo revisas antes.</div>
              </div>
              <label class="switch">
                <input type="checkbox" id="set-auto-publish" ${stepsEnabled.auto_publish === true ? 'checked' : ''} aria-label="Publicar sin esperar mi aprobación" />
                <span class="switch-track"></span>
              </label>
            </div>

            <div class="toggle-row">
              <div>
                <div class="toggle-row-title">Música y efectos</div>
                <div class="toggle-row-desc">Los genera el propio programa y bajan de volumen cuando habla la voz.</div>
              </div>
              <label class="switch">
                <input type="checkbox" id="set-music" ${stepsEnabled.music !== false ? 'checked' : ''} aria-label="Música y efectos" />
                <span class="switch-track"></span>
              </label>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="set-watermark">Nombre de tu canal (opcional)</label>
            <input id="set-watermark" class="input" type="text" maxlength="40" value="${esc(s.watermark || '')}" placeholder="@micanal" />
            <span class="field-hint">Aparece pequeño en todo el video.</span>
          </div>
        </section>

        <section class="card form-stack">
          <h2 style="margin:0;font-size:17px;">Preferencias</h2>
          <div class="field">
            <label class="field-label" for="set-default-lang">Idioma por defecto</label>
            <select id="set-default-lang" class="select" name="default_language">
              ${languages.map((l) => `<option value="${esc(l.code)}" ${l.code === s.default_language ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
            </select>
          </div>
        </section>

        <div class="btn-row" style="justify-content:flex-end;">
          <button type="submit" class="btn btn-primary btn-lg" id="btn-save-settings">Guardar ajustes</button>
        </div>
      </form>
      `,
    );

    wireAvatarFallbacks(appEl);

    document.querySelectorAll('input[name="default_channel"]').forEach((chk) => {
      chk.addEventListener('change', () => {
        selectedChannels = Array.from(document.querySelectorAll('input[name="default_channel"]:checked')).map((el) => el.value);
      });
    });

    document.getElementById('btn-load-settings-channels')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner spinner-sm"></span><span>Cargando…</span>`;
      state.bufferChannelsError = null;
      try {
        const res = await api('/api/buffer/channels');
        state.bufferChannels = Array.isArray(res?.channels) ? res.channels : [];
        toast(`Se cargaron ${state.bufferChannels.length} canales.`);
      } catch (err) {
        if (err.status === 401) return;
        state.bufferChannelsError = err.message;
        toast(err.message, 'error');
      }
      paint();
    });

    document.getElementById('prog-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('prog-guardar'); btn.disabled = true;
      const val = (id) => document.getElementById(id).value;
      try {
        prog = await api('/api/programacion', { method: 'PUT', body: {
          activo: document.getElementById('prog-activo').checked, publicar: document.getElementById('prog-publicar').checked,
          horas: [val('prog-h1'), val('prog-h2')].filter(Boolean), zona: document.getElementById('prog-zona').textContent, estilo: val('prog-estilo'), duracion: Number(val('prog-dur')), tematica: val('prog-tema'),
        } });
        toast(prog.config.activo ? 'Horario activado.' : 'Horario guardado (apagado).'); paint();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    });
    document.getElementById('prog-probar')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget; btn.disabled = true; btn.innerHTML = '<span class="spinner spinner-sm"></span><span>Buscando un tema…</span>';
      try { const r = await api('/api/programacion/probar', { method: 'POST' }); window.location.hash = `#/videos/${r.id}`; } catch (err) { toast(err.message, 'error'); btn.disabled = false; btn.textContent = 'Crear uno ahora (sin publicar)'; }
    });

    document.getElementById('btn-delete-buffer-token')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Borrar token de Buffer',
        message: 'Se eliminará el token guardado y no podrás publicar en Buffer hasta configurar otro.',
        confirmLabel: 'Borrar token',
        danger: true,
      });
      if (!ok) return;
      try {
        await api('/api/settings', { method: 'PUT', body: { buffer_token: '' } });
        state.settings = await api('/api/settings');
        state.bufferChannels = null;
        state.bufferChannelsError = null;
        selectedChannels = [];
        toast('Token de Buffer eliminado.');
        paint();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('export-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('exp-btn'); btn.disabled = true;
      try {
        const copia = await api('/api/backup/export', { method: 'POST', body: { password: document.getElementById('exp-pass').value } });
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(copia)], { type: 'application/json' })); a.download = 'claves-fv2.json'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        document.getElementById('exp-pass').value = ''; toast('Copia descargada.');
      } catch (err) { toast(err.message, 'error'); } finally { btn.disabled = false; }
    });

    const decirImport = (tipo, texto) => { const m = document.getElementById('imp-msg'); if (m) { m.className = `alert alert-${tipo}`; m.textContent = texto; m.hidden = false; } };
    if (state.importOk) { decirImport('success', state.importOk); state.importOk = null; }
    document.getElementById('imp-file')?.addEventListener('change', (e) => { if (e.target.files[0]) decirImport('info', 'Archivo elegido. Falta escribir la contraseña y pulsar «Traer claves».'); });
    document.getElementById('import-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = document.getElementById('imp-file').files[0];
      if (!file) { decirImport('error', 'Elige el archivo de la copia.'); return; }
      if (!document.getElementById('imp-pass').value) { decirImport('error', 'Escribe la contraseña de la Fábrica Viral vieja.'); return; }
      const btn = document.getElementById('imp-btn'); btn.disabled = true; decirImport('info', 'Abriendo la copia…');
      try {
        let copia; try { copia = JSON.parse(await file.text()); } catch { throw new Error('Ese archivo no es una copia de claves de Fábrica Viral.'); }
        const r = await api('/api/backup/import', { method: 'POST', body: { password: document.getElementById('imp-pass').value, copia } });
        state.importOk = `Listo. ${r.claves ? `Se añadieron ${r.claves} claves` : `Las ${r.total} claves ya estaban`}${r.buffer ? ' y el token de Buffer' : ''}. Ya puedes borrar el archivo.`;
        await loadCommonData({ force: true });
        handleRoute();
      } catch (err) { decirImport('error', `No se trajo ninguna clave. ${err.message}`); btn.disabled = false; }
    });

    document.getElementById('diag-run')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const out = document.getElementById('diag-out');
      btn.disabled = true;
      out.innerHTML = '<p class="xs muted">Comprobando… (hasta 10 s)</p>';
      try {
        const d = await api('/api/diagnostics');
        out.innerHTML = `
          <p style="margin:8px 0;"><strong>${esc(d.summary)}</strong></p>
          <ul style="list-style:none;padding:0;margin:0;display:grid;gap:6px;">
            ${(d.results || []).map((r) => `
              <li class="cred-test-result ${r.ok ? 'ok' : 'err'}">
                <strong>${r.ok ? '✓' : '✗'} ${esc(r.name)}</strong> · <span class="mono">${esc(r.ms)} ms</span> — ${esc(r.message)}
              </li>`).join('')}
          </ul>`;
      } catch (err) {
        out.innerHTML = `<p class="cred-test-result err">${esc(err?.message || 'No se pudo comprobar.')}</p>`;
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-settings');
      const publicUrl = document.getElementById('set-public-url').value.trim().replace(/\/+$/, '');
      const bufferToken = document.getElementById('set-buffer-token').value.trim();
      const autoPublish = document.getElementById('set-auto-publish').checked;
      if (autoPublish && !selectedChannels.length) {
        toast('Para publicar sin aprobación, elige antes al menos un canal por defecto de Buffer.', 'warn');
        return;
      }
      const payload = {
        public_url: publicUrl,
        buffer_channels: selectedChannels,
        steps_enabled: {
          music: document.getElementById('set-music').checked,
          auto_publish: autoPublish,
        },
        watermark: document.getElementById('set-watermark').value.trim(),
        default_language: document.getElementById('set-default-lang').value,
      };
      if (bufferToken) payload.buffer_token = bufferToken;

      btn.disabled = true;
      btn.innerHTML = `<span class="spinner spinner-sm"></span><span>Guardando…</span>`;
      try {
        await api('/api/settings', { method: 'PUT', body: payload });
        state.settings = await api('/api/settings');
        toast('Ajustes guardados.');
        paint();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Guardar ajustes';
      }
    });
  };

  paint();
}

// ---------------------------------------------------------------------------
// Controlador principal de rutas
// ---------------------------------------------------------------------------
async function handleRoute() {
  const route = parseRoute(window.location.hash);
  state.route = window.location.hash || '#/';

  if (!state.authChecked) {
    try {
      await loadAuthState();
    } catch (err) {
      appEl.innerHTML = `
        <div class="auth-page">
          <div class="auth-card">
            <h2 class="auth-title">No se pudo conectar</h2>
            <p class="auth-desc">${esc(err.message)}</p>
            <button type="button" class="btn btn-primary" id="btn-retry-init">Reintentar</button>
          </div>
        </div>
      `;
      document.getElementById('btn-retry-init')?.addEventListener('click', () => handleRoute());
      return;
    }
  }

  if (state.setupNeeded) {
    if (route.name !== 'setup') {
      window.location.hash = '#/setup';
      return;
    }
    renderSetup();
    return;
  }

  if (!state.user) {
    if (route.name !== 'login') {
      window.location.hash = '#/login';
      return;
    }
    renderLogin();
    return;
  }

  if (route.name === 'setup' || route.name === 'login') {
    window.location.hash = '#/';
    return;
  }

  switch (route.name) {
    case 'create':
      await renderCreate();
      break;
    case 'videos':
      await renderVideos();
      break;
    case 'videoDetail':
      await loadAndRenderVideoDetail(route.id);
      break;
    case 'ai':
      await renderAi();
      break;
    case 'settings':
      await renderSettings();
      break;
    default:
      await renderCreate();
      break;
  }
}

// Cerrar drawer con Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.selectedStepKey && !modalRoot.children.length) {
    closeDrawer();
    document.querySelectorAll('[data-step-key].selected').forEach((n) => n.classList.remove('selected'));
  }
});

window.addEventListener('hashchange', () => handleRoute());
handleRoute();
