/**
 * Rôles EasyRH (dossier d'architecture, page 15 « Qui peut voir, modifier ou valider ? »).
 * Le serveur décide toujours ; le web n'utilise ces listes que pour masquer des boutons.
 */
export const ROLES = ['RH_ADMIN', 'RH_AGENT', 'CHEF_EQUIPE', 'DIRECTION'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'employees.read',
  'employees.write',
  'contracts.read',
  'contracts.write',
  'identity.read',
  'identity.write',
  'qualifications.read',
  'qualifications.write',
  'badges.manage',
  'org.read',
  'org.write',
  'users.manage',
  'audit.read',
  'dashboard.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  RH_ADMIN: PERMISSIONS,
  RH_AGENT: PERMISSIONS.filter((p) => p !== 'users.manage'),
  // Le chef voit son équipe et l'aptitude utile, jamais les pièces d'identité ni les contrats.
  CHEF_EQUIPE: ['employees.read', 'qualifications.read', 'org.read'],
  // La direction voit les effectifs et indicateurs, pas les données personnelles sensibles.
  DIRECTION: ['employees.read', 'contracts.read', 'qualifications.read', 'org.read', 'dashboard.read'],
};

/** Le chef d'équipe ne voit que les salariés des équipes qu'il encadre. */
export const TEAM_SCOPED_ROLES: readonly Role[] = ['CHEF_EQUIPE'];

export function permissionsOf(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, p: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(p);
}

export const ROLE_LABELS: Record<Role, string> = {
  RH_ADMIN: 'Administrateur RH',
  RH_AGENT: 'Gestionnaire RH',
  CHEF_EQUIPE: "Chef d'équipe",
  DIRECTION: 'Direction',
};
