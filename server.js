const path = require('path');
const { setGlobalDispatcher, EnvHttpProxyAgent } = require('undici');
const { createPool, migrate } = require('./src/db');
const { loadSecret } = require('./src/crypto');
const { createApp } = require('./src/app');

if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
}

async function main() {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  const port = Number(process.env.PORT) || 8080;
  const secret = loadSecret(dataDir);
  const pool = createPool();
  await migrate(pool);

  const app = createApp({ pool, dataDir, secret });
  await app.locals.worker.resumePending();
  app.locals.horario.iniciar();

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`fv2 escuchando en http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    server.close(() => {
      pool.end().catch(() => {}).finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Error al arrancar:', err?.message || err);
  process.exit(1);
});
