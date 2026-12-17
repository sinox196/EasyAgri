import type { DeliveredEvent, EventEnvelope, PublishResult } from './envelope';

export interface HubClientOptions {
  /** Adresse du hub sur le réseau local, ex. http://hub:4100 */
  baseUrl: string;
  /** Clé du logiciel appelant (HUB_KEYS côté hub). */
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class HubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'HubError';
  }
}

/**
 * Client minimal du hub, utilisé par chaque logiciel :
 * - `publish` envoie les événements de sa table outbox (idempotent par eventId) ;
 * - `pull` lit les événements qui lui sont destinés, après son curseur ;
 * - `ack` avance son curseur une fois les événements appliqués chez lui.
 */
export class HubClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: HubClientOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.opts.apiKey}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!res.ok) throw new HubError(`hub ${method} ${path} → ${res.status}`, res.status, data);
    return data as T;
  }

  publish(events: EventEnvelope[]): Promise<{ results: PublishResult[] }> {
    return this.request('POST', '/v1/events', { events });
  }

  pull(opts: { after?: number; limit?: number } = {}): Promise<{ events: DeliveredEvent[]; cursor: number }> {
    const q = new URLSearchParams();
    if (opts.after !== undefined) q.set('after', String(opts.after));
    if (opts.limit !== undefined) q.set('limit', String(opts.limit));
    const qs = q.toString();
    return this.request('GET', `/v1/events${qs ? `?${qs}` : ''}`);
  }

  ack(cursor: number): Promise<{ cursor: number }> {
    return this.request('POST', '/v1/ack', { cursor });
  }
}
