// Arranque del contenedor: mantiene fv2 al día con el repositorio.
// Cada versión nueva se descarga aparte y se prueba con una base de datos desechable. Solo si todo pasa se activa;
// si al activarla no responde, vuelve la anterior.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createRequire } = require('module');

const REPO = process.env.FV2_REPO || 'elia2779-code/fv2';
const RAMA = process.env.FV2_RAMA || 'main';
const API = process.env.FV2_API || 'https://api.github.com';
const CADA_MS = Number(process.env.FV2_CADA_MS) || 5 * 60 * 1000;
const RAIZ = process.env.FV2_PROGRAMA || '/programa';
const PORT = Number(process.env.PORT) || 8080;
const VERS = path.join(RAIZ, 'versiones');
const ESTADO = path.join(RAIZ, 'estado.json');

const espera = (ms) => new Promise((r) => { setTimeout(r, ms); });
const log = (...a) => console.log(new Date().toISOString(), '[arranque]', ...a);
const leer = () => { try { return JSON.parse(fs.readFileSync(ESTADO, 'utf8')); } catch { return {}; } };
const guardar = (x) => { fs.writeFileSync(`${ESTADO}.tmp`, JSON.stringify({ ...leer(), ...x })); fs.renameSync(`${ESTADO}.tmp`, ESTADO); };
const dir = (sha) => path.join(VERS, sha);

function correr(cmd, args, opts = {}, limite = 20 * 60 * 1000) {
  return new Promise((ok, ko) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts }); let s = '';
    const reloj = setTimeout(() => p.kill('SIGKILL'), limite);
    for (const f of [p.stdout, p.stderr]) f.on('data', (d) => { s = (s + d).slice(-60000); });
    p.on('error', (e) => { clearTimeout(reloj); ko(e); });
    p.on('exit', (c) => { clearTimeout(reloj); if (c === 0) ok(s); else ko(new Error(`${cmd} ${args[0]} terminó con ${c}\n${s.split('\n').filter((l) => /^\s*not ok|^\s+error:|^\s*Error|npm error/.test(l)).slice(0, 15).join('\n') || s.slice(-1500)}`)); });
  });
}

let etag = ''; let ultimo = '';
async function shaRemoto() {
  const r = await fetch(`${API}/repos/${REPO}/commits/${RAMA}`, { headers: { accept: 'application/vnd.github.sha', 'user-agent': 'fv2', ...(etag ? { 'if-none-match': etag } : {}) }, signal: AbortSignal.timeout(20000) });
  if (r.status === 304) return ultimo;
  if (!r.ok) throw new Error(`GitHub respondió ${r.status}`);
  const sha = (await r.text()).trim(); if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Respuesta inesperada de GitHub');
  etag = r.headers.get('etag') || ''; ultimo = sha; return sha;
}

// Base de datos desechable: las pruebas vacían tablas y nunca deben tocar la real
async function probar(d) {
  const { Client } = createRequire(path.join(d, 'package.json'))('pg');
  const admin = async (sql) => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
  const u = new URL(process.env.DATABASE_URL); u.pathname = '/fv2_pruebas';
  await admin('DROP DATABASE IF EXISTS fv2_pruebas WITH (FORCE)'); await admin('CREATE DATABASE fv2_pruebas');
  try { await correr('npm', ['test'], { cwd: d, env: { ...process.env, DATABASE_URL: u.toString(), DATA_DIR: path.join(d, '.datos-prueba') } }); } finally { await admin('DROP DATABASE IF EXISTS fv2_pruebas WITH (FORCE)').catch(() => {}); }
}

