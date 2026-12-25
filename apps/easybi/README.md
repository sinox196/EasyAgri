# EasyBI — Pilotage

> **Statut : en service (phase 4).** API NestJS (`api/`, port 4600), interface Next.js (`web/`, port 3600 en développement, **8106** sur le serveur), rôles et libellés partagés (`shared/`).

EasyBI répond aux questions de la direction de Zina Fresh : combien a-t-on récolté, combien coûte un kilo, combien rapporte-t-il, et que va-t-il rentrer en caisse. Il **ne saisit rien** : un entrepôt de lecture est rempli uniquement par EasyHub, jamais en lisant les bases des autres logiciels. Un chiffre est marqué **provisoire** tant que son mois est en cours ou que sa paie n'est pas approuvée.

## Démarrer en développement

```bash
cp apps/easybi/api/.env.example apps/easybi/api/.env   # puis renseigner DATABASE_URL et JWT_ACCESS_SECRET
pnpm --filter @easy/bi-shared build
pnpm --filter @easy/bi-api exec prisma migrate deploy
pnpm --filter @easy/bi-api exec prisma generate
ZINA_ADMIN_EMAIL=admin@zina.local ZINA_ADMIN_PASSWORD='MotDePasse!2026' pnpm --filter @easy/bi-api setup:zina
pnpm --filter @easy/bi-api dev    # http://localhost:4600/api/v1/health
pnpm --filter @easy/bi-web dev    # http://localhost:3600
```

Données fictives pour une démonstration (treize mois, six serres, paies ventilées par cycle, intrants, ventes export et local, encaissements, deux pièces rejetées) — **jamais sur le serveur de Zina Fresh** :

```bash
EASY_DEMO=1 pnpm --filter @easy/bi-api demo:seed
```

Tests d'intégration (base `easybi_test`, vrai EasyHub dans le processus) : `pnpm --filter @easy/bi-api test:e2e`.

## Écrans

| Écran | Pour qui | Contenu |
|---|---|---|
| Tableau de bord | tous | récolte du mois, coût direct par kilo du dernier mois clos, chiffre d'affaires et créances (direction), alertes du jour |
| Récolte | tous | kilos par serre × mois, lots en attente qualité, bloqués, rappelés, derniers lots |
| Coût par kilo | tous | main-d'œuvre des cycles + intrants, par mois et par serre ; main-d'œuvre hors cycle à part |
| Ventes et marge | direction | chiffre d'affaires export / local, prix au kilo par marché, marge sur coûts directs, clients |
| Trésorerie | direction | créances, ancienneté, factures échues, prévision sur 13 semaines |
| Sources des données | tous | fraîcheur de chaque flux, pièces rejetées par EasyCompta, liaison EasyHub (administrateur) |
| Comptes, Journal | administrateur | comptes, rôles, journal d'audit |

Rôles : **Administrateur EasyBI** (tout), **Direction** (tout sauf les comptes et la liaison EasyHub), **Lecteur** (récolte et coûts : ni ventes, ni marge, ni trésorerie — vérifié côté serveur).

## Méthode des indicateurs

- **Coût direct par kilo** = (coût employeur que la paie (EasyRH & Paie) ventile sur les cycles + sorties de stock EasyStock référencées à un cycle) ÷ kilos nets récoltés. Une sortie est rattachée à une serre par l'identifiant du cycle, ou par un code « S03-2026-2027 » dont le préfixe est une serre connue. Les intrants en devise ne sont pas comptés (EasyStock valorise en dinars).
- **Main-d'œuvre hors cycle** (station, administration) : montrée à part, jamais répartie arbitrairement.
- **Marge** = chiffre d'affaires hors taxes (au cours de la facture) − coût direct du même mois. Ce n'est pas le résultat comptable : il est dans EasyCompta.
- **Trésorerie** : chaque facture ouverte est attendue à son échéance décalée du retard moyen observé (0 à 60 jours) ; la paie est estimée au coût employeur moyen des trois dernières, versée en fin de mois. Le solde bancaire de départ et les achats ne sont pas encore prévus.
- **Alertes** : lots bloqués ou rappelés (30 jours), lots en attente depuis plus de 2 jours, pièces rejetées par la comptabilité, paie du mois précédent absente après le 10, récolte en baisse de plus de 30 % sur 7 jours, coût par kilo en hausse de plus de 15 %, factures échues (direction).

## Ce qu'il publie sur EasyHub

- Rien.

## Ce qu'il reçoit

| Sujet | Effet |
|---|---|
| `agri.harvest.lot.received` | lot ajouté (serre, cycle, kilos, date, statut) |
| `agri.lot.status_changed` | statut qualité du lot et de ses descendants |
| `agri.invoice.issued` | facture (nouvelle version remplace l'ancienne, une version plus ancienne arrivée en retard est ignorée) |
| `paie.period.approved` | totaux du mois et coût ventilé par centre de coût / cycle — aucun montant individuel |
| `stock.movement.posted` | mouvement valorisé (les sorties référencées à un cycle deviennent des intrants) |
| `compta.document.status` | statut comptable des pièces (les rejets rendent les chiffres provisoires) |
| `compta.payment.matched` | encaissement, même arrivé avant sa facture |

EasyBI ne reçoit **aucun** sujet `restricted` (fiches salariés, journées de travail) : vérifié par le test de `packages/contracts` et par le test d'intégration.

## Plus tard

- Prévision des récoltes (Python / scikit-learn), une fois deux campagnes complètes dans l'entrepôt.
- Solde bancaire et achats dans la prévision de trésorerie (à recevoir d'EasyCompta).
- Pertes station (écarts lots bruts → lots finis) quand EasyAgri publiera les conditionnements.
