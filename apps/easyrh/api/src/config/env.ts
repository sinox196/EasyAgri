import { existsSync } from 'fs';
import { z } from 'zod';

/** Configuration validée au démarrage. Voir apps/easyrh/api/.env.example. */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4200),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32).default('dev-only-easyrh-secret-change-me-0123456789'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(14),
  CORS_ORIGINS: z.string().default('http://localhost:3100'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COMPANY_ID: z.string().min(1).default('zina-fresh'),
  COMPANY_NAME: z.string().min(1).default('Zina Fresh'),
  COMPANY_CNSS: z.string().optional(),
  COMPANY_TAX_ID: z.string().optional(),
  MATRICULE_PREFIX: z.string().regex(/^[A-Z]{1,6}$/).default('ZF'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().default(300),
  HUB_URL: z.string().url().optional(),
  HUB_API_KEY: z.string().min(24).optional(),
  HUB_PULL_INTERVAL_MS: z.coerce.number().int().min(500).default(5000),
  HUB_RELAY_INTERVAL_MS: z.coerce.number().int().min(500).default(5000),
});

export type Env = z.infer<typeof envSchema>;
let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    if (process.env.NODE_ENV !== 'test' && existsSync('.env')) process.loadEnvFile('.env');
    // Une ligne « CLE= » laissée vide dans .env vaut « non définie » (valeur par défaut).
    const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
    const parsed = envSchema.safeParse(raw);
    if (!parsed.success) {
      console.error('Configuration invalide', parsed.error.issues);
      throw new Error('Configuration invalide');
    }
    if (parsed.data.NODE_ENV === 'production' && parsed.data.JWT_ACCESS_SECRET.startsWith('dev-only')) {
      throw new Error('JWT_ACCESS_SECRET doit être défini en production');
    }
    cached = parsed.data;
  }
  return cached;
}

export function resetEnvCache() {
  cached = undefined;
}
