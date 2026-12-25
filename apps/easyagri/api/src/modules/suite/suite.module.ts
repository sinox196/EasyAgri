import { Controller, Get, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit, Post } from '@nestjs/common';
import {
  APPS,
  HubClient,
  topicsFor,
  type DeliveredEvent,
  type PayloadOf,
  type comptaDocumentStatus,
  type comptaPaymentMatched,
  type paiePeriodApproved,
  type stockMovementPosted,
} from '@easy/contracts';
import { fromMillimes, toMillimes } from '@easy/agri-shared';
import { InboxConsumer, OutboxRelay, type RawTx } from '@easy/suite-node';
import { AuditService } from '../../common/audit';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { env } from '../../config/env';
import { PrismaService, Tx } from '../../prisma';
import { applyRhWorker } from '../workers/workers.module';

/** Coût main-d'œuvre de la période (la paie fait foi) : remplace ce qui avait été reçu pour ce mois. */
async function applyPayroll(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof paiePeriodApproved>;
  await tx.laborCost.deleteMany({ where: { month: p.period } });
  const known = new Set((await tx.cycle.findMany({ where: { id: { in: p.costBreakdown.map((b) => b.cycleId).filter((x): x is string => !!x) } }, select: { id: true } })).map((c) => c.id));
  if (p.costBreakdown.length) {
    await tx.laborCost.createMany({
      data: p.costBreakdown.map((b) => ({
        month: p.period,
        costCenter: b.costCenter,
        cycleId: b.cycleId && known.has(b.cycleId) ? b.cycleId : null,
        employerCost: b.employerCost,
        hours: b.hours,
      })),
    });
  }
  const data = { headcount: p.headcount, gross: p.gross, employerCost: p.employerCost, receivedAt: new Date() };
  await tx.payrollPeriod.upsert({ where: { month: p.period }, create: { month: p.period, ...data }, update: data });
}

/**
 * Sortie d'intrant ou d'emballage imputée à un cycle : EasyStock porte la référence CYCLE et l'identifiant
 * (ou le code) du cycle. Une sortie (quantité négative) devient un coût positif pour le cycle ; un retour
 * en stock le diminue. Les autres mouvements ne concernent pas EasyAgri.
 */
async function applyStockMovement(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof stockMovementPosted>;
  if ((p.referenceType ?? '').toUpperCase() !== 'CYCLE' || !p.referenceId) return;
  const ref = p.referenceId.trim();
  const cycle = await tx.cycle.findFirst({ where: /^[0-9a-f-]{36}$/i.test(ref) ? { id: ref } : { code: ref.toUpperCase() } });
  if (!cycle) throw new Error(`cycle « ${ref} » inconnu d'EasyAgri (mouvement ${p.movementId})`);
  const neg = (v: string) => fromMillimes(-toMillimes(Number(v).toFixed(3)));
  await tx.cycleInput.upsert({
    where: { movementId: p.movementId },
    create: { movementId: p.movementId, cycleId: cycle.id, sku: p.sku, productName: p.productName, unit: p.unit, quantity: neg(p.quantity), totalCost: neg(p.totalCost), postedAt: new Date(ev.occurredAt) },
    update: {},
  });
}

/** Retour d'EasyCompta sur une facture : acceptée (numéro de pièce) ou rejetée (motif). */
async function applyComptaStatus(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof comptaDocumentStatus>;
  if (p.sourceApp !== 'easyagri') return;
  const number = /\/VENTE\/([^/]+)\/V\d+$/.exec(p.externalKey)?.[1];
  if (!number) return;
  await tx.invoice.updateMany({ where: { number }, data: { comptaStatus: p.status, comptaNumber: p.comptaNumber, comptaReason: p.reason } });
}

/** Encaissement lettré par EasyCompta : cumulé sur la facture (une fois par événement, garanti par l'inbox). */
async function applyPayment(tx: Tx, ev: DeliveredEvent) {
  const p = ev.payload as PayloadOf<typeof comptaPaymentMatched>;
  const inv = await tx.invoice.findUnique({ where: { number: p.invoiceNumber } });
  if (!inv) throw new Error(`facture ${p.invoiceNumber} inconnue d'EasyAgri`);
  const paid = toMillimes(inv.paidAmount.toFixed(3)) + toMillimes(Number(p.amount).toFixed(3));
  await tx.invoice.update({
    where: { id: inv.id },
    data: { paidAmount: fromMillimes(paid), fullyPaid: p.fullyPaid || paid >= toMillimes(inv.totalInclTax.toFixed(3)) },
  });
}

