const { Pool } = require('pg');
const { DEFAULT_STEP_PROVIDERS, KEYLESS_PROVIDERS } = require('./catalog');

function createPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL no est\u00e1 definida');
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
  });
  pool.on('error', (err) => {
    console.error('Error de PostgreSQL:', err.message);
  });
  return pool;
}

async function migrate(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id serial PRIMARY KEY,
      email text UNIQUE NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash text PRIMARY KEY,
      user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key text PRIMARY KEY,
      value jsonb NOT NULL
    );
    CREATE TABLE IF NOT EXISTS step_providers (
      step text NOT NULL,
      provider_id text NOT NULL,
      position int NOT NULL,
      enabled boolean NOT NULL DEFAULT true,
      PRIMARY KEY (step, provider_id)
    );
    CREATE TABLE IF NOT EXISTS credentials (
      id serial PRIMARY KEY,
      provider_id text NOT NULL,
      label text NOT NULL,
      secret_enc text NOT NULL DEFAULT '',
      options jsonb NOT NULL DEFAULT '{}'::jsonb,
      position int NOT NULL DEFAULT 0,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS credential_state (
      credential_id int NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
      step text NOT NULL,
      exhausted_until timestamptz,
      last_error text,
      last_error_at timestamptz,
      PRIMARY KEY (credential_id, step)
    );
    CREATE TABLE IF NOT EXISTS credential_usage (
      credential_id int NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
      step text NOT NULL,
      day date NOT NULL,
      uses int NOT NULL DEFAULT 0,
      failures int NOT NULL DEFAULT 0,
      PRIMARY KEY (credential_id, step, day)
    );
    CREATE TABLE IF NOT EXISTS videos (
      id serial PRIMARY KEY,
      topic text NOT NULL,
      language text NOT NULL,
      voice text,
      duration int NOT NULL DEFAULT 45,
      status text NOT NULL DEFAULT 'queued',
      current_step text,
      title text,
      description text,
      hashtags jsonb,
      error text,
      video_file text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS video_steps (
      video_id int NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      step text NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      provider_id text,
      credential_label text,
      output jsonb,
      error text,
      attempts jsonb,
      started_at timestamptz,
      finished_at timestamptz,
      PRIMARY KEY (video_id, step)
    );
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS voice text;
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS estilo text NOT NULL DEFAULT 'titulares';
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS error text;
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS video_file text;
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS hashtags jsonb;
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS published_at timestamptz;
    ALTER TABLE videos ADD COLUMN IF NOT EXISTS automatico text;
    CREATE TABLE IF NOT EXISTS programados (
      dia text NOT NULL,
      hora text NOT NULL,
      video_id int REFERENCES videos(id) ON DELETE SET NULL,
      listo boolean NOT NULL DEFAULT false,
      intentos int NOT NULL DEFAULT 0,
      error text,
      creado timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (dia, hora)
    );
    UPDATE videos SET published_at = updated_at WHERE status = 'published' AND published_at IS NULL;
    ALTER TABLE credential_state ADD COLUMN IF NOT EXISTS last_error text;
    ALTER TABLE credential_state ADD COLUMN IF NOT EXISTS last_error_at timestamptz;
    ALTER TABLE credential_state ADD COLUMN IF NOT EXISTS exhausted_until timestamptz;
  `);
  await seed(pool);
  await shareCredentials(pool);
}

// Desde la v1.1 los proveedores "derivados" usan las claves de su proveedor principal
// (Gemini imagen/voz -> Gemini, Groq Whisper -> Groq). Mueve las claves antiguas sin perder nada.
async function shareCredentials(pool) {
  const moves = [
    ['gemini_image', 'gemini', 'image_model'],
    ['gemini_tts', 'gemini', 'tts_model'],
    ['groq_whisper', 'groq', 'whisper_model'],
  ];
  for (const [from, to, optKey] of moves) {
    await pool.query(
      `UPDATE credentials
         SET provider_id = $2,
             options = CASE WHEN options ? 'model'
                            THEN (options - 'model') || jsonb_build_object($3::text, options->'model')
                            ELSE options END,
             position = position + 1000
       WHERE provider_id = $1`,
      [from, to, optKey],
    );
  }
}

async function seed(pool) {
  for (const [step, ids] of Object.entries(DEFAULT_STEP_PROVIDERS)) {
    for (let i = 0; i < ids.length; i += 1) {
      await pool.query(
        `INSERT INTO step_providers (step, provider_id, position, enabled)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (step, provider_id) DO NOTHING`,
        [step, ids[i], i],
      );
    }
  }
  for (const id of KEYLESS_PROVIDERS) {
    const existing = await pool.query(
      `SELECT id FROM credentials WHERE provider_id = $1 AND label = 'Sin clave' LIMIT 1`,
      [id],
    );
    if (existing.rowCount === 0) {
      await pool.query(
        `INSERT INTO credentials (provider_id, label, secret_enc, options, position, enabled)
         VALUES ($1, 'Sin clave', '', '{}'::jsonb, 0, true)`,
        [id],
      );
    }
  }
}

async function resetTables(pool) {
  await pool.query(`
    TRUNCATE TABLE
      programados,
      video_steps,
      videos,
      credential_usage,
      credential_state,
      credentials,
      step_providers,
      sessions,
      users,
      settings
    RESTART IDENTITY CASCADE
  `);
  await seed(pool);
}

module.exports = { createPool, migrate, seed, resetTables };
