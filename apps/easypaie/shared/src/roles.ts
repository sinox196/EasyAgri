/**
 * Rôles EasyPaie. Le serveur décide toujours ; le web n'utilise ces listes que pour masquer des boutons.
 * Double validation : celui qui prépare une période ne peut pas l'approuver.
 */
export const ROLES = ['PAIE_ADMIN', 'PAIE_AGENT', 'DIRECTION', 'COMPTABLE'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'employees.read',
  'profiles.read',
  'profiles.write',
  'periods.read',
  'periods.prepare',
  'periods.approve',
  'payslips.read',
  'exports.read',
  'bareme.write',
  'dashboard.read',
  'users.manage',
  'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  PAIE_ADMIN: PERMISSIONS,
  PAIE_AGENT: PERMISSIONS.filter((p) => !['periods.approve', 'bareme.write', 'users.manage'].includes(p)),
  // La direction approuve (deuxième validation) et suit les coûts.
  DIRECTION: ['employees.read', 'periods.read', 'periods.approve', 'payslips.read', 'exports.read', 'dashboard.read'],
  // Le comptable contrôle les totaux et récupère les états, sans modifier la paie.
  COMPTABLE: ['employees.read', 'periods.read', 'exports.read', 'dashboard.read'],
};

export function permissionsOf(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, p: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(p);
}

export const ROLE_LABELS: Record<Role, string> = {
  PAIE_ADMIN: 'Administrateur paie',
  PAIE_AGENT: 'Gestionnaire paie',
  DIRECTION: 'Direction',
  COMPTABLE: 'Comptable',
};
