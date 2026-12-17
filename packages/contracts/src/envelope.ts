import { z } from 'zod';
import { appIdSchema } from './apps';

/**
 * Enveloppe commune à tous les événements de la suite.
 *
 * Les clés reprennent celles du dossier d'architecture : société, site, identifiant
 * métier, date effective, auteur, version. `eventId` est choisi par le producteur
 * (UUID écrit dans sa table outbox) : renvoyer le même événement ne crée jamais de doublon.
 */
export const eventEnvelopeSchema = z.object({
  eventId: z.uuid(),
  topic: z.string().min(3).max(100),
  version: z.number().int().positive(),
  source: appIdSchema,
  /** Société (slug), ex. « zina-fresh ». */
  companyId: z.string().min(1).max(64),
  /** Site physique (ferme, station), quand il a un sens. */
  siteId: z.string().max(64).nullish(),
  /** Clé métier stable de l'objet concerné, ex. « movement:<uuid> », « invoice:F-86 ». */
  subject: z.string().min(1).max(200),
  /** Relie une chaîne d'opérations (lot, commande, période de paie). */
  correlationId: z.string().max(200).nullish(),
  /** Auteur dans le logiciel source (identifiant opaque, jamais un nom). */
  actor: z.string().max(100).nullish(),
  /** Date effective de l'opération (pas la date d'envoi). */
  occurredAt: z.iso.datetime({ offset: true }),
  payload: z.record(z.string(), z.unknown()),
});

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

/** Événement tel que le hub le distribue : enveloppe + numéro d'ordre global. */
export interface DeliveredEvent extends EventEnvelope {
  seq: number;
  receivedAt: string;
}

export type PublishStatus = 'accepted' | 'duplicate' | 'conflict' | 'rejected';

export interface PublishResult {
  eventId: string;
  status: PublishStatus;
  seq?: number;
  error?: string;
}