async function preparar(sha) {
  const d = dir(sha); const tmp = `${d}.tmp`; fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  const r = await fetch(`${API}/repos/${REPO}/tarball/${sha}`, { headers: { 'user-agent': 'fv2' }, signal: AbortSignal.timeout(180000) }); if (!r.ok) throw new Error(`Descarga: ${r.status}`);
  fs.writeFileSync(`${tmp}.tgz`, Buffer.from(await r.arrayBuffer())); await correr('tar', ['-xzf', `${tmp}.tgz`, '-C', tmp, '--strip-components=1']); fs.rmSync(`${tmp}.tgz`);
  log('Instalando', sha.slice(0, 7)); await correr('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tmp });
  log('Probando', sha.slice(0, 7)); await probar(tmp); fs.renameSync(tmp, d);
}

let hijo = null; let parar = false; let cambiando = false;
const salud = async () => { try { const r = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(5000) }); return r.ok ? await r.json() : null; } catch { return null; } };
function lanzar(sha) {
  const p = spawn(process.execPath, ['server.js'], { cwd: dir(sha), stdio: 'inherit', env: { ...process.env, FV2_VERSION: sha.slice(0, 7) } }); hijo = p;
  p.on('exit', (c) => { p.fin = true; if (hijo === p) hijo = null; if (!parar && !cambiando) { log('La app se cerró', c, '- se vuelve a abrir'); setTimeout(() => { if (!hijo && !parar && !cambiando) lanzar(sha); }, 3000); } });
}
async function detener() { const p = hijo; if (!p) return; p.kill('SIGTERM'); for (let i = 0; i < 100 && !p.fin; i += 1) await espera(100); if (!p.fin) { p.kill('SIGKILL'); while (!p.fin) await espera(50); } }
async function responde() { for (let i = 0; i < 60; i += 1) { if (await salud()) return true; await espera(1000); } return false; }

async function activar(sha) {
  const antes = leer().activa; cambiando = true;
  try {
    await detener(); lanzar(sha);
    if (await responde()) { guardar({ activa: sha, anterior: antes || null }); log('Versión activa:', sha.slice(0, 7)); return true; }
    log('La versión', sha.slice(0, 7), 'no responde.'); await detener(); if (antes) { log('Vuelve', antes.slice(0, 7)); lanzar(antes); await responde(); } return false;
  } finally { cambiando = false; if (!hijo && !parar && leer().activa) lanzar(leer().activa); }
}

async function revisar() {
  const sha = await shaRemoto(); const e = leer(); if (sha === e.activa || sha === e.mala) return;
  log('Versión nueva', sha.slice(0, 7));
  try { await preparar(sha); } catch (err) { log('No se instala:', err.message); fs.rmSync(`${dir(sha)}.tmp`, { recursive: true, force: true }); if (/^npm test/.test(err.message)) { const n = e.fallida === sha ? 2 : 1; guardar({ fallida: sha, error: err.message.slice(0, 3000), ...(n > 1 ? { mala: sha } : {}) }); } return; }
  // No se corta un video a medias (máximo 2 horas de espera)
  for (let i = 0; i < 240 && hijo && (await salud())?.ocupado; i += 1) await espera(30000);
  const viejo = e.activa && fs.readFileSync(path.join(dir(e.activa), 'arranque.js'), 'utf8');
  if (!(await activar(sha))) { guardar({ mala: sha, error: 'No respondió al arrancar' }); return; }
  const a = leer(); for (const v of fs.readdirSync(VERS)) if (v !== a.activa && v !== a.anterior) fs.rmSync(path.join(VERS, v), { recursive: true, force: true });
  if (viejo && viejo !== fs.readFileSync(path.join(dir(sha), 'arranque.js'), 'utf8')) { log('Arranque nuevo: se reinicia'); await salir(); }
}
async function salir() { parar = true; await detener(); process.exit(0); }
process.on('SIGTERM', salir); process.on('SIGINT', salir);

(async () => {
  fs.mkdirSync(VERS, { recursive: true }); const a = leer().activa; if (a && fs.existsSync(dir(a))) lanzar(a); else if (a) guardar({ activa: null });
  while (!parar) { try { await revisar(); } catch (err) { log('No se pudo comprobar:', err.message); } await espera(leer().activa ? CADA_MS : Math.min(CADA_MS, 60000)); }
})();
