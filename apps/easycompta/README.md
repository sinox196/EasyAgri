# EasyCompta — Comptabilité

> **Statut : en préparation (phase 3).** Ce dossier recevra `api/`, `web/` (et `mobile/` si besoin) sur le modèle d'`apps/easystock`. Port de l'interface sur le serveur : **8103**.

## Ce que ce logiciel possède (source de vérité)

- Plan comptable Zina Fresh 2026, journaux, pièces, lettrage, règlements
- Règles d'imputation datées (société × journal × type d'opération × article/rubrique × marché)
- Pièces en anomalie quand aucune règle ou deux règles de même priorité correspondent

## Ce qu'il publie sur EasyHub

- `compta.document.status` → logiciels sources (acceptée + numéro, ou rejet + motif)
- `compta.payment.matched` → EasyAgri, EasyBI

## Ce qu'il reçoit

- `stock.movement.posted` (valorisation : 31300003 / 60300121…)
- `agri.invoice.issued` (70700001, 70700002…)
- `paie.period.approved` (OD de paie : 64000000, 42500000, 64700000, 45311000…)

## Points d'attention

- Clé externe stable par pièce (ex. `ZF/VENTE/F-86/V1`) : en cas de réponse perdue, rechercher avant de réessayer.
- Si EasyCompta est un logiciel existant, ce dossier devient un **connecteur** (lecture du hub → import) et non une réécriture.

## Pour démarrer ce logiciel

1. Copier la structure d'`apps/easystock/api` (NestJS + Prisma, base `easycompta` dédiée) et `apps/easystock/web`.
2. Réutiliser `@easy/shared`, `@easy/i18n` (FR / EN / derja), `@easy/design-tokens` : même apparence partout.
3. Écrire ses événements dans une table `outbox_events` **dans la transaction métier** (voir `apps/easystock/api/src/modules/suite`).
4. Ajouter sa clé dans `HUB_KEYS`, sa base dans `infra/postgres/01-databases.sh`, son port :8103 dans `infra/gateway/Caddyfile`, et passer `status` à `live` dans `platform/portal/apps.json`.
5. Contrats : les payloads sont déjà figés dans `packages/contracts/src/topics.ts` (statut `planned`). Toute évolution = nouvelle version du sujet.
