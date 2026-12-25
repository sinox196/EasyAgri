import { z } from 'zod';
import { APPS, type AppId } from './apps';
import type { EventEnvelope } from './envelope';

/** Quantité ou montant décimal transmis en texte (jamais en flottant). */
const decimal = z.string().regex(/^-?\d+(\.\d{1,6})?$/, 'décimal attendu, ex. "12.500"');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date AAAA-MM-JJ attendue');
const month = z.string().regex(/^\d{4}-\d{2}$/, 'mois AAAA-MM attendu');

/**
 * - `normal` : données opérationnelles.
 * - `restricted` : données individuelles (personnes, rendement, rémunération). Jamais
 *   distribuées à EasyBI ; la liste des consommateurs est vérifiée par un test.
 */
export type Sensitivity = 'normal' | 'restricted';

export interface TopicDefinition<S extends z.ZodType = z.ZodType> {
  topic: string;
  version: number;
  producer: AppId;
  consumers: AppId[];
  sensitivity: Sensitivity;
  /** `live` : publié aujourd'hui. `planned` : contrat figé, producteur pas encore livré. */
  status: 'live' | 'planned';
  description: string;
  payload: S;
}

function topic<S extends z.ZodType>(def: TopicDefinition<S>): TopicDefinition<S> {
  return def;
}

// ───────────────────────────── EasyStock ─────────────────────────────

