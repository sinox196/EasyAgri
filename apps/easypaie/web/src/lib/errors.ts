/** Messages en français pour les codes d'erreur stables renvoyés par l'API EasyPaie. */
const MESSAGES: Record<string, string> = {
  FILE_REQUIRED: 'Choisissez un fichier à importer.',
  INVALID_CREDENTIALS: 'E-mail ou mot de passe incorrect.',
  ACCOUNT_LOCKED: 'Trop de tentatives : compte bloqué 15 minutes.',
  UNAUTHENTICATED: 'Session expirée, reconnectez-vous.',
  SESSION_REVOKED: 'Session fermée, reconnectez-vous.',
  PASSWORD_CHANGE_REQUIRED: 'Changez d’abord votre mot de passe provisoire.',
  PASSWORD_UNCHANGED: 'Le nouveau mot de passe doit être différent.',
  FORBIDDEN: 'Votre rôle ne permet pas cette action.',
  NOT_FOUND: 'Introuvable.',
  VALIDATION_FAILED: 'Certains champs sont invalides.',
  MATRICULE_TAKEN: 'Ce matricule existe déjà.',
  EMAIL_TAKEN: 'Un compte utilise déjà cet e-mail.',
  STALE_VERSION: 'La fiche a été modifiée entre-temps : rechargez la page.',
  INVALID_STATE: 'Action impossible dans l’état actuel de la période.',
  CANNOT_CHANGE_OWN_ACCESS: 'Vous ne pouvez pas modifier votre propre rôle ni vous désactiver.',
  LAST_ADMIN: 'Il doit rester au moins un administrateur paie actif.',
  PERIOD_EXISTS: 'Une période existe déjà pour ce mois.',
  PERIOD_FROZEN: 'Période approuvée : elle ne peut plus être modifiée.',
  PERIOD_EMPTY: 'Aucun salarié dans la période : complétez d’abord les fiches paie.',
  SAME_PERSON: 'Double validation : la personne qui a préparé la paie ne peut pas l’approuver.',
  BAREME_MISSING: 'Aucun barème en vigueur pour ce mois.',
  BAREME_BEFORE_APPROVED: 'Date d’effet antérieure à une paie déjà approuvée : choisissez une date plus récente.',
  BAREME_DATE_TAKEN: 'Un barème existe déjà à cette date d’effet.',
  CALCULATION_ERRORS: 'Le calcul a échoué pour certains salariés.',
  RATE_REQUIRED: 'Indiquez le salaire ou le taux correspondant au mode de paie.',
  PROFILE_INCOMPLETE: 'Fiche paie incomplète.',
  RATE_LIMITED: 'Trop de requêtes, patientez un instant.',
  NETWORK: 'Serveur EasyPaie injoignable.',
  CONFLICT: 'Conflit avec une donnée existante.',
};

export function errorMessage(code: string | undefined): string {
  return (code && MESSAGES[code]) || 'Une erreur est survenue.';
}
