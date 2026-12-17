# EasyPaie — Paie tunisienne

> **Statut : disponible.** Interface sur le serveur : `http://<serveur>:8104`.
> Les salariés viennent d'EasyRH. Le pointage viendra d'EasyAgri. Les paies approuvées partent vers
> EasyCompta, EasyAgri et EasyBI. Tout passe par EasyHub.

| Dossier | Contenu |
|---|---|
| `api/` | NestJS + Prisma, base `easypaie` dédiée (port 4400 en développement) |
| `web/` | Next.js (port 3400 en développement), même apparence que les autres logiciels |
| `shared/` | `@easy/paie-shared` : moteur de calcul, barème, rôles, schémas communs API / web |

## Ce que fait le logiciel

- **Fiche paie par salarié**, en plus du dossier EasyRH :
  - mode de paie : mensuel, journalier ou horaire ;
  - salaire ou taux ;
  - régime horaire 48 h ou 40 h ;
  - **régime CNSS** : RSNA, RSAA ou RSA (EasyPaie propose un régime d'après le contrat EasyRH) ;
  - chef de famille et enfants à charge ;
  - n° CNSS, banque et RIB.
- **Paie du mois** :
  1. Ouverture du mois : les salariés ayant une fiche et le pointage EasyAgri sont repris automatiquement.
  2. Saisie des variables : jours, heures, absences, heures supplémentaires +25 % / +50 %, avance, primes.
     Chaque prime dit si elle est soumise à la CNSS et à l'IRPP.
  3. **Calcul** des bulletins.
  4. **Préparation** : 1re validation.
  5. **Approbation** par une **autre personne** : 2e validation, la base refuse que ce soit la même personne.
  6. Une paie approuvée est **figée par la base** : bulletins et variables ne peuvent plus être modifiés.
- **Bulletin de paie** imprimable (A4) : gains, retenues, net, charges patronales.
- **Exports CSV** (point-virgule, virgule décimale, s'ouvrent dans Excel) :
  - livre de paie ;
  - ordre de virement, qui signale les RIB manquants ;
  - **déclaration CNSS trimestrielle**, avec le salaire soumis par salarié et par mois.
- **Simulateur** brut → net → coût employeur, inspiré du simulateur de taches-and-cashes avec le
  calcul complet : CNSS selon le régime, IRPP, CSS, accident du travail, TFP, FOPROLOS, coût par heure.
- **Tableau de bord** : masse salariale, coût employeur **par équipe et par heure**, évolution sur 12 mois.
- **Journal** en ajout seul. Les consultations de fiches et de bulletins y sont inscrites.

## Barème légal (versionné)

Chaque version porte une date d'effet. Une paie garde la version utilisée, et on ne peut pas créer de
version avant une paie déjà approuvée. La version installée par `setup-paie` est valable au 1er janvier 2025.

| Élément | Valeur installée |
|---|---|
| CNSS RSNA | 9,68 % salarié / 17,07 % employeur, sur le salaire réel, + TFP 1 % + FOPROLOS 1 % |
| CNSS RSAA (agricole amélioré) | 6,99 % / 12,48 %, sur le salaire réel |
| CNSS RSA (agricole de base) | 4,57 % / 7,72 %, sur un forfait SMAG × 15 jours par mois |
| Accident du travail | 0,5 % (taux notifié par la CNSS, à ajuster) |
| IRPP (LF 2025), barème annuel | 0 % jusqu'à 5 000 DT, puis 15, 25, 30, 33, 36, 38 et 40 % au-delà de 70 000 DT |
| Déductions | frais professionnels 10 % (plafond 2 000 DT/an), chef de famille 300 DT, 100 DT par enfant (4 au plus) |
| CSS | 0,5 % du revenu net imposable annuel au-delà de 5 000 DT |
| Minimums | SMIG 48 h : 528,320 DT · SMIG 40 h : 448,238 DT · SMAG : 20,320 DT par jour |
| Heures supplémentaires | +25 % (normales), +50 % (nuit, repos, jours fériés) · 26 jours ouvrables par mois |

> ⚠️ **Ces taux doivent être validés par l'expert-comptable de Zina Fresh avant la première paie
> réelle.** Le plan prévoit deux mois en parallèle de la paie actuelle.
> - Un changement de loi se traite par une nouvelle version dans « Barème légal », sans toucher au code.
> - Les avertissements du bulletin sont à vérifier ; par exemple, un salaire sous le SMIG ou le SMAG est signalé.

Tous les montants sont calculés en **millimes entiers**, sans flottant. Exemple de contrôle
(test `shared/test/engine.test.ts`), pour 1 000 DT brut en RSNA, chef de famille :

| Ligne | Montant |
|---|---|
| CNSS | 96,800 |
| IRPP | 55,682 |
| CSS | 3,939 |
| **Net** | **843,579 DT** |
| Coût employeur | 1 195,700 DT |

## Rôles

| Rôle | Peut |
|---|---|
| Administrateur paie | tout : comptes, barème, liaison, approbation |
| Gestionnaire paie | fiches paie, saisie, calcul, préparation, exports, journal ; **pas** d'approbation |
| Direction | **approuver**, voir bulletins, exports et coûts |
| Comptable | totaux, exports et tableau de bord, sans rien modifier |

## Liaison avec la suite (EasyHub)

| Sens | Sujet | Effet |
|---|---|---|
| reçoit | `rh.employee.upserted` (EasyRH) | crée ou met à jour le salarié : matricule, nom, statut, contrat, régime, équipe, sites. Jamais de CIN. |
| reçoit | `agri.work.validated` (EasyAgri) | journées validées (heures par cycle) → jours et heures du mois, repris à l'ouverture de la paie |
| reçoit | `compta.document.status` (EasyCompta) | « Comptabilisée » ou « Rejetée » (avec le motif) sur la paie du mois |
| envoie | `paie.period.approved` | totaux, cotisations (CNSS, IRPP, CSS, AT, TFP, FOPROLOS) et **coût employeur par équipe et par cycle**, au prorata des heures EasyAgri. **Aucun salaire individuel** ne quitte EasyPaie. |

Réception :
- Elle utilise une table `inbox_events` (`InboxConsumer` de `@easy/suite-node`) : lecture, puis application
  dans la même transaction que l'inscription en inbox, puis accusé de réception au hub. Un événement
  n'est donc jamais appliqué deux fois.
- Un événement en échec reste visible dans « Comptes et liaison », avec un bouton « Réessayer ».

Envoi : `outbox_events`, écrit dans la **même transaction** que l'approbation.

Sans EasyHub (`HUB_URL` vide), EasyPaie fonctionne seul :
- les salariés sont saisis à la main (« Saisie manuelle ») ;
- les jours et heures sont saisis dans la paie.

## Développement

```bash
pnpm build:packages
pnpm --filter @easy/paie-api exec prisma generate
pnpm paie:db:migrate                     # base easypaie (DATABASE_URL dans apps/easypaie/api/.env)
ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm paie:setup:zina   # admin + barème légal
pnpm paie:dev:api                        # :4400
pnpm paie:dev:web                        # :3400
pnpm --filter @easy/paie-shared test     # moteur de calcul
pnpm paie:test:e2e                       # API + base PostgreSQL + EasyHub en mémoire
```
