# EasyPaie — Gestion de paie

> **Statut : en préparation (phase 3).** Ce dossier recevra `api/`, `web/` (et `mobile/` si besoin) sur le modèle d'`apps/easystock`. Port de l'interface sur le serveur : **8104**.

## Ce que ce logiciel possède (source de vérité)

- Périodes de paie, gel, variables (heures, jours, primes de rendement, absences, avances)
- Barèmes versionnés par date et régime : CNSS (dont régime agricole), IRPP, CSS, arrondis
- Bulletins, double validation, fichier bancaire, rejets, déclarations trimestrielles

## Ce qu'il publie sur EasyHub

- `paie.period.approved` → EasyCompta, EasyAgri, EasyBI (totaux et ventilation par centre de coût uniquement)

## Ce qu'il reçoit

- `rh.employee.upserted`
- `agri.work.validated`

## Points d'attention

- Critère de bascule : deux cycles complets en parallèle, zéro écart inexpliqué par salarié.
- Aucun montant individuel ne quitte EasyPaie par le hub.

## Pour démarrer ce logiciel

1. Copier la structure d'`apps/easystock/api` (NestJS + Prisma, base `easypaie` dédiée) et `apps/easystock/web`.
2. Réutiliser `@easy/shared`, `@easy/i18n` (FR / EN / derja), `@easy/design-tokens` : même apparence partout.
3. Écrire ses événements dans une table `outbox_events` **dans la transaction métier** (voir `apps/easystock/api/src/modules/suite`).
4. Ajouter sa clé dans `HUB_KEYS`, sa base dans `infra/postgres/01-databases.sh`, son port :8104 dans `infra/gateway/Caddyfile`, et passer `status` à `live` dans `platform/portal/apps.json`.
5. Contrats : les payloads sont déjà figés dans `packages/contracts/src/topics.ts` (statut `planned`). Toute évolution = nouvelle version du sujet.
