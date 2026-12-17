import { createHash } from 'node:crypto';
import type { EventEnvelope } from './envelope';

/** JSON canonique : clés triées à tous les niveaux, pour comparer deux contenus. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/**
 * Empreinte du contenu métier d'un événement. Même `eventId` + même empreinte = renvoi
 * (doublon ignoré) ; même `eventId` + empreinte différente = conflit à traiter.
 */
export function eventFingerprint(e: EventEnvelope): string {
  const material = canonicalJson({
    topic: e.topic,
    version: e.version,
    source: e.source,
    companyId: e.companyId,
    siteId: e.siteId ?? null,
    subject: e.subject,
    occurredAt: new Date(e.occurredAt).toISOString(),
    payload: e.payload,
  });
  return createHash('sha256').update(material).digest('hex');
}
