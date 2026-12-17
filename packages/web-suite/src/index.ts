/**
 * Entrée unique de la suite : on choisit son logiciel sur le portail et on y tape son identifiant.
 *
 * Le portail poste le formulaire (navigation normale, pas de fetch) vers `/portail/connexion` du
 * logiciel choisi. Cette route appelle l'API du logiciel côté serveur, garde le cookie de session
 * qu'elle renvoie (httpOnly, sur le domaine du logiciel) et ouvre l'accueil. Le mot de passe ne
 * transite que par le logiciel choisi ; le portail ne garde rien.
 *
 * Seul le portail peut poster ce formulaire : même machine (portail local sur le port 80, logiciels
 * sur 8101…8106) ou adresse déclarée dans `PORTAL_URL` (essai en ligne, un domaine par logiciel).
 */

type Env = Record<string, string | undefined>;

export type PortalLoginOptions = {
  /** Identifiant du logiciel (`easystock`, `easyrh`…), renvoyé au portail en cas d'échec. */
  app: string;
  /** Adresse de l'API du logiciel (variable API_URL de la partie web). */
  apiUrl: string;
  /** Page ouverte après la connexion (par défaut `/`). Chemin local uniquement. */
  home?: string;
  /** Variables d'environnement (par défaut process.env). */
  env?: Env;
};

/** Code d'échec affiché par le portail. */
export type PortalError = 'formulaire' | 'identifiants' | 'bloque' | 'trop' | 'indisponible';

function first(value: string | null): string | null {
  return value ? value.split(',')[0]!.trim() : null;
}

/** Hôte demandé par le navigateur (derrière Caddy ou le proxy de Railway). */
function requestHost(req: Request): string {
  return first(req.headers.get('x-forwarded-host')) ?? first(req.headers.get('host')) ?? new URL(req.url).host;
}

/** Nom de machine sans le port (`zina.local:8101` → `zina.local`, `[::1]:8101` → `[::1]`). */
export function hostnameOf(host: string): string {
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0]!;
}

function originOf(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return new URL(url.trim()).origin;
  } catch {
    return null;
  }
}

/** Adresse du portail : `PORTAL_URL`, sinon la même machine sur le port par défaut. */
export function portalUrl(req: Request, env: Env = process.env): string {
  const configured = originOf(env.PORTAL_URL);
  if (configured) return `${configured}/`;
  const proto = first(req.headers.get('x-forwarded-proto')) ?? new URL(req.url).protocol.replace(':', '');
  return `${proto}://${hostnameOf(requestHost(req))}/`;
}

/** Le formulaire vient-il du portail ? (protection contre une connexion imposée par un autre site) */
export function isPortalOrigin(req: Request, origin: string | null, env: Env = process.env): boolean {
  if (!origin || origin === 'null') return false;
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
  if (originOf(env.PORTAL_URL) === o.origin) return true;
  return o.hostname === hostnameOf(requestHost(req));
}

function errorFor(status: number): PortalError {
  if (status === 400 || status === 401) return 'identifiants';
  if (status === 403 || status === 423) return 'bloque';
  if (status === 429) return 'trop';
  return 'indisponible';
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 303, headers });
}

/** POST /portail/connexion : identifiant reçu du portail → session ouverte → accueil du logiciel. */
export async function portalLogin(req: Request, opts: PortalLoginOptions): Promise<Response> {
  const env = opts.env ?? process.env;
  const origin = req.headers.get('origin');
  if (!isPortalOrigin(req, origin, env)) {
    return new Response('Connexion refusée : ce formulaire ne vient pas du portail Easy Suite.', {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const back = (code: PortalError) => redirect(`${new URL(origin!).origin}/?app=${encodeURIComponent(opts.app)}&erreur=${code}`);

  let email = '';
  let password = '';
  try {
    const form = await req.formData();
    email = String(form.get('email') ?? '').trim();
    password = String(form.get('password') ?? '');
  } catch {
    return back('formulaire');
  }
  if (!email || !password) return back('formulaire');

  const headers = new Headers({ 'content-type': 'application/json' });
  for (const h of ['x-forwarded-for', 'user-agent', 'accept-language']) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  let upstream: Response;
  try {
    upstream = await fetch(`${opts.apiUrl.replace(/\/+$/, '')}/api/v1/auth/login`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password }),
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return back('indisponible');
  }
  if (!upstream.ok) return back(errorFor(upstream.status));
  const home = opts.home && opts.home.startsWith('/') && !opts.home.startsWith('//') ? opts.home : '/';
  return redirect(home, upstream.headers.getSetCookie());
}

/** GET /portail : retour au portail (bouton « Easy Suite » des logiciels). */
export function portalHome(req: Request, env: Env = process.env): Response {
  return new Response(null, { status: 302, headers: { location: portalUrl(req, env), 'cache-control': 'no-store' } });
}
