/** Activités de terrain et de station. `greenhouse` : la serre est obligatoire pour cette activité. */
export const ACTIVITIES = {
  RECOLTE: { label: 'Récolte', greenhouse: true, qualification: null },
  TAILLE: { label: 'Taille', greenhouse: true, qualification: null },
  EFFEUILLAGE: { label: 'Effeuillage', greenhouse: true, qualification: null },
  PALISSAGE: { label: 'Palissage', greenhouse: true, qualification: null },
  TRAITEMENT: { label: 'Traitement phytosanitaire', greenhouse: true, qualification: 'APPLICATION_PHYTO' },
  IRRIGATION: { label: 'Irrigation / fertigation', greenhouse: true, qualification: null },
  DESHERBAGE: { label: 'Désherbage', greenhouse: true, qualification: null },
  PLANTATION: { label: 'Plantation', greenhouse: true, qualification: null },
  CONDITIONNEMENT: { label: 'Conditionnement (station)', greenhouse: false, qualification: null },
  ENTRETIEN: { label: 'Entretien', greenhouse: false, qualification: null },
  AUTRE: { label: 'Autre', greenhouse: false, qualification: null },
} as const;
export type Activity = keyof typeof ACTIVITIES;
export const ACTIVITY_CODES = Object.keys(ACTIVITIES) as Activity[];

/** Durée maximale pointée par personne et par jour (toutes fiches confondues). */
export const MAX_HOURS_PER_DAY = 12;

export const LOT_STATUSES = ['PROVISIONAL', 'RELEASED', 'BLOCKED', 'RECALLED'] as const;
export type LotStatus = (typeof LOT_STATUSES)[number];
export const LOT_STATUS_LABELS: Record<LotStatus, string> = {
  PROVISIONAL: 'En attente qualité',
  RELEASED: 'Libéré',
  BLOCKED: 'Bloqué',
  RECALLED: 'Rappelé',
};

export const SHEET_STATUS_LABELS = { DRAFT: 'En saisie', VALIDATED: 'Validée' } as const;
export const INVOICE_STATUS_LABELS = { DRAFT: 'Brouillon', ISSUED: 'Émise' } as const;
export const MARKETS = ['LOCAL', 'EXPORT'] as const;
export type Market = (typeof MARKETS)[number];

export const WORKER_STATUS_LABELS: Record<string, string> = { ACTIVE: 'Actif', SUSPENDED: 'Suspendu', LEFT: 'Sorti' };

/** Articles vendus / récoltés (codes communs avec EasyStock). */
export const DEFAULT_SKUS = [
  { sku: 'TC-VRAC', label: 'Tomate cerise en vrac' },
  { sku: 'TC-GRAPPE', label: 'Tomate cerise grappe' },
  { sku: 'TC-BARQ-250', label: 'Tomate cerise barquette 250 g' },
  { sku: 'TC-BARQ-500', label: 'Tomate cerise barquette 500 g' },
];
