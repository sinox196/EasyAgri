import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostnameOf, isPortalOrigin, portalHome, portalLogin, portalUrl } from '../src';

function form(fields: Record<string, string>, headers: Record<string, string>, url = 'http://zina.local:8105/portail/connexion') {
  return new Request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields) });
}

afterEach(() => vi.unstubAllGlobals());

describe('origine du formulaire', () => {
  const req = (host: string) => new Request(`http://${host}/portail/connexion`, { headers: { host } });

  it('accepte le portail de la même machine, quel que soit le port', () => {
    expect(isPortalOrigin(req('zina.local:8105'), 'http://zina.local', {})).toBe(true);
    expect(isPortalOrigin(req('192.168.1.10:8101'), 'http://192.168.1.10', {})).toBe(true);
    expect(isPortalOrigin(req('[::1]:8101'), 'http://[::1]', {})).toBe(true);
  });

  it('accepte PORTAL_URL et refuse tout autre site', () => {
    const env = { PORTAL_URL: 'https://portail.up.railway.app/' };
    expect(isPortalOrigin(req('rh.up.railway.app'), 'https://portail.up.railway.app', env)).toBe(true);
    expect(isPortalOrigin(req('rh.up.railway.app'), 'https://evil.example', env)).toBe(false);
    expect(isPortalOrigin(req('zina.local:8105'), 'http://autre.local', {})).toBe(false);
    expect(isPortalOrigin(req('zina.local:8105'), null, {})).toBe(false);
    expect(isPortalOrigin(req('zina.local:8105'), 'null', {})).toBe(false);
  });

  it('nom de machine sans port', () => {
    expect(hostnameOf('zina.local:8101')).toBe('zina.local');
    expect(hostnameOf('[::1]:8101')).toBe('[::1]');
  });
});

describe('connexion depuis le portail', () => {
  it('ouvre la session : cookie de l’API transmis, accueil du logiciel', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ accessToken: 'x' }), { status: 200, headers: [['set-cookie', 'erh_rt=abc; Path=/api/v1/auth; HttpOnly; SameSite=Strict']] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await portalLogin(
      form({ email: ' admin@zina-fresh.tn ', password: 'Secret!2026' }, { host: 'zina.local:8105', origin: 'http://zina.local', 'x-forwarded-for': '10.0.0.5' }),
      { app: 'easyrh', apiUrl: 'http://rh-api:4200/', env: {} },
    );
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    expect(res.headers.getSetCookie()).toEqual(['erh_rt=abc; Path=/api/v1/auth; HttpOnly; SameSite=Strict']);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://rh-api:4200/api/v1/auth/login');
    expect(JSON.parse(String(init.body))).toEqual({ email: 'admin@zina-fresh.tn', password: 'Secret!2026' });
    expect(new Headers(init.headers).get('x-forwarded-for')).toBe('10.0.0.5');
  });

  it('ouvre la page d’accueil demandée par le logiciel, jamais une adresse externe', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const req = () => form({ email: 'a@b.tn', password: 'x' }, { host: 'zina.local:8101', origin: 'http://zina.local' });
    expect((await portalLogin(req(), { app: 'easystock', apiUrl: 'http://x', home: '/dashboard', env: {} })).headers.get('location')).toBe('/dashboard');
    expect((await portalLogin(req(), { app: 'easystock', apiUrl: 'http://x', home: '//evil.example', env: {} })).headers.get('location')).toBe('/');
  });

  it('renvoie au portail avec le motif de l’échec', async () => {
    const cases: [number, string][] = [[401, 'identifiants'], [403, 'bloque'], [429, 'trop'], [502, 'indisponible']];
    for (const [status, code] of cases) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status })));
      const res = await portalLogin(form({ email: 'a@b.tn', password: 'x' }, { host: 'zina.local:8101', origin: 'http://zina.local' }), { app: 'easystock', apiUrl: 'http://stock-api:4000', env: {} });
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(`http://zina.local/?app=easystock&erreur=${code}`);
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }));
    const down = await portalLogin(form({ email: 'a@b.tn', password: 'x' }, { host: 'zina.local:8101', origin: 'http://zina.local' }), { app: 'easystock', apiUrl: 'http://stock-api:4000', env: {} });
    expect(down.headers.get('location')).toBe('http://zina.local/?app=easystock&erreur=indisponible');
  });

  it('formulaire incomplet ou venu d’ailleurs : l’API n’est pas appelée', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const empty = await portalLogin(form({ email: 'a@b.tn', password: '' }, { host: 'zina.local:8101', origin: 'http://zina.local' }), { app: 'easystock', apiUrl: 'http://x', env: {} });
    expect(empty.headers.get('location')).toBe('http://zina.local/?app=easystock&erreur=formulaire');
    const foreign = await portalLogin(form({ email: 'a@b.tn', password: 'x' }, { host: 'zina.local:8101', origin: 'https://evil.example' }), { app: 'easystock', apiUrl: 'http://x', env: {} });
    expect(foreign.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('retour au portail', () => {
  it('même machine sans PORTAL_URL, sinon PORTAL_URL', () => {
    const local = new Request('http://zina.local:8104/portail', { headers: { host: 'zina.local:8104' } });
    expect(portalUrl(local, {})).toBe('http://zina.local/');
    const behindProxy = new Request('http://0.0.0.0:3000/portail', { headers: { host: 'paie.up.railway.app', 'x-forwarded-proto': 'https' } });
    expect(portalHome(behindProxy, { PORTAL_URL: 'https://portail.up.railway.app' }).headers.get('location')).toBe('https://portail.up.railway.app/');
  });
});
