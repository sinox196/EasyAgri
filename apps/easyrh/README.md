# EasyRH & Paie — Ressources humaines, rendement et paie

> **Statut : disponible.** Interface sur le serveur : `http://<serveur>:8105`
> (l'ancienne adresse de la paie, `:8104`, redirige vers `:8105/paie`).
> Un seul logiciel, une seule base (`easyrh`), une seule connexion : dossier salarié, rendement du chef
> de production et paie. EasyAgri ne crée jamais de salarié.

| Dossier | Contenu |
|---|---|
| `api/` | NestJS + Prisma, base `easyrh` (port 4200 en développement) |
| `web/` | Next.js (port 3100 en développement), même apparence que les autres logiciels |
| `shared/` | `@easy/rh-shared` : rôles, permissions, schémas, **moteur de paie** et **calcul du rendement** communs API / web |

## Le circuit du mois

```
Pointeuse ZKTeco ─► jours · absences · heures sup 125 % / 150 %
                                    │ (à chaque calcul de la paie)
                                    ▼
Dossier RH ──► Fiche paie (grille A/1…)            Chef de production
   │              │                                  │ saisit cadence + note / jours / critères
   │              │                                  ▼
   │              │                            Fiche de rendement ── « Envoyer à la paie »
   │              ▼                                  │
   └──────► Paie du mois : variables + rendement ◄───┘
                   │  calcul ▸ préparation ▸ approbation (autre personne)
                   ▼
            Bulletins (format Zina Fresh) · livre de paie · virements · CNSS ──► EasyCompta
```

Tout le calcul est fait par le logiciel ; plus aucun fichier Excel à recopier.

## Ressources humaines

- **Dossiers salariés** : matricule automatique (`ZF-00001`…), équipe, sites, embauche, suspension,
  sortie avec motif. Verrou optimiste : deux personnes qui modifient le même dossier ne s'écrasent pas.
- **Contrats** (CDI, CDD, saisonnier, occasionnel, stage ; régime agricole ou non), sans chevauchement.
- **Habilitations et aptitudes** avec échéance ; alertes **J-30 / J-7 / dépassé**.
- **Badges QR** (jeton opaque `EZRH1:…`, aucune donnée personnelle).
- **Données personnelles** (CIN, CNSS, adresse…) affichées à la demande, chaque lecture journalisée.
- Chaque salarié créé ici a **immédiatement** sa fiche paie (même base, pas de double saisie).

## Rendement et notes du chef de production

Menu « Rendement et notes ». Une fiche par **activité** et par **mois**. Le chef de production saisit, le
logiciel calcule la prime, la fiche est **envoyée à la paie**. Le chef ne voit **jamais** les salaires.

| Type d'activité | Saisie du chef | Calcul (repris des fichiers de novembre) |
|---|---|---|
| Hebdomadaire (récolte, palissage, effeuillage, couchage, taille, Tuta) | objectif de la semaine, puis cadence et note (1 à 10) par ouvrier et par semaine | (cadence − objectif) ÷ objectif × 48 h × coefficient de la note × prix de l'heure (+ montant par jour de présence si prévu). Notes : 5 et moins → 0 %, 6 → 60 %, 7 → 85 %, 8 → 110 %, 9 → 120 %, 10 → 150 % |
| Note × jours (assistance, entretien, entretien base fixe) | note, jours de présence, % de prime s'il est décidé à part, primes « autres » (risque, remplacement…) | % × jours × base du jour (montant fixe, ou salaire ÷ 26) + autres. Le % vaut note × % par point, sauf si le chef en saisit un (colonne « % prime », comme dans les fichiers : 21,88 %, gardiens…) |
| Critères (chauffeurs) | oui / non ou note 1 à 5 par critère | Σ poids des critères atteints × 25 % du salaire de base |

- Prix de l'heure : 2,54 DT pour la récolte et le couchage, 2,66 DT pour les autres (comme les fichiers de novembre, modifiable dans Paramètres).
- Entretien : base salaire ÷ 26 pour les salariés qui ont un salaire de base dans le fichier, 21,336 DT par jour pour les autres (activité « Entretien + ménage (base fixe) »).
- Contrôle sur les fichiers de novembre de Zina Fresh : les 114 lignes (10 activités) donnent le même montant au millime.
- Une note hors barème ou une cadence sans objectif met la ligne **en erreur** : la fiche ne part pas.
- Seules les fiches **envoyées** comptent ; le total de chaque salarié est versé **après le net**
  (ligne `*001`, libellé réglable : « Prime de rendement », « Prime sanitaire »…).
- Le gestionnaire paie peut **renvoyer une fiche au chef** avec un motif : la paie calculée du mois
  revient en saisie. Une fois la paie préparée, les fiches du mois sont verrouillées.
- Les activités, leurs paramètres (prix de l'heure, % par point, critères et poids) se règlent dans
  « Activités et barèmes » (administrateur RH ou gestionnaire paie).

## Paie

- **Grille** catégorie / échelon (« Grille et paramètres ») : salaire de base et prime de technicité par
  jour de présence. Installée au démarrage : **A / 1 = 528,320 DT, technicité 1,084 DT / jour**.
- **Fiche paie** : grille ou montant propre, mode (mensuel / journalier / horaire), régime CNSS
  (RSNA, RSAA, RSA), situation familiale, chef de famille, enfants, département, service, fonction,
  mode de paiement, n° CNSS, banque, RIB.
- **Paie du mois** : reprise des salariés et du pointage EasyAgri ; variables (jours, absences, HS 25 % /
  50 %, avance, primes) ; rendement envoyé par le chef ; calcul ; **préparation** ; **approbation par une
  autre personne** (la base refuse la même personne) ; la paie approuvée est **figée par la base**.
- **Bulletin de paie** au format de l'ancien logiciel (« BULLETIN DE PAIE », cadres salarié et poste,
  colonnes N° / Désignation / Nombre / Base / Taux / Gain / Retenue, Net à payer) : un salarié, ou
  **tous les bulletins du mois** d'un coup (une page A4 par salarié, bouton « Imprimer les bulletins »).
- **Exports** CSV (Excel) : livre de paie, ordre de virement, déclaration CNSS trimestrielle.
- **Barème légal versionné** (« Barème légal ») et **simulateur** brut → net → coût employeur.

### Lignes du bulletin (règles Zina Fresh)

| N° | Ligne | Calcul |
|---|---|---|
| 10 | Nombre unités standard | salaire de la grille (ou de la fiche) |
| 20 | Prime Technicité | jours de présence (26 − absences) × technicité |
| 36 | Absence | jours × salaire journalier (salaire ÷ 26) |
| 40 / 41 | Heures supplémentaires 25 % / 50 % | heures ÷ 8 × salaire journalier × 125 % / 150 % |
| 1000 | CNSS | brut × taux du régime (RSAA 7,49 %) |
| 1010 | Salaire imposable | brut − CNSS |
| 1020 | Impôt sur le revenu | IRPP annuel (LF 2025) ÷ 12 |
| 1100 | CSS (0,5 %) | sur le revenu imposable au-delà de 5 000 DT / an |
| *000 | Salaire net | |
| *001 | Prime de rendement | total des fiches envoyées par le chef |
| *553 | Net à payer | |

Contrôle (test `shared/test/paie-engine.test.ts` et `api/test/paie.e2e-spec.ts`, données fictives) :
grille A / 1, RSAA, marié, 3 jours d'absence, 3 h sup. 25 %, prime 181,291 → brut **501,817**,
CNSS **37,586**, net **461,971**, **net à payer 643,262 DT**.

> ⚠️ Les taux (notamment la part patronale RSAA) sont **à faire valider par l'expert-comptable** avant
> la première paie réelle ; un changement se fait par une nouvelle version du barème, sans toucher au code.

## Pointeuse ZKTeco (présence automatique)

Les pointeuses ZKTeco déposent chaque passage sur le serveur local (protocole **ADMS / iclock**,
port **8107**, réseau de l'entreprise seulement). EasyRH & Paie en tire, par salarié et par mois :
jours travaillés, absences, heures travaillées, **heures sup à 125 %** et **à 150 %**. La paie du
mois les reprend toute seule à chaque « Calculer » (source *Pointeuse* sur la ligne).

| Règle (modifiable dans Pointage → Pointeuses) | Par défaut |
|---|---|
| Heures sup à 125 % | au-delà de **48 h par semaine** (semaine lundi-dimanche, seuil réduit au prorata pour une semaine coupée par le mois) ; ou au-delà de 8 h par jour |
| Repos hebdomadaire et jours fériés travaillés | toutes les heures à **150 %** |
| Arrondi | heures sup comptées par **demi-heure** entière |
| Absence | jour de travail passé, sous contrat, sans aucun passage ; pas d'absence avant le tout premier passage du salarié (pointeuse installée en cours de mois) |
| Passage manquant (nombre impair) | journée normale, sans heures sup, signalée « pointage incomplet » |
| Double passage | deux passages à moins de 3 min comptent pour un |
| Jours fériés | fêtes civiles 2026-2027 préremplies ; **ajouter chaque année les fêtes religieuses** (Aïd el-Fitr, Aïd el-Idha, Ras el Am el Hijri, Mouled) |

- **Numéro dans la pointeuse** : le matricule sans les zéros (`ZF-00012` → `12`), ou un numéro
  saisi sur la page du salarié (Pointage → salarié). Les passages déjà reçus sous ce numéro lui
  sont rattachés aussitôt. Un numéro inconnu est signalé en haut de la page Pointage.
- **Pointeuse inconnue** : elle apparaît « en attente » ; ses données sont refusées (elle les garde
  en mémoire) jusqu'à l'autorisation par l'administrateur RH.
- **Sans réseau** : fichier `attlog.dat` de la clé USB ou export CSV (Pointeuses → Fichier de la clé USB), vérifié avant import.
- Un salarié jamais passé à la pointeuse garde la saisie manuelle ou le pointage EasyAgri.
  Une ligne corrigée à la main dans la paie (jours, absences, heures sup) n'est plus écrasée ;
  ajouter une avance ou une prime ne la fait pas passer en manuel.
- Les passages reçus ne se modifient pas (verrou en base) ; les doublons renvoyés par la pointeuse sont ignorés.

## Rôles

| Rôle | Peut |
|---|---|
| Administrateur RH & Paie | tout : comptes, liaison, grille, barème, paramètres, approbation |
| Gestionnaire RH | dossiers, contrats, habilitations, données personnelles, badges, pointeuses et règles du pointage |
| Gestionnaire paie | fiches paie, paie du mois, exports, renvoi d'une fiche de rendement au chef ; **pas** d'approbation |
| Chef de production | fiches de rendement et notes (sans aucun salaire) |
| Chef d'équipe | salariés de ses équipes et leurs habilitations |
| Direction | **approuver** la paie, bulletins, coûts, tableau de bord |
| Comptable | totaux, livre de paie, virements, déclarations, sans rien modifier |

## Liaison EasyHub

- Publie `rh.employee.upserted` (restreint) → EasyAgri ; `paie.period.approved` (totaux, sans donnée
  individuelle) → EasyCompta, EasyAgri, EasyBI.
- Reçoit `agri.work.validated` (journées validées d'EasyAgri → paie) et `compta.document.status`
  (statut de l'écriture de paie dans EasyCompta).

## Migration depuis l'ancien logiciel

« Importation » : sites, équipes, salariés, habilitations, **grille** (catégorie, échelon, salaire,
technicité) et **fiches paie** (matricule, grille, CNSS, situation, service, fonction, RIB…).
Voir `docs/MIGRATION.md`. Les serveurs qui avaient l'ancien EasyPaie séparé : la base `easypaie` n'est
plus utilisée ; ré-importer les fiches paie ici (modèle Excel « Fiches paie »).

## Développement

```bash
pnpm build:packages
pnpm --filter @easy/rh-api exec prisma generate
pnpm rh:db:migrate                       # base easyrh (DATABASE_URL dans apps/easyrh/api/.env)
ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm rh:setup:zina   # admin, sites, barème, grille A/1
pnpm rh:dev:api                          # :4200
pnpm rh:dev:web                          # :3100
pnpm rh:test:e2e                         # 44 tests sur PostgreSQL réel + EasyHub dans le processus
pnpm --filter @easy/rh-shared test       # moteur de paie et rendement
```

## Points d'attention

- Biométrie écartée au pilote (INPDP, loi organique 2004-63).
- Données réelles (CIN, CNSS, RIB) : uniquement sur le serveur de l'entreprise, jamais sur Railway.
