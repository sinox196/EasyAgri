/**
 * Rôles EasyCompta. Le serveur décide toujours ; le web n'utilise ces listes que pour masquer des boutons.
 */
export const ROLES = ['COMPTA_ADMIN', 'COMPTABLE', 'TRESORERIE', 'DIRECTION'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'ledger.read',
  'entries.write',
  'rules.manage',
  'anomalies.resolve',
  'payments.write',
  'periods.close',
  'dashboard.read',
  'users.manage',
  'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  COMPTA_ADMIN: PERMISSIONS,
  // Comptable : écritures, règles d'imputation, anomalies, encaissements, clôture mensuelle.
  COMPTABLE: ['ledger.read', 'entries.write', 'rules.manage', 'anomalies.resolve', 'payments.write', 'periods.close', 'dashboard.read', 'audit.read'],
  // Trésorerie : encaissements clients et suivi des échéances.
  TRESORERIE: ['ledger.read', 'payments.write', 'dashboard.read'],
  DIRECTION: ['ledger.read', 'dashboard.read', 'audit.read'],
};

export function permissionsOf(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, p: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(p);
}

export const ROLE_LABELS: Record<Role, string> = {
  COMPTA_ADMIN: 'Administrateur EasyCompta',
  COMPTABLE: 'Comptable',
  TRESORERIE: 'Trésorerie',
  DIRECTION: 'Direction',
};
