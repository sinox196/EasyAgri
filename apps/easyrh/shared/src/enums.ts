export const EMPLOYEE_STATUSES = ['ACTIVE', 'SUSPENDED', 'LEFT'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const CONTRACT_TYPES = ['CDI', 'CDD', 'SAISONNIER', 'OCCASIONNEL', 'STAGE'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

/** Régime de sécurité sociale (à confirmer par population avec la CNSS, dossier p. 18 [2]). */
export const PAY_REGIMES = ['AGRICOLE', 'NON_AGRICOLE'] as const;
export type PayRegime = (typeof PAY_REGIMES)[number];

export const STATUS_LABELS: Record<EmployeeStatus, string> = { ACTIVE: 'Actif', SUSPENDED: 'Suspendu', LEFT: 'Sorti' };
export const CONTRACT_LABELS: Record<ContractType, string> = {
  CDI: 'CDI',
  CDD: 'CDD',
  SAISONNIER: 'Saisonnier',
  OCCASIONNEL: 'Occasionnel',
  STAGE: 'Stage',
};
export const REGIME_LABELS: Record<PayRegime, string> = { AGRICOLE: 'Régime agricole', NON_AGRICOLE: 'Régime non agricole' };

/** Habilitations et aptitudes usuelles ; d'autres codes libres restent possibles. */
export const QUALIFICATION_PRESETS = [
  { code: 'APTITUDE_MEDICALE', label: 'Aptitude médicale' },
  { code: 'APPLICATION_PHYTO', label: 'Application de produits phytosanitaires' },
  { code: 'HYGIENE_STATION', label: 'Formation hygiène station' },
  { code: 'CHARIOT', label: 'Conduite de chariot élévateur' },
  { code: 'TRACTEUR', label: 'Conduite de tracteur' },
  { code: 'SECOURISME', label: 'Secourisme' },
] as const;

/** Délais d'alerte avant échéance (dossier p. 14 : J-30 et J-7). */
export const ALERT_DAYS = [30, 7] as const;
