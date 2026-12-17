/**
 * Rôles EasyBI. Le serveur décide toujours ; le web n'utilise ces listes que pour masquer des boutons.
 * EasyBI ne fait que lire : aucun rôle ne modifie les chiffres, qui viennent des autres logiciels.
 */
export const ROLES = ['BI_ADMIN', 'DIRECTION', 'LECTEUR'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = ['dashboard.read', 'finance.read', 'suite.manage', 'users.manage', 'audit.read'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  BI_ADMIN: PERMISSIONS,
  // Direction : tous les indicateurs, y compris marges, créances et trésorerie.
  DIRECTION: ['dashboard.read', 'finance.read', 'audit.read'],
  // Lecteur (chef de culture, responsable station) : récolte, rendements et coûts par kilo, sans finance.
  LECTEUR: ['dashboard.read'],
};

export function permissionsOf(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, p: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(p);
}

export const ROLE_LABELS: Record<Role, string> = {
  BI_ADMIN: 'Administrateur EasyBI',
  DIRECTION: 'Direction',
  LECTEUR: 'Lecteur',
};
