const { execSync } = require('child_process');
const path = require('path');

/**
 * Remet la base de test à zéro puis applique les migrations, une fois avant la suite.
 * Garde-fou : seule une base dont le nom finit par « _test » est vidée.
 */
module.exports = async () => {
  const url = process.env.DATABASE_URL_TEST || 'postgresql://stockiteasy:stockiteasy@localhost:5432/stockiteasy_test?schema=public';
  const db = new URL(url).pathname.slice(1);
  if (!db.endsWith('_test')) throw new Error(`Base « ${db} » refusée : les tests ne vident qu'une base *_test`);
  const run = (cmd, input) => execSync(cmd, { cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_URL: url }, stdio: input ? ['pipe', 'inherit', 'inherit'] : 'inherit', input });
  run('npx prisma db execute --stdin --schema prisma/schema.prisma', 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  run('npx prisma migrate deploy');
};
