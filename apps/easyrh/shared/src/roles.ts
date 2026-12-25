/**
 * Rôles d'EasyRH & Paie (un seul logiciel, un seul compte par personne).
 * Le serveur décide toujours ; le web n'utilise ces listes que pour masquer des boutons.
 * Double validation de la paie : celui qui prépare une période ne peut pas l'approuver.
 */
export const ROLES = ['RH_ADMIN', 'RH_AGENT', 'PAIE_AGENT', 'CHEF_PRODUCTION', 'CHEF_EQUIPE', 'DIRECTION', 'COMPTABLE'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  // Ressources humaines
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
  // Paie
  'profiles.read',
  'profiles.write',
  'periods.read',
  'periods.prepare',
  'periods.approve',
  'payslips.read',
  'exports.read',
  'bareme.write',
  // Rendement et notes du chef de production
  'rendement.read',
  'rendement.write',
  'rendement.review',
  'rendement.settings',
  // Pointeuses ZKTeco et pointage
  'pointage.read',
  'pointage.manage',
  // Administration
  'users.manage',
  'audit.read',
  'dashboard.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const RH: Permission[] = [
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
  'pointage.read',
  'pointage.manage',
  'audit.read',
  'dashboard.read',
];
const PAIE: Permission[] = [
  'employees.read',
  'contracts.read',
  'org.read',
  'profiles.read',
  'profiles.write',
  'periods.read',
  'periods.prepare',
  'payslips.read',
  'exports.read',
  'rendement.read',
  'rendement.review',
  'pointage.read',
  'audit.read',
  'dashboard.read',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  RH_ADMIN: PERMISSIONS,
  RH_AGENT: RH,
  PAIE_AGENT: PAIE,
  // Le chef de production saisit les cadences et les notes, puis envoie ses fiches à la paie.
  // Il ne voit ni salaires, ni bulletins, ni données personnelles.
  CHEF_PRODUCTION: ['rendement.read', 'rendement.write', 'org.read'],
  // Le chef d'équipe voit son équipe et l'aptitude utile, jamais les pièces d'identité ni les contrats.
  CHEF_EQUIPE: ['employees.read', 'qualifications.read', 'org.read'],
  // La direction approuve la paie (deuxième validation) et suit effectifs et coûts.
  DIRECTION: ['employees.read', 'contracts.read', 'qualifications.read', 'org.read', 'periods.read', 'periods.approve', 'payslips.read', 'exports.read', 'rendement.read', 'pointage.read', 'dashboard.read'],
  // Le comptable contrôle les totaux et récupère les états, sans modifier la paie.
  COMPTABLE: ['employees.read', 'periods.read', 'exports.read', 'dashboard.read'],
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
  RH_ADMIN: 'Administrateur RH & Paie',
  RH_AGENT: 'Gestionnaire RH',
  PAIE_AGENT: 'Gestionnaire paie',
  CHEF_PRODUCTION: 'Chef de production',
  CHEF_EQUIPE: "Chef d'équipe",
  DIRECTION: 'Direction',
  COMPTABLE: 'Comptable',
};