/**
 * Liaison EasyHub d'EasyAgri, dans les deux sens :
 * - sortie : outbox → hub (`agri.work.validated` vers la paie (EasyRH & Paie), lots et statuts vers EasyStock et EasyBI,
 *   factures vers EasyCompta et EasyBI) ;
 * - entrée : salariés (EasyRH), coût de paie (EasyRH & Paie), intrants par cycle (EasyStock), retours et
 *   encaissements (EasyCompta).
 */
@Injectable()
export class HubService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('EasyHub');
  private timers: NodeJS.Timeout[] = [];
  private busy = { out: false, in: false };
  private lastPurge = 0;
  readonly relay: OutboxRelay;
  readonly inbox: InboxConsumer;

  constructor(prisma: PrismaService) {
    this.relay = new OutboxRelay({ db: prisma, source: 'easyagri', logger: this.logger, companyIdFor: () => env().COMPANY_ID });
    const asTx = (fn: (tx: Tx, ev: DeliveredEvent) => Promise<void>) => (tx: RawTx, ev: DeliveredEvent) => fn(tx as unknown as Tx, ev);
    this.inbox = new InboxConsumer({
      db: prisma,
      logger: this.logger,
      handlers: {
        'rh.employee.upserted': asTx((tx, ev) => applyRhWorker(tx, ev.payload as never, ev.occurredAt)),
        'paie.period.approved': asTx(applyPayroll),
        'stock.movement.posted': asTx(applyStockMovement),
        'compta.document.status': asTx(applyComptaStatus),
        'compta.payment.matched': asTx(applyPayment),
      },
    });
  }

  onModuleInit() {
    const { HUB_URL, HUB_API_KEY, HUB_RELAY_INTERVAL_MS, HUB_PULL_INTERVAL_MS, NODE_ENV } = env();
    if (!HUB_URL || !HUB_API_KEY) {
      this.logger.warn('HUB_URL / HUB_API_KEY absents : EasyAgri fonctionne seul (salariés saisis à la main, rien n’est envoyé)');
      return;
    }
    this.configure(new HubClient({ baseUrl: HUB_URL, apiKey: HUB_API_KEY }));
    if (NODE_ENV === 'test') return;
    this.timers.push(setInterval(() => void this.tickOut(), HUB_RELAY_INTERVAL_MS));
    this.timers.push(setInterval(() => void this.tickIn(), HUB_PULL_INTERVAL_MS));
    this.logger.log(`Liaison EasyHub active (${HUB_URL}) — reçoit : ${topicsFor('easyagri').join(', ')}`);
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }

  configure(client: HubClient | undefined) {
    this.relay.configure(client);
    this.inbox.configure(client);
  }

  private async tickOut() {
    if (this.busy.out) return;
    this.busy.out = true;
    try {
      await this.relay.drain();
      if (Date.now() - this.lastPurge > 3_600_000) {
        this.lastPurge = Date.now();
        await this.relay.purgePublished();
      }
    } catch (err) {
      this.logger.error(`envoi : ${String(err)}`);
    } finally {
      this.busy.out = false;
    }
  }

  private async tickIn() {
    if (this.busy.in) return;
    this.busy.in = true;
    try {
      await this.inbox.drain();
    } catch {
      // déjà journalisé par InboxConsumer ; nouvel essai au prochain tour
    } finally {
      this.busy.in = false;
    }
  }

  /** Synchronisation immédiate (bouton « Synchroniser » et tests). */
  async syncNow() {
    const received = await this.inbox.drain();
    const sent = await this.relay.drain();
    return { received, sent };
  }
}

@Controller('suite')
export class SuiteController {
  constructor(
    private readonly hub: HubService,
    private readonly audit: AuditService,
  ) {}

  @Get('status')
  @RequirePermission('users.manage')
  async status() {
    return {
      app: APPS.easyagri,
      companyId: env().COMPANY_ID,
      receives: topicsFor('easyagri'),
      outbox: await this.hub.relay.status(),
      inbox: await this.hub.inbox.status(),
    };
  }

  @Post('sync')
  @RequirePermission('users.manage')
  async sync(@CurrentUser() u: AuthUser) {
    const r = await this.hub.syncNow();
    await this.audit.log(u, { action: 'suite.synced', entityType: 'Suite', data: { received: r.received.applied, sent: r.sent.sent } });
    return r;
  }

  @Post('retry')
  @RequirePermission('users.manage')
  retry() {
    return this.hub.inbox.retryFailed();
  }
}

@Module({ controllers: [SuiteController], providers: [HubService], exports: [HubService] })
export class SuiteModule {}
