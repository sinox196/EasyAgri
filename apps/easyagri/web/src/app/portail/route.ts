import { portalHome } from '@easy/web-suite';

/** Bouton « Easy Suite » : retour au portail (PORTAL_URL, sinon la même machine). */
export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return portalHome(req);
}
