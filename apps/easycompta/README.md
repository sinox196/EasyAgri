# EasyCompta — Comptabilité

> **Statut : en service (phase 3).** API NestJS (`api/`, port 4500), interface Next.js (`web/`, port 3500 en développement, **8103** sur le serveur), plan comptable, règles et schémas partagés (`shared/`).

EasyCompta transforme les pièces des autres logiciels en écritures, **sans jamais deviner** : une règle d'imputation manquante ou ambiguë, un compte désactivé ou un mois clôturé produisent une **anomalie** que le comptable corrige puis relance. Le logiciel d'origine reçoit à chaque fois un statut (acceptée + numéro de pièce, ou rejetée + motif).

## Démarrer en développement

```bash
cp apps/easycompta/api/.env.example apps/easycompta/api/.env   # puis renseigner DATABASE_URL et JWT_ACCESS_SECRET
pnpm --filter @easy/compta-shared build
pnpm --filter @easy/compta-api exec prisma migrate deploy      # plan comptable et règles de départ inclus
pnpm --filter @easy/compta-api exec prisma generate
ZINA_ADMIN_EMAIL=admin@zina.local ZINA_ADMIN_PASSWORD='MotDePasse!2026' pnpm --filter @easy/compta-api setup:zina
pnpm --filter @easy/compta-api dev    # http://localhost:4500/api/v1/health
pnpm --filter @easy/compta-web dev    # http://localhost:3500
```

Données fictives pour une démonstration (une année de ventes, paies, stocks, encaissements en euros, deux anomalies) — **jamais sur le serveur de Zina Fresh** :

```bash
EASY_DEMO=1 pnpm --filter @easy/compta-api demo:seed
```

Tests d'intégration (base `easycompta_test`, hub en mémoire) : `pnpm --filter @easy/compta-api test:e2e`.

## Écrans

| Écran | Rôle |
|---|---|
| Tableau de bord | CA et charges du mois, résultat de l'exercice, créances (dont échues), encaissements, 12 derniers mois, alertes |
| Écritures | Journal général filtrable (journal, période, recherche), export CSV ; saisie BQ / OD équilibrée ; pièce détaillée avec contrepassation |
| Anomalies | Pièces reçues non comptabilisées : cause, lien vers la correction, relance unitaire ou globale, classement motivé |
| Clients et encaissements | Ancienneté des créances, par client ; encaissement en dinars ou en devise avec écart de change ; nom des clients |
| Balance et grand livre | Balance par classe (ouverture, mouvements, clôture), résultat, export CSV ; grand livre par compte avec solde progressif |
| Plan et règles | Comptes à 8 chiffres (création, désactivation) ; règles d'imputation datées et priorisées ; testeur « quel compte serait retenu ? » |
| Clôtures | Mois clôturés / ouverts, anomalies rattachées au mois de la pièce ; clôture refusée tant qu'une anomalie reste ouverte |

## Règles comptables appliquées

- Une pièce validée est **définitive** (déclencheurs PostgreSQL) : elle se corrige par contrepassation, jamais par modification.
- Chaque pièce est équilibrée (contrainte différée en base) ; numérotation `JOURNAL-AAAA-NNNNN` sans trou.
- Journaux VT (ventes), PA (paie), ST (stocks) alimentés automatiquement ; BQ (banque) et OD (opérations diverses) saisis.
- Facture en devise : contre-valeur au cours de la facture ; l'encaissement solde le client à ce cours et constate un gain (75500000) ou une perte (65500000) de change.
- Paie : écriture au dernier jour du mois, totaux seulement (aucun montant individuel).
- Mouvements de stock internes (transferts, blocages) : sans écriture.

## Ce que ce logiciel possède (source de vérité)

- Plan comptable Zina Fresh, journaux, pièces, règlements, clôtures mensuelles
- Règles d'imputation datées (opération × clé article/rubrique × marché, priorité)
- Anomalies d'imputation et leur traitement

## Ce qu'il publie sur EasyHub

- `compta.document.status` → logiciels sources (acceptée + numéro, ou rejet + motif)
- `compta.payment.matched` → EasyAgri, EasyBI (montant négatif = encaissement annulé)

## Ce qu'il reçoit

- `agri.invoice.issued` (VT : 41100000 / 70700001 local, 70700002 export / 43660000 TVA)
- `paie.period.approved` (PA : 64000000, 64700000, 66100000 / 45311000, 43200000, 43280000, 43600000, 42500000, 42100000)
- `stock.movement.posted` (ST : 31300003 / 40810000, 60300121…)

## Points d'attention

- Clé externe stable par pièce (ex. `zina-fresh/VENTE/F-2026-0086/V1`) : un renvoi d'une pièce déjà comptabilisée devient une anomalie « doublon », jamais une seconde écriture.
- Le plan comptable de départ est à faire valider par l'expert-comptable de Zina Fresh avant la mise en service.
