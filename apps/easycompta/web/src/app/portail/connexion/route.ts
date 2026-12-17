import { portalLogin } from '@easy/web-suite';

/** Connexion tapée sur le portail Easy Suite : ouvre la session puis l'accueil. */
export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return portalLogin(req, { app: 'easycompta', apiUrl: process.env.API_URL || 'http://localhost:4500' });
}
