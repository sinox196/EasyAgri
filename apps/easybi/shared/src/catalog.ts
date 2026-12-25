/** Logiciels qui alimentent l'entrepôt EasyBI (par EasyHub uniquement). */
export const SOURCE_LABELS: Record<string, string> = {
  easyagri: 'EasyAgri',
  easyrh: 'EasyRH & Paie',
  easypaie: 'EasyPaie (ancien)',
  easystock: 'EasyStock',
  easycompta: 'EasyCompta',
};

export const LOT_STATUS_LABELS: Record<string, string> = {
  PROVISIONAL: 'En attente qualité',
  RELEASED: 'Libéré',
  BLOCKED: 'Bloqué',
  RECALLED: 'Rappelé',
};

export const ALERT_LABELS: Record<string, string> = {
  LOT_BLOCKED: 'Lots bloqués ou rappelés',
  LOT_PROVISIONAL: 'Lots en attente de libération',
  OVERDUE: 'Factures échues',
  DOC_REJECTED: 'Pièces rejetées par la comptabilité',
  COST_PER_KG_UP: 'Coût par kilo en hausse',
  PAYROLL_MISSING: 'Paie du mois précédent non reçue',
  HARVEST_DROP: 'Récolte en baisse',
};

/** Hausse du coût par kilo (mois terminé contre le précédent) au-delà de laquelle une alerte est levée. */
export const COST_PER_KG_ALERT = 0.15;
/** Baisse de la récolte des 7 derniers jours contre les 7 précédents au-delà de laquelle une alerte est levée. */
export const HARVEST_DROP_ALERT = 0.3;

/** Sujets EasyHub lus par EasyBI (page « Sources des données »). */
export const TOPIC_LABELS: Record<string, string> = {
  'agri.harvest.lot.received': 'Lots récoltés (EasyAgri)',
  'agri.lot.status_changed': 'Décisions qualité sur les lots (EasyAgri)',
  'agri.invoice.issued': 'Factures de vente (EasyAgri)',
  'paie.period.approved': 'Paies approuvées, coût ventilé par cycle (EasyRH & Paie)',
  'stock.movement.posted': 'Mouvements de stock valorisés (EasyStock)',
  'compta.document.status': 'Statut comptable des pièces (EasyCompta)',
  'compta.payment.matched': 'Encaissements clients (EasyCompta)',
};
