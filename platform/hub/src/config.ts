import { APP_IDS, type AppId } from '@easy/contracts';

export interface HubConfig {
  port: number;
  host: string;
  databaseUrl: string;
  /** Clé → logiciel. Une clé par logiciel, jamais partagée. */
  keys: Map<string, AppId>;
  /** Clé d'exploitation pour /v1/status (supervision). */
  adminKey?: string;
  pullLimitMax: number;
}

/**
 * Logiciels retirés : leur clé est ignorée (avec un avertissement) au lieu d'empêcher le hub de démarrer.
 * EasyPaie fait partie d'EasyRH & Paie (`easyrh`) depuis décembre 2026.
 */
const RETIRED_APPS = ['easypaie'];

/**
 * HUB_KEYS="easystock=<clé>,easycompta=<clé>" — 24 caractères minimum par clé
 * (générer avec : openssl rand -hex 24).
 */
export function parseKeys(raw: string | undefined): Map<string, AppId> {
  const keys = new Map<string, AppId>();
  for (const part of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const idx = part.indexOf('=');
    const app = part.slice(0, idx).trim();
    const key = part.slice(idx + 1).trim();
    if (RETIRED_APPS.includes(app)) {
      console.warn(`HUB_KEYS : « ${app} » n'existe plus (intégré à EasyRH & Paie), clé ignorée`);
      continue;
    }
    if (idx <= 0 || !(APP_IDS as readonly string[]).includes(app)) throw new Error(`HUB_KEYS : logiciel inconnu dans « ${part.slice(0, 20)}… »`);
    if (key.length < 24) throw new Error(`HUB_KEYS : la clé de ${app} doit faire au moins 24 caractères`);
    if (keys.has(key)) throw new Error('HUB_KEYS : une même clé est utilisée par deux logiciels');
    keys.set(key, app as AppId);
  }
  return keys;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): HubConfig {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL est obligatoire');
  const keys = parseKeys(env.HUB_KEYS);
  if (keys.size === 0) throw new Error('HUB_KEYS est vide : aucun logiciel ne pourrait se connecter');
  if (env.HUB_ADMIN_KEY && env.HUB_ADMIN_KEY.length < 24) throw new Error('HUB_ADMIN_KEY doit faire au moins 24 caractères');
  return {
    port: Number(env.PORT ?? 4100),
    host: env.HOST ?? '0.0.0.0',
    databaseUrl: env.DATABASE_URL,
    keys,
    adminKey: env.HUB_ADMIN_KEY || undefined,
    pullLimitMax: 500,
  };
}
