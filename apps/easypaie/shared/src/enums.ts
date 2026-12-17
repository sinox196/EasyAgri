export const PERIOD_STATUSES = ['DRAFT', 'CALCULATED', 'PREPARED', 'APPROVED'] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

export const PERIOD_STATUS_LABELS: Record<PeriodStatus, string> = {
  DRAFT: 'Saisie des variables',
  CALCULATED: 'Calculée',
  PREPARED: 'Préparée (1re validation)',
  APPROVED: 'Approuvée',
};

export const EMPLOYEE_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Actif',
  SUSPENDED: 'Suspendu',
  LEFT: 'Sorti',
};

export const CONTRACT_LABELS: Record<string, string> = {
  CDI: 'CDI',
  CDD: 'CDD',
  SAISONNIER: 'Saisonnier',
  OCCASIONNEL: 'Occasionnel',
  STAGE: 'Stage',
  AUCUN: 'Sans contrat',
};

export const VARIABLE_SOURCES = ['MANUEL', 'EASYAGRI'] as const;
export type VariableSource = (typeof VARIABLE_SOURCES)[number];
