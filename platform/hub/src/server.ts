import { loadConfig } from './config';
import { createPool, migrate } from './db';
import { buildApp } from './app';

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  await migrate(pool);
  const app = buildApp(config, pool);
  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  await app.listen({ port: config.port, host: config.host });
  app.log.info({ apps: [...new Set(config.keys.values())] }, 'EasyHub prêt');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
