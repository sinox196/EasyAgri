/** Journaux de la comptabilité de Zina Fresh. Les quatre premiers sont alimentés par les autres logiciels. */
export const JOURNALS = {
  VT: { label: 'Ventes', source: 'easyagri' },
  PA: { label: 'Paie', source: 'easyrh' },
  ST: { label: 'Stocks', source: 'easystock' },
  BQ: { label: 'Banque', source: null },
  OD: { label: 'Opérations diverses', source: null },
  AN: { label: 'À-nouveaux', source: null },
} as const;
export type JournalCode = keyof typeof JOURNALS;
export const JOURNAL_CODES = Object.keys(JOURNALS) as JournalCode[];

/**
 * Plan comptable de départ (système comptable des entreprises tunisien, comptes à 8 chiffres).
 * L'expert-comptable le complète ; aucun compte n'est supprimé une fois mouvementé.
 */
export const DEFAULT_ACCOUNTS: { code: string; label: string }[] = [
  { code: '10100000', label: 'Capital social' },
  { code: '12000000', label: 'Résultats reportés' },
  { code: '31300003', label: "Stocks d'approvisionnements (intrants, emballages)" },
  { code: '40100000', label: "Fournisseurs d'exploitation" },
  { code: '40810000', label: 'Fournisseurs — factures non parvenues' },
  { code: '41100000', label: 'Clients' },
  { code: '42100000', label: 'Personnel — avances et acomptes' },
  { code: '42500000', label: 'Personnel — rémunérations dues' },
  { code: '43200000', label: 'État — impôts retenus à la source (IRPP)' },
  { code: '43280000', label: 'État — contribution sociale de solidarité' },
  { code: '43600000', label: 'État — TFP et FOPROLOS' },
  { code: '43660000', label: 'État — TVA collectée' },
  { code: '45311000', label: 'CNSS' },
  { code: '47100000', label: "Compte d'attente" },
  { code: '53200000', label: 'Banque' },
  { code: '54000000', label: 'Caisse' },
  { code: '60300121', label: "Variation des stocks d'approvisionnements" },
  { code: '64000000', label: 'Salaires et compléments de salaires' },
  { code: '64700000', label: 'Charges sociales légales' },
  { code: '65500000', label: 'Pertes de change' },
  { code: '66100000', label: 'Impôts et taxes sur rémunérations' },
  { code: '70700001', label: 'Ventes tomates cerises — marché local' },
  { code: '70700002', label: 'Ventes tomates cerises — export' },
  { code: '75500000', label: 'Gains de change' },
];

/** Classe du plan (1 à 7) = premier chiffre du compte. */
export const ACCOUNT_CLASSES: Record<string, string> = {
  '1': 'Capitaux propres et passifs non courants',
  '2': 'Actifs non courants',
  '3': 'Stocks',
  '4': 'Tiers',
  '5': 'Financiers',
  '6': 'Charges',
  '7': 'Produits',
};

/**
 * Opérations à imputer. Une règle associe (opération, clé, marché) à un compte ; la clé accepte « * »
 * (tout) ou un préfixe suivi de « * » (ex. « TC-* »). La règle de plus forte priorité gagne ; deux règles
 * à égalité en tête, ou aucune règle, créent une anomalie plutôt qu'une écriture devinée.
 */
export const OPERATIONS = {
  SALE_REVENUE: { label: 'Vente — produit (clé : article)', market: true },
  SALE_VAT: { label: 'Vente — TVA collectée', market: true },
  CUSTOMER: { label: 'Vente — compte client (clé : code client)', market: true },
  PAYROLL_GROSS: { label: 'Paie — salaires bruts et indemnités', market: false },
  PAYROLL_CHARGE: { label: 'Paie — charge patronale (clé : code de cotisation)', market: false },
  PAYROLL_DEBT: { label: 'Paie — dette envers l’organisme (clé : code de cotisation)', market: false },
  PAYROLL_NET: { label: 'Paie — net à payer', market: false },
  PAYROLL_ADVANCE: { label: 'Paie — avances retenues', market: false },
  STOCK_ACCOUNT: { label: 'Stock — compte de stock (clé : article)', market: false },
  STOCK_IN: { label: 'Stock — contrepartie d’une entrée (clé : type de mouvement)', market: false },
  STOCK_OUT: { label: 'Stock — contrepartie d’une sortie (clé : type de mouvement)', market: false },
  BANK: { label: 'Encaissement — compte de trésorerie (clé : BANQUE, CAISSE)', market: false },
  FX_LOSS: { label: 'Encaissement — perte de change', market: false },
  FX_GAIN: { label: 'Encaissement — gain de change', market: false },
} as const;
export type Operation = keyof typeof OPERATIONS;
export const OPERATION_CODES = Object.keys(OPERATIONS) as Operation[];

