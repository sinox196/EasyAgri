# EasyAgri — ERP agricole

> **Statut : en service (phase 2).** API NestJS (`api/`, port 4300), interface Next.js (`web/`, port 3300 en développement, **8102** sur le serveur), règles et schémas partagés (`shared/`).

## Démarrer en développement

```bash
cp apps/easyagri/api/.env.example apps/easyagri/api/.env   # puis renseigner DATABASE_URL
pnpm --filter @easy/agri-shared build
pnpm --filter @easy/agri-api exec prisma migrate deploy
pnpm --filter @easy/agri-api exec prisma generate
ZINA_ADMIN_EMAIL=admin@zina.local ZINA_ADMIN_PASSWORD='MotDePasse!2026' pnpm --filter @easy/agri-api setup:zina
pnpm --filter @easy/agri-api dev    # http://localhost:4300/api/v1/health
pnpm --filter @easy/agri-web dev    # http://localhost:3300
```

Tests d'intégration (base `easyagri_test`, hub en mémoire) : `pnpm --filter @easy/agri-api test:e2e`.

## Écrans

| Écran | Rôle |
|---|---|
| Tableau de bord | Récolte du jour / du mois, 30 derniers jours, kg/m² par serre, alertes (DAR, lots à libérer, fiches à valider, factures échues) |
| Pointage | Une fiche par équipe et par jour ; segments salarié × serre × activité × heures ; badge QR EasyRH ; contrôles (qualification phyto, DAR, rentrée, 12 h/jour) ; validation → paie (EasyRH & Paie) |
| Récolte | Pesée brut/tare/net → lot `R-AAMMJJ-SERRE-NN` provisoire → libération / blocage / rappel par la qualité |
| Serres et cycles | Un cycle actif par serre ; fiche économique du cycle (kg, kg/m², heures, coût main-d'œuvre de la paie + intrants EasyStock, coût/kg) |
| Traitements | Registre phytosanitaire ; DAR et délai de rentrée bloquent récolte et pointage |
| Salariés | Copie EasyRH en lecture (saisie locale seulement si EasyRH n'est pas relié) |
| Ventes | Clients local / export, factures brouillon → émission (numéro F-AAAA-NNNN sans trou, contenu figé en base) → EasyCompta |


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
- `agri.work.validated` → EasyRH & Paie (données individuelles, restreint)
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
