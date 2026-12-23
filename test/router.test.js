const test = require('node:test');
const assert = require('node:assert/strict');
const { createPool, migrate, resetTables } = require('../src/db');
const { encrypt } = require('../src/crypto');
const { runWithFallback, nextUtcMidnight, exhaustionUntil } = require('../src/router');
const { QuotaError, AuthError, ProviderError, AllProvidersFailed } = require('../src/errors');

const SECRET = 'test-router-secret';

test('exhaustionUntil usa al menos la medianoche UTC siguiente y respeta Retry-After mayor', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const midnight = nextUtcMidnight(now);
  assert.equal(midnight.toISOString(), '2026-06-16T00:00:00.000Z');

  // Retry-After corto (1 h): debe usar medianoche UTC
  const shortUntil = exhaustionUntil(3600, now);
  assert.equal(shortUntil.toISOString(), midnight.toISOString());

  // Retry-After largo (36 h): debe respetar Retry-After
  const longUntil = exhaustionUntil(36 * 3600, now);
  assert.equal(longUntil.toISOString(), '2026-06-17T00:00:00.000Z');
});

test('runWithFallback: rotación de credenciales, cuota, agotamiento, desactivados, AuthError, AllProvidersFailed y uso diario', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = createPool();
  await migrate(pool);

  try {
    await resetTables(pool);
    await pool.query(`DELETE FROM step_providers WHERE step = 'script'`);
    await pool.query(
      `INSERT INTO step_providers (step, provider_id, position, enabled) VALUES
       ('script', 'provA', 0, true),
       ('script', 'provB', 1, true),
       ('script', 'provOff', 2, false)`,
    );

    const insertCred = async (providerId, label, plain, position, enabled = true) => {
      const { rows } = await pool.query(
        `INSERT INTO credentials (provider_id, label, secret_enc, options, position, enabled)
         VALUES ($1, $2, $3, '{}'::jsonb, $4, $5)
         RETURNING id`,
        [providerId, label, encrypt(plain, SECRET), position, enabled],
      );
      return rows[0].id;
    };

    const a1 = await insertCred('provA', 'A1', 'key-a1', 0, true);
    const aDisabled = await insertCred('provA', 'ADis', 'key-adis', 1, false);
    const a2 = await insertCred('provA', 'A2', 'key-a2', 2, true);
    const b1 = await insertCred('provB', 'B1', 'key-b1', 0, true);
    await insertCred('provOff', 'OFF1', 'key-off', 0, true);

    const fakeProviders = new Map([
      ['provA', { id: 'provA' }],
      ['provB', { id: 'provB' }],
      ['provOff', { id: 'provOff' }],
    ]);

    // 1) Cuota en A1 -> salta ADis (desactivada) -> usa A2
    const seen1 = [];
    const r1 = await runWithFallback({
      pool,
      step: 'script',
      secret: SECRET,
      providers: fakeProviders,
      call: async (p, c) => {
        seen1.push(`${p.id}:${c.label}`);
        if (c.label === 'A1') throw new QuotaError('limit reached', 72 * 3600);
        return { ok: true, from: c.label };
      },
    });
    assert.deepEqual(seen1, ['provA:A1', 'provA:A2']);
    assert.equal(r1.credential.label, 'A2');
    assert.equal(r1.attempts[0].outcome, 'quota');
    assert.equal(r1.attempts[1].outcome, 'ok');

    // A1 debe quedar agotada > 48h desde ahora (Retry-After respetado)
    const stA1 = await pool.query(`SELECT exhausted_until FROM credential_state WHERE credential_id = $1 AND step = 'script'`, [a1]);
    assert.ok(new Date(stA1.rows[0].exhausted_until).getTime() > Date.now() + 48 * 3600 * 1000);

    // 2) En la siguiente llamada A1 se omite; A2 se agota -> pasa a provB:B1
    const seen2 = [];
    const r2 = await runWithFallback({
      pool,
      step: 'script',
      secret: SECRET,
      providers: fakeProviders,
      call: async (p, c) => {
        seen2.push(`${p.id}:${c.label}`);
        if (c.label === 'A2') throw new QuotaError('quota exceeded');
        return { ok: true, from: c.label };
      },
    });
    assert.deepEqual(seen2, ['provA:A2', 'provB:B1']);
    assert.equal(r2.provider.id, 'provB');
    assert.equal(r2.credential.label, 'B1');

    // 3) Uso diario UTC registrado para A2 (1 éxito) y B1 (1 éxito)
    const usage = await pool.query(
      `SELECT credential_id, uses, failures FROM credential_usage WHERE step = 'script' AND day = (now() AT TIME ZONE 'utc')::date`,
    );
    const byId = new Map(usage.rows.map((r) => [r.credential_id, r]));
    assert.equal(byId.get(a2).uses, 1);
    assert.equal(byId.get(b1).uses, 1);
    assert.equal(byId.get(aDisabled), undefined);

    // 4) AuthError registra last_error y redacta la clave; si todos fallan -> AllProvidersFailed
    await pool.query(`UPDATE credential_state SET exhausted_until = NULL WHERE credential_id = $1`, [a1]);
    let threw = null;
    try {
      await runWithFallback({
        pool,
        step: 'script',
        secret: SECRET,
        providers: fakeProviders,
        call: async (p, c) => {
          if (c.label === 'A1') throw new AuthError(`bad key ${c.secret}`);
          throw new ProviderError('boom');
        },
      });
    } catch (err) {
      threw = err;
    }
    assert.ok(threw instanceof AllProvidersFailed);
    assert.equal(threw.attempts.length, 2); // A1 (auth) y B1 (error); A2 sigue agotada, provOff desactivado
    assert.equal(threw.attempts[0].outcome, 'auth');
    assert.equal(threw.attempts[1].outcome, 'error');

    const stAuth = await pool.query(`SELECT last_error FROM credential_state WHERE credential_id = $1 AND step = 'script'`, [a1]);
    assert.ok(stAuth.rows[0].last_error.includes('[clave]'));
    assert.ok(!stAuth.rows[0].last_error.includes('key-a1'));
  } finally {
    await pool.end();
  }
});