/** Cotisations à la charge de l'employeur (les autres sont retenues sur le salaire). */
export const EMPLOYER_CONTRIBUTIONS = ['CNSS_PATRONALE', 'AT', 'TFP', 'FOPROLOS'];
/** Mouvements de stock sans incidence comptable (déplacement ou blocage interne). */
export const NEUTRAL_STOCK_TYPES = ['TRANSFER_IN', 'TRANSFER_OUT', 'BLOCK', 'UNBLOCK'];

export const DEFAULT_RULES: { operation: Operation; key: string; market: 'LOCAL' | 'EXPORT' | null; account: string; priority: number }[] = [
  { operation: 'SALE_REVENUE', key: '*', market: 'LOCAL', account: '70700001', priority: 10 },
  { operation: 'SALE_REVENUE', key: '*', market: 'EXPORT', account: '70700002', priority: 10 },
  { operation: 'SALE_VAT', key: '*', market: null, account: '43660000', priority: 10 },
  { operation: 'CUSTOMER', key: '*', market: null, account: '41100000', priority: 10 },
  { operation: 'PAYROLL_GROSS', key: '*', market: null, account: '64000000', priority: 10 },
  { operation: 'PAYROLL_CHARGE', key: 'CNSS_PATRONALE', market: null, account: '64700000', priority: 100 },
  { operation: 'PAYROLL_CHARGE', key: 'AT', market: null, account: '64700000', priority: 100 },
  { operation: 'PAYROLL_CHARGE', key: 'TFP', market: null, account: '66100000', priority: 100 },
  { operation: 'PAYROLL_CHARGE', key: 'FOPROLOS', market: null, account: '66100000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'CNSS_SALARIALE', market: null, account: '45311000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'CNSS_PATRONALE', market: null, account: '45311000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'AT', market: null, account: '45311000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'IRPP', market: null, account: '43200000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'CSS', market: null, account: '43280000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'TFP', market: null, account: '43600000', priority: 100 },
  { operation: 'PAYROLL_DEBT', key: 'FOPROLOS', market: null, account: '43600000', priority: 100 },
  { operation: 'PAYROLL_NET', key: '*', market: null, account: '42500000', priority: 10 },
  { operation: 'PAYROLL_ADVANCE', key: '*', market: null, account: '42100000', priority: 10 },
  { operation: 'STOCK_ACCOUNT', key: '*', market: null, account: '31300003', priority: 10 },
  { operation: 'STOCK_IN', key: 'RECEIPT', market: null, account: '40810000', priority: 100 },
  { operation: 'STOCK_IN', key: 'OPENING', market: null, account: '47100000', priority: 100 },
  { operation: 'STOCK_IN', key: '*', market: null, account: '60300121', priority: 10 },
  { operation: 'STOCK_OUT', key: 'RECEIPT_REVERSAL', market: null, account: '40810000', priority: 100 },
  { operation: 'STOCK_OUT', key: 'SUPPLIER_RETURN', market: null, account: '40810000', priority: 100 },
  { operation: 'STOCK_OUT', key: '*', market: null, account: '60300121', priority: 10 },
  { operation: 'BANK', key: 'BANQUE', market: null, account: '53200000', priority: 100 },
  { operation: 'BANK', key: 'CAISSE', market: null, account: '54000000', priority: 100 },
  { operation: 'FX_LOSS', key: '*', market: null, account: '65500000', priority: 10 },
  { operation: 'FX_GAIN', key: '*', market: null, account: '75500000', priority: 10 },
];

export const ANOMALY_LABELS: Record<string, string> = {
  RULE_MISSING: 'Aucune règle d’imputation',
  RULE_AMBIGUOUS: 'Deux règles à égalité',
  ACCOUNT_INACTIVE: 'Compte désactivé ou inconnu',
  MONTH_LOCKED: 'Mois clôturé',
  UNBALANCED: 'Pièce déséquilibrée',
  CURRENCY: 'Devise non gérée',
  DUPLICATE: 'Pièce déjà comptabilisée',
  UNKNOWN_INVOICE: 'Facture inconnue',
};

export const SOURCE_LABELS: Record<string, string> = {
  easyagri: 'EasyAgri',
  easyrh: 'EasyRH & Paie',
  easypaie: 'EasyPaie (ancien)',
  easystock: 'EasyStock',
  easycompta: 'Saisie',
  migration: 'Reprise ancien logiciel',
};
