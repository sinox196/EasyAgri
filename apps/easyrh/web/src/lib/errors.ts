/** Messages en français pour les codes d'erreur stables renvoyés par l'API EasyRH. */
const MESSAGES: Record<string, string> = {
  FILE_REQUIRED: 'Choisissez un fichier à importer.',
  INVALID_CREDENTIALS: 'E-mail ou mot de passe incorrect.',
  ACCOUNT_LOCKED: 'Trop de tentatives : compte bloqué 15 minutes.',
  UNAUTHENTICATED: 'Session expirée, reconnectez-vous.',
  SESSION_REVOKED: 'Session fermée, reconnectez-vous.',
  PASSWORD_CHANGE_REQUIRED: 'Changez d’abord votre mot de passe provisoire.',
  PASSWORD_UNCHANGED: 'Le nouveau mot de passe doit être différent.',
  FORBIDDEN: 'Votre rôle ne permet pas cette action.',
  NOT_FOUND: 'Introuvable (ou hors de votre périmètre).',
  VALIDATION_FAILED: 'Certains champs sont invalides.',
  MATRICULE_TAKEN: 'Ce matricule existe déjà.',
  EMAIL_TAKEN: 'Un compte utilise déjà cet e-mail.',
  CODE_TAKEN: 'Ce code existe déjà.',
  CONTRACT_OVERLAP: 'Ce contrat chevauche un contrat existant.',
  CONTRACT_BEFORE_HIRE: 'Le contrat commence avant la date d’embauche.',
  LEFT_BEFORE_HIRE: 'La date de sortie est avant l’embauche.',
  STALE_VERSION: 'Le dossier a été modifié entre-temps : rechargez la page.',
  INVALID_STATE: 'Action impossible dans l’état actuel du dossier.',
  TEAM_NOT_FOUND: 'Équipe inconnue ou inactive.',
  SITE_NOT_FOUND: 'Site inconnu ou inactif.',
  LEADER_NOT_CHEF: 'Le responsable doit avoir un compte « Chef d’équipe » actif.',
  CANNOT_CHANGE_OWN_ACCESS: 'Vous ne pouvez pas modifier votre propre rôle ni vous désactiver.',
  LAST_ADMIN: 'Il doit rester au moins un administrateur RH actif.',
  RATE_LIMITED: 'Trop de requêtes, patientez un instant.',
  NETWORK: 'Serveur EasyRH injoignable.',
  CONFLICT: 'Conflit avec une donnée existante.',
};

export function errorMessage(code: string | undefined): string {
  return (code && MESSAGES[code]) || 'Une erreur est survenue.';
}
