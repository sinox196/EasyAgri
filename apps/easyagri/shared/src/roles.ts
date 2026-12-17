/**
 * Rôles EasyAgri. Le serveur décide toujours ; le web n'utilise ces listes que pour masquer des boutons.
 */
export const ROLES = ['AGRI_ADMIN', 'CHEF_CULTURE', 'AGRONOME', 'QUALITE', 'COMMERCIAL', 'DIRECTION'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'farm.read',
  'farm.write',
  'treatments.write',
  'workers.read',
  'workers.write',
  'work.write',
  'work.validate',
  'harvest.write',
  'lots.quality',
  'sales.read',
  'sales.write',
  'dashboard.read',
  'users.manage',
  'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  AGRI_ADMIN: PERMISSIONS,
  // Chef de culture : pointage des équipes, validation des journées, pesées.
  CHEF_CULTURE: ['farm.read', 'workers.read', 'work.write', 'work.validate', 'harvest.write', 'dashboard.read'],
  // Agronome : serres, cycles, registre des traitements et délais avant récolte (DAR).
  AGRONOME: ['farm.read', 'farm.write', 'treatments.write', 'workers.read', 'dashboard.read'],
  // Qualité : libération, blocage et rappel des lots.
  QUALITE: ['farm.read', 'lots.quality', 'dashboard.read'],
  // Commercial : clients et factures (export et local).
  COMMERCIAL: ['farm.read', 'sales.read', 'sales.write', 'dashboard.read'],
  DIRECTION: ['farm.read', 'workers.read', 'sales.read', 'dashboard.read', 'audit.read'],
};

export function permissionsOf(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, p: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(p);
}

export const ROLE_LABELS: Record<Role, string> = {
  AGRI_ADMIN: 'Administrateur EasyAgri',
  CHEF_CULTURE: 'Chef de culture',
  AGRONOME: 'Agronome',
  QUALITE: 'Responsable qualité',
  COMMERCIAL: 'Commercial',
  DIRECTION: 'Direction',
};
