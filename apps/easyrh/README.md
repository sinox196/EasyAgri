# EasyRH — Ressources humaines

> **Statut : en préparation (phase 2).** Ce dossier recevra `api/`, `web/` (et `mobile/` si besoin) sur le modèle d'`apps/easystock`. Port de l'interface sur le serveur : **8105**.

## Ce que ce logiciel possède (source de vérité)

- Dossier salarié : matricule interne, statut, contrat daté, régime, équipe, sites autorisés
- Pièces sensibles (CIN, CNSS, justificatifs) — accès restreint, jamais transmises par le hub
- Habilitations et aptitudes avec échéances (alertes J-30 / J-7)
- Badges QR à identifiant opaque (aucune donnée personnelle dans le QR)

## Ce qu'il publie sur EasyHub

- `rh.employee.upserted` → EasyPaie, EasyAgri

## Ce qu'il reçoit

- —

## Points d'attention

- Référentiel maître des personnes : EasyAgri et EasyPaie ne créent jamais de salarié.
- Biométrie écartée au pilote (INPDP, loi organique 2004-63).

## Pour démarrer ce logiciel

1. Copier la structure d'`apps/easystock/api` (NestJS + Prisma, base `easyrh` dédiée) et `apps/easystock/web`.
2. Réutiliser `@easy/shared`, `@easy/i18n` (FR / EN / derja), `@easy/design-tokens` : même apparence partout.
3. Écrire ses événements dans une table `outbox_events` **dans la transaction métier** (voir `apps/easystock/api/src/modules/suite`).
4. Ajouter sa clé dans `HUB_KEYS`, sa base dans `infra/postgres/01-databases.sh`, son port :8105 dans `infra/gateway/Caddyfile`, et passer `status` à `live` dans `platform/portal/apps.json`.
5. Contrats : les payloads sont déjà figés dans `packages/contracts/src/topics.ts` (statut `planned`). Toute évolution = nouvelle version du sujet.
