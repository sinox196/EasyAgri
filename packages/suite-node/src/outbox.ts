import { validatePayload } from '@easy/contracts';

/**
 * Accès SQL minimal commun à tous les clients Prisma (chaque logiciel a le sien).
 * Requêtes paramétrées ($1, $2…) : aucune valeur n'est concaténée dans le SQL.
 */
export interface RawTx {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

export interface RawDb extends RawTx {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $transaction<R>(fn: (tx: any) => Promise<R>, options?: any): Promise<R>;
}

/**
 * Table attendue dans chaque logiciel (modèle Prisma `OutboxEvent`, voir docs/INTEGRATION.md) :
 *   outbox_events(id uuid, ["organizationId" uuid], topic, version, subject, payload jsonb, "actorId" uuid,
 *                 "occurredAt", "createdAt", status PENDING|PUBLISHED|FAILED, attempts, "nextAttemptAt",
 *                 "lastError", "publishedAt", "hubSeq")
 */
export interface SuiteEventInput {
  /** Seulement pour les logiciels multi-sociétés (EasyStock). */
  organizationId?: string;
  topic: string;
  version: number;
  /** Clé métier stable, ex. `movement:<uuid>`, `employee:<uuid>`. */
  subject: string;
  payload: Record<string, unknown>;
  actorId?: string | null;
  occurredAt: Date;
}

/**
 * Enregistre un événement dans la transaction de l'appelant (outbox transactionnelle) :
 * l'opération métier et son événement sont validés ou annulés ensemble.
 *
 * Le payload est vérifié ici, à la source. Un écart de contrat ne bloque jamais l'opération :
 * l'événement est stocké en FAILED avec le motif, visible dans l'état de la liaison.
 */
export async function enqueueSuiteEvent(tx: RawTx, e: SuiteEventInput, onInvalid?: (msg: string) => void): Promise<void> {
  const check = validatePayload({ topic: e.topic, version: e.version, payload: e.payload });
  if (!check.ok) onInvalid?.(`${e.topic} ${e.subject} : ${check.error}`);
  const failed = check.ok ? null : `contrat non respecté : ${check.error}`;
  const cols = ['id', 'topic', 'version', 'subject', 'payload', '"actorId"', '"occurredAt"', 'status', '"lastError"'];
  const vals = ['gen_random_uuid()', '$1', '$2', '$3', '$4::jsonb', '$5::uuid', '$6', failed ? `'FAILED'` : `'PENDING'`, '$7'];
  const params: unknown[] = [e.topic, e.version, e.subject, JSON.stringify(e.payload), e.actorId ?? null, e.occurredAt, failed];
  if (e.organizationId) {
    cols.push('"organizationId"');
    vals.push('$8::uuid');
    params.push(e.organizationId);
  }
  await tx.$executeRawUnsafe(`INSERT INTO outbox_events (${cols.join(', ')}) VALUES (${vals.join(', ')})`, ...params);
}
