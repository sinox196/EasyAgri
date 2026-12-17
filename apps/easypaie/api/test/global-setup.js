const { execSync } = require('child_process');
const path = require('path');

/** Remet la base de test à zéro et applique les migrations une fois avant la suite. */
module.exports = async () => {
  const url = process.env.DATABASE_URL_TEST || 'postgresql://easy:easy@localhost:5432/easypaie_test';
  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url, PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION: 'yes' },
    stdio: 'inherit',
  });
};
