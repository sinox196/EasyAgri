/** Messages en français pour les codes d'erreur stables renvoyés par l'API EasyAgri. */
const MESSAGES: Record<string, string> = {
  FILE_REQUIRED: 'Choisissez un fichier à importer.',
  UNAUTHENTICATED: 'Session expirée : reconnectez-vous.',
  INVALID_CREDENTIALS: 'E-mail ou mot de passe incorrect.',
  ACCOUNT_LOCKED: 'Compte verrouillé quelques minutes après plusieurs échecs.',
  ACCOUNT_DISABLED: 'Compte désactivé.',
  PASSWORD_CHANGE_REQUIRED: 'Changez d’abord votre mot de passe provisoire.',
  SESSION_REVOKED: 'Session fermée : reconnectez-vous.',
  PASSWORD_UNCHANGED: 'Le nouveau mot de passe doit être différent de l’actuel.',
  WRONG_PASSWORD: 'Mot de passe actuel incorrect.',
  SAME_PASSWORD: 'Le nouveau mot de passe doit être différent.',
  FORBIDDEN: 'Action non autorisée pour votre rôle.',
  NOT_FOUND: 'Introuvable.',
  VALIDATION_FAILED: 'Certains champs sont invalides.',
  RATE_LIMITED: 'Trop de requêtes : patientez un instant.',
  EMAIL_TAKEN: 'Cet e-mail est déjà utilisé.',
  CANNOT_CHANGE_OWN_ACCESS: 'Vous ne pouvez pas modifier votre propre accès.',
  LAST_ADMIN: 'Il doit rester au moins un administrateur EasyAgri actif.',
  STALE_VERSION: 'Quelqu’un d’autre a modifié cette fiche : rechargez-la.',
  INVALID_STATE: 'Action impossible dans l’état actuel.',
  MATRICULE_TAKEN: 'Ce matricule existe déjà.',
  BADGE_TAKEN: 'Badge déjà attribué.',
  BADGE_UNKNOWN: 'Badge inconnu : salarié pas encore reçu d’EasyRH ?',
  GREENHOUSE_CODE_TAKEN: 'Ce code de serre existe déjà.',
  CUSTOMER_CODE_TAKEN: 'Ce code client existe déjà.',
  CYCLE_ACTIVE_EXISTS: 'Cette serre a déjà un cycle en cours : clôturez-le d’abord.',
  CYCLE_CODE_TAKEN: 'Un cycle existe déjà pour cette serre et cette campagne.',
  GREENHOUSE_INACTIVE: 'Serre désactivée.',
  CLOSE_BEFORE_PLANTING: 'La clôture ne peut pas précéder la plantation.',
  LOTS_AFTER_CLOSE: 'Des lots ont été pesés après cette date de clôture.',
  DATE_IN_FUTURE: 'Date dans le futur.',
  QUALIFICATION_MISSING: 'Habilitation manquante ou échue (application phytosanitaire).',
  HARVEST_BLOCKED_DAR: 'Récolte interdite : délai avant récolte (DAR) en cours dans cette serre.',
  NO_ACTIVE_CYCLE: 'Aucun cycle en cours dans cette serre à cette date.',
  SEGMENT_ERRORS: 'La fiche contient des erreurs à corriger avant validation.',
  SHEET_VALIDATED: 'Fiche déjà validée : rouvrez-la pour la corriger.',
  SHEET_EMPTY: 'Fiche vide.',
  CUSTOMER_INACTIVE: 'Client désactivé.',
  RATE_TND_MUST_BE_1: 'En dinars, le cours doit être 1.',
  INVOICE_FROZEN: 'Facture émise : elle ne peut plus être modifiée (faire un avoir).',
  INVOICE_EMPTY: 'Facture sans ligne.',
  NETWORK: 'Serveur EasyAgri injoignable.',
  UNKNOWN: 'Une erreur est survenue.',
};

export function errorMessage(code: string): string {
  return MESSAGES[code] ?? MESSAGES.UNKNOWN;
}

/** Libellé d'un contrôle de pointage (détails renvoyés par l'API). */
export function segmentIssueLabel(i: { code: string; worker?: string; details?: Record<string, unknown> }): string {
  const d = i.details ?? {};
  const who = i.worker ? `${i.worker} : ` : '';
  switch (i.code) {
    case 'WORKER_INACTIVE':
      return `${who}pas en activité à cette date (statut, embauche ou sortie).`;
    case 'QUALIFICATION_MISSING':
      return `${who}habilitation « application phytosanitaire » absente ou échue.`;
    case 'GREENHOUSE_REQUIRED':
      return `${who}serre obligatoire pour « ${d.activity} ».`;
    case 'WORKER_SITE':
      return `${who}non autorisé sur le site ${d.site} (serre ${d.greenhouse}).`;
    case 'NO_ACTIVE_CYCLE':
      return `${who}aucun cycle en cours dans la serre ${d.greenhouse}.`;
    case 'HARVEST_BLOCKED_DAR':
      return `${who}récolte interdite dans ${d.greenhouse} jusqu’au ${String(d.until).split('-').reverse().join('/')} (DAR ${d.product}).`;
    case 'REENTRY_BLOCKED':
      return `${who}délai de rentrée en cours dans ${d.greenhouse} (${d.product}).`;
    case 'DAY_TOO_LONG':
      return `${who}${String(d.hours).replace('.', ',')} h pointées ce jour (maximum ${d.max} h, toutes fiches).`;
    case 'GREENHOUSE_INACTIVE':
      return `${who}serre ${d.greenhouse} désactivée.`;
    default:
      return `${who}${errorMessage(i.code)}`;
  }
}
