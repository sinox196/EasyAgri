# EasyAgri — ERP agricole

> **Statut : en préparation (phase 2).** Ce dossier recevra `api/`, `web/` (et `mobile/` si besoin) sur le modèle d'`apps/easystock`. Port de l'interface sur le serveur : **8102**.

## Ce que ce logiciel possède (source de vérité)

- Serres, zones, cycles de culture (variété, campagne)
- Registre des traitements, règles DAR validées par l'agronome, blocage de récolte
- Terrain : pointage par segments (serre × activité), pauses, ordres de récolte — mobile hors ligne
- Pesées (brut, tare, net, balance, stabilité), lots bruts, attribution des kilos
- Station : fabrications (entrées / sorties / écarts / pertes), filiation des lots, palettes, SSCC
- Qualité : libération, quarantaine, exercice de rappel (< 15 min)
- Commerce export : commandes, expéditions, BL, colisage, factures (émetteur unique à confirmer)

## Ce qu'il publie sur EasyHub

- `agri.harvest.lot.received` → EasyStock, EasyBI
- `agri.lot.status_changed` → EasyStock, EasyBI
- `agri.work.validated` → EasyPaie (données individuelles, restreint)
- `agri.invoice.issued` → EasyCompta, EasyBI

## Ce qu'il reçoit

- `stock.movement.posted` (sorties d'intrants et d'emballages rattachées à un cycle)
- `rh.employee.upserted`
- `paie.period.approved` (coût main-d'œuvre par cycle)
- `compta.document.status`, `compta.payment.matched`

## Points d'attention

- Le stock physique reste dans EasyStock : EasyAgri ne tient pas de second stock.
- Règle de sécurité : statut phytosanitaire inconnu ⇒ pas de démarrage de récolte ; aucune libération, expédition ou facture hors ligne.

## Pour démarrer ce logiciel

1. Copier la structure d'`apps/easystock/api` (NestJS + Prisma, base `easyagri` dédiée) et `apps/easystock/web`.
2. Réutiliser `@easy/shared`, `@easy/i18n` (FR / EN / derja), `@easy/design-tokens` : même apparence partout.
3. Écrire ses événements dans une table `outbox_events` **dans la transaction métier** (voir `apps/easystock/api/src/modules/suite`).
4. Ajouter sa clé dans `HUB_KEYS`, sa base dans `infra/postgres/01-databases.sh`, son port :8102 dans `infra/gateway/Caddyfile`, et passer `status` à `live` dans `platform/portal/apps.json`.
5. Contrats : les payloads sont déjà figés dans `packages/contracts/src/topics.ts` (statut `planned`). Toute évolution = nouvelle version du sujet.