export const stockMovementPosted = topic({
  topic: 'stock.movement.posted',
  version: 1,
  producer: 'easystock',
  consumers: ['easycompta', 'easyagri', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description:
    "Un mouvement de stock validé (réception, sortie, transfert, ajustement, inventaire, blocage). " +
    "Quantité et coût signés : positif = entrée, négatif = sortie. EasyCompta valorise, EasyAgri rattache " +
    "les sorties d'intrants et d'emballages au cycle indiqué dans la référence.",
  payload: z.object({
    movementId: z.uuid(),
    type: z.string().min(1),
    productId: z.uuid(),
    sku: z.string().min(1),
    productName: z.string().min(1),
    unit: z.string().min(1),
    warehouseId: z.uuid(),
    warehouseCode: z.string().min(1),
    quantity: decimal,
    unitCost: decimal,
    totalCost: decimal,
    currency: z.string().length(3),
    balanceAfter: decimal,
    lotNumber: z.string().nullable(),
    expiryDate: day.nullable(),
    referenceType: z.string().nullable(),
    referenceId: z.string().nullable(),
    reason: z.string().nullable(),
  }),
});

// ───────────────────────────── EasyRH ─────────────────────────────

export const rhEmployeeUpserted = topic({
  topic: 'rh.employee.upserted',
  version: 1,
  producer: 'easyrh',
  consumers: ['easyagri'],
  sensitivity: 'restricted',
  status: 'live',
  description:
    "Création ou mise à jour d'un dossier salarié (matricule, statut, contrat en cours, sites, badge, habilitations). " +
    "Ni CIN, ni CNSS, ni coordonnées : ces données restent dans EasyRH. Toujours l'état complet du dossier (le dernier reçu fait foi).",
  payload: z.object({
    employeeId: z.uuid(),
    matricule: z.string().min(1),
    displayName: z.string().min(1),
    status: z.enum(['ACTIVE', 'SUSPENDED', 'LEFT']),
    contractType: z.string().min(1),
    payRegime: z.string().min(1),
    /** Codes des sites autorisés (FERME, STATION…), communs à tous les logiciels. */
    siteCodes: z.array(z.string().min(1)),
    teamCode: z.string().nullable(),
    hiredOn: day,
    leftOn: day.nullable(),
    /** Contenu opaque du QR du badge : EasyAgri terrain retrouve la personne en le scannant. */
    badgeToken: z.string().min(16),
    /** Habilitations (ex. APPLICATION_PHYTO) et leur échéance, pour bloquer une affectation non habilitée. */
    qualifications: z.array(z.object({ code: z.string().min(1), validUntil: day.nullable() })),
  }),
});

// ───────────────────────────── EasyAgri ─────────────────────────────

export const agriHarvestLotReceived = topic({
  topic: 'agri.harvest.lot.received',
  version: 1,
  producer: 'easyagri',
  consumers: ['easystock', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description:
    "Lot brut réceptionné à la station après pesée. EasyStock crée l'entrée du lot dans le dépôt station. " +
    "Un lot PROVISIONAL entre bloqué (statut phytosanitaire non confirmé).",
  payload: z.object({
    lotCode: z.string().min(1),
    cycleId: z.uuid(),
    greenhouse: z.string().min(1),
    variety: z.string().min(1),
    sku: z.string().min(1),
    netKg: decimal,
    crates: z.number().int().nonnegative(),
    harvestedOn: day,
    warehouseCode: z.string().min(1),
    status: z.enum(['PROVISIONAL', 'RELEASED', 'BLOCKED']),
  }),
});

export const agriLotStatusChanged = topic({
  topic: 'agri.lot.status_changed',
  version: 1,
  producer: 'easyagri',
  consumers: ['easystock', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description:
    "Libération, blocage ou rappel d'un lot (brut ou fini) décidé par la qualité. EasyStock bloque ou " +
    "débloque la quantité du lot ; un rappel liste aussi les lots descendants.",
  payload: z.object({
    lotCode: z.string().min(1),
    status: z.enum(['RELEASED', 'BLOCKED', 'RECALLED']),
    reason: z.string().min(1),
    descendantLotCodes: z.array(z.string()),
  }),
});

export const agriWorkValidated = topic({
  topic: 'agri.work.validated',
  version: 1,
  producer: 'easyagri',
  consumers: ['easyrh'],
  sensitivity: 'restricted',
  status: 'live',
  description:
    "Journée de travail validée par le responsable : segments par serre et activité, pauses exclues, " +
    "kilos nets attribués. Base de la prépaie.",
  payload: z.object({
    employeeId: z.uuid(),
    matricule: z.string().min(1),
    workDate: day,
    segments: z.array(
      z.object({
        cycleId: z.uuid().nullable(),
        greenhouse: z.string().nullable(),
        activity: z.string().min(1),
        hours: decimal,
        netKgAttributed: decimal,
      }),
    ),
    validatedBy: z.string().min(1),
  }),
});

export const agriInvoiceIssued = topic({
  topic: 'agri.invoice.issued',
  version: 1,
  producer: 'easyagri',
  consumers: ['easycompta', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description:
    "Facture de vente émise sur les quantités réellement livrées. `externalKey` (ex. ZF/VENTE/F-86/V1) " +
    "permet à EasyCompta de retrouver la pièce si une réponse est perdue.",
  payload: z.object({
    externalKey: z.string().min(1),
    invoiceNumber: z.string().min(1),
    issuedOn: day,
    customerCode: z.string().min(1),
    /** Raison sociale du client (ajout compatible : absent des envois les plus anciens). */
    customerName: z.string().min(1).optional(),
    market: z.enum(['LOCAL', 'EXPORT']),
    currency: z.string().length(3),
    exchangeRate: decimal,
    rateDate: day,
    deliveryNotes: z.array(z.string()),
    lines: z.array(
      z.object({
        sku: z.string().min(1),
        quantityKg: decimal,
        unitPrice: decimal,
        amount: decimal,
      }),
    ),
    totalExclTax: decimal,
    totalInclTax: decimal,
    dueOn: day,
  }),
});

// ───────────────────── Paie (dans EasyRH & Paie) ─────────────────────

export const paiePeriodApproved = topic({
  topic: 'paie.period.approved',
  version: 1,
  producer: 'easyrh',
  consumers: ['easycompta', 'easyagri', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description:
    "Période de paie approuvée (double validation). Totaux et coût employeur ventilé par centre de coût / " +
    "cycle uniquement : aucun montant individuel ne quitte EasyRH & Paie par le hub.",
  payload: z.object({
    periodId: z.uuid(),
    period: month,
    externalKey: z.string().min(1),
    headcount: z.number().int().nonnegative(),
    gross: decimal,
    net: decimal,
    employerCost: decimal,
    contributions: z.array(z.object({ code: z.string().min(1), amount: decimal })),
    costBreakdown: z.array(
      z.object({ costCenter: z.string().min(1), cycleId: z.uuid().nullable(), employerCost: decimal, hours: decimal }),
    ),
  }),
});

// ───────────────────────────── EasyCompta ─────────────────────────────

export const comptaDocumentStatus = topic({
  topic: 'compta.document.status',
  version: 1,
  producer: 'easycompta',
  consumers: ['easystock', 'easyagri', 'easyrh', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description:
    "Retour de statut d'une pièce envoyée à la comptabilité : acceptée (avec son numéro EasyCompta) ou " +
    "rejetée (motif). Le logiciel source affiche ce statut à côté de son document.",
  payload: z.object({
    externalKey: z.string().min(1),
    sourceApp: z.string().min(1),
    status: z.enum(['ACCEPTED', 'REJECTED']),
    journal: z.string().nullable(),
    comptaNumber: z.string().nullable(),
    reason: z.string().nullable(),
  }),
});

export const comptaPaymentMatched = topic({
  topic: 'compta.payment.matched',
  version: 1,
  producer: 'easycompta',
  consumers: ['easyagri', 'easybi'],
  sensitivity: 'normal',
  status: 'live',
  description: 'Encaissement rapproché (lettrage) sur une facture client, partiel ou total.',
  payload: z.object({
    invoiceNumber: z.string().min(1),
    amount: decimal,
    currency: z.string().length(3),
    amountTnd: decimal,
    paidOn: day,
    fullyPaid: z.boolean(),
  }),
});

// ───────────────────────────── Catalogue ─────────────────────────────

export const TOPICS: TopicDefinition[] = [
  stockMovementPosted,
  rhEmployeeUpserted,
  agriHarvestLotReceived,
  agriLotStatusChanged,
  agriWorkValidated,
  agriInvoiceIssued,
  paiePeriodApproved,
  comptaDocumentStatus,
  comptaPaymentMatched,
];

const BY_NAME = new Map(TOPICS.map((t) => [t.topic, t]));

export function getTopic(name: string): TopicDefinition | undefined {
  return BY_NAME.get(name);
}

export function canProduce(app: AppId, topicName: string): boolean {
  const t = BY_NAME.get(topicName);
  return !!t && t.producer === app && APPS[app].topicPrefixes.some((p) => topicName.startsWith(p));
}

export function canConsume(app: AppId, topicName: string): boolean {
  return BY_NAME.get(topicName)?.consumers.includes(app) ?? false;
}

/** Sujets qu'un logiciel reçoit. */
export function topicsFor(app: AppId): string[] {
  return TOPICS.filter((t) => t.consumers.includes(app)).map((t) => t.topic);
}

/** Payload typé d'un sujet. */
export type PayloadOf<T extends TopicDefinition> = z.infer<T['payload']>;

/**
 * Vérifie qu'un événement respecte le catalogue : sujet connu, version attendue,
 * payload conforme. Renvoie un message en français en cas d'écart.
 */
export function validatePayload(e: Pick<EventEnvelope, 'topic' | 'version' | 'payload'>): { ok: true } | { ok: false; error: string } {
  const def = BY_NAME.get(e.topic);
  if (!def) return { ok: false, error: `sujet inconnu : ${e.topic}` };
  if (def.version !== e.version) return { ok: false, error: `version ${e.version} non prise en charge pour ${e.topic} (attendue : ${def.version})` };
  const parsed = def.payload.safeParse(e.payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `payload invalide (${issue.path.join('.') || 'racine'}) : ${issue.message}` };
  }
  return { ok: true };
}
