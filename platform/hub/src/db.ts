import { Pool, type PoolConfig } from 'pg';

/**
 * Schéma du hub. Idempotent : appliqué à chaque démarrage.
 * - hub_events : journal append-only (trigger), ordonné par `seq`.
 * - hub_cursors : position de lecture de chaque logiciel consommateur.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS hub_events (
  seq            BIGSERIAL PRIMARY KEY,
  event_id       UUID        NOT NULL UNIQUE,
  topic          TEXT        NOT NULL,
  version        INT         NOT NULL,
  source         TEXT        NOT NULL,
  company_id     TEXT        NOT NULL,
  site_id        TEXT,
  subject        TEXT        NOT NULL,
  correlation_id TEXT,
  actor          TEXT,
  occurred_at    TIMESTAMPTZ NOT NULL,
  received_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload        JSONB       NOT NULL,
  fingerprint    TEXT        NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_events_topic_seq ON hub_events (topic, seq);
CREATE INDEX IF NOT EXISTS hub_events_subject ON hub_events (company_id, subject);

CREATE TABLE IF NOT EXISTS hub_cursors (
  consumer   TEXT PRIMARY KEY,
  last_seq   BIGINT      NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION hub_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'hub_events est en ajout seul (append-only)';
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'hub_events_no_update' AND tgrelid = 'hub_events'::regclass) THEN
    CREATE TRIGGER hub_events_no_update BEFORE UPDATE OR DELETE ON hub_events
      FOR EACH ROW EXECUTE FUNCTION hub_events_append_only();
  END IF;
END $$;
`;

/** Verrou consultatif qui sérialise les écritures : l'ordre des `seq` est l'ordre de commit. */
export const PUBLISH_LOCK_ID = 7_310_001;

export function createPool(connectionString: string, extra: PoolConfig = {}): Pool {
  return new Pool({ connectionString, max: 10, ...extra });
}

export async function migrate(pool: Pool): Promise<void> {
  await pool.query(SCHEMA_SQL);
}
