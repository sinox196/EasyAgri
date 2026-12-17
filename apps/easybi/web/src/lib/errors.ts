/** Messages en français pour les codes d'erreur stables renvoyés par l'API EasyBI. */
const MESSAGES: Record<string, string> = {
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
  LAST_ADMIN: 'Il doit rester au moins un administrateur EasyBI actif.',
  NETWORK: 'Serveur EasyBI injoignable.',
  UNKNOWN: 'Une erreur est survenue.',
};

export function errorMessage(code: string): string {
  return MESSAGES[code] ?? MESSAGES.UNKNOWN;
}
