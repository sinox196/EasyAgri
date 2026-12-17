import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_IDS, APPS } from '../src';

/** Le portail (fichier statique) doit rester aligné sur la liste officielle des logiciels. */
describe('portail Easy Suite', () => {
  const portal = JSON.parse(readFileSync(join(__dirname, '../../../platform/portal/apps.json'), 'utf8')) as {
    id: string; name: string; domain: string; port: number; status: string;
  }[];

  it('liste les six logiciels, avec le même nom, domaine et port', () => {
    expect(portal.map((a) => a.id).sort()).toEqual([...APP_IDS].sort());
    for (const a of portal) {
      const ref = APPS[a.id as keyof typeof APPS];
      expect({ name: a.name, domain: a.domain, port: a.port }).toEqual({ name: ref.name, domain: ref.domain, port: ref.port });
    }
  });

  it('chaque logiciel marqué disponible a son entrée dans la passerelle', () => {
    const caddy = readFileSync(join(__dirname, '../../../infra/gateway/Caddyfile'), 'utf8');
    for (const a of portal.filter((x) => x.status === 'live')) expect(caddy).toMatch(new RegExp(`^:${a.port} \\{`, 'm'));
  });
});
