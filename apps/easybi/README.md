# EasyBI — Business Intelligence

> **Statut : en préparation (phase 4).** Ce dossier recevra `api/`, `web/` (et `mobile/` si besoin) sur le modèle d'`apps/easystock`. Port de l'interface sur le serveur : **8106**.

## Ce que ce logiciel possède (source de vérité)

- Entrepôt de lecture alimenté par le hub (jamais par lecture directe des bases des autres logiciels)
- Coût par kilo (serre → station → expédition), marge, rendements, pertes, trésorerie 13 semaines
- Alertes du soir pour la direction, mention « provisoire » tant que la période n'est pas clôturée

## Ce qu'il publie sur EasyHub

- —

## Ce qu'il reçoit

- `stock.movement.posted`
- `agri.harvest.lot.received`
- `agri.lot.status_changed`
- `agri.invoice.issued`
- `paie.period.approved`
- `compta.document.status`
- `compta.payment.matched`

## Points d'attention

- Ne reçoit **aucun** sujet `restricted` (vérifié par test dans `packages/contracts`).
- Prévision des récoltes (Python / scikit-learn) et assistant en lecture seule : après validation des indicateurs.

## Pour démarrer ce logiciel

1. Copier la structure d'`apps/easystock/api` (NestJS + Prisma, base `easybi` dédiée) et `apps/easystock/web`.
2. Réutiliser `@easy/shared`, `@easy/i18n` (FR / EN / derja), `@easy/design-tokens` : même apparence partout.
3. Écrire ses événements dans une table `outbox_events` **dans la transaction métier** (voir `apps/easystock/api/src/modules/suite`).
4. Ajouter sa clé dans `HUB_KEYS`, sa base dans `infra/postgres/01-databases.sh`, son port :8106 dans `infra/gateway/Caddyfile`, et passer `status` à `live` dans `platform/portal/apps.json`.
5. Contrats : les payloads sont déjà figés dans `packages/contracts/src/topics.ts` (statut `planned`). Toute évolution = nouvelle version du sujet.
