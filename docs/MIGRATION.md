# Reprise des données de l’ancien logiciel (migration)

Zina Fresh passe de son ancien ERP à Easy Suite. Les données existantes (salariés, serres, articles, stock,
comptabilité…) se reprennent **par fichiers Excel (.xlsx) ou CSV**, logiciel par logiciel, depuis le menu
**« Reprise des données »** de chaque logiciel. Ce menu est réservé à l’administrateur du logiciel.

## Principe

1. **Modèle Excel** : chaque type de données a son modèle (bouton « Modèle Excel »). Feuille « Données » à
   remplir (titres en rouge = colonnes obligatoires, listes déroulantes pour les choix) et feuille « Aide »
   qui explique chaque colonne avec un exemple.
2. **Vérifier** : le fichier est lu et contrôlé ligne par ligne **sans rien enregistrer**. Chaque erreur est
   donnée avec sa ligne, sa colonne, la valeur lue et le problème (« date inexistante », « site inconnu »,
   « 8 chiffres attendus »…). Toutes les erreurs apparaissent d’un coup.
3. **Importer** : possible seulement après une vérification sans erreur. **Tout ou rien** : si une seule ligne
   est refusée, rien n’est enregistré.
4. **Réimporter** le même fichier (corrigé ou complété) **met à jour** sans créer de doublons : chaque type
   de données a sa clé (matricule, code serre, code article, n° de facture…).

Chaque import est tracé dans le journal d’audit du logiciel (qui, quand, quel fichier, combien de lignes).

L’ancien ERP n’a pas besoin d’exporter exactement nos colonnes : les titres sont reconnus sans tenir compte
des accents ni des majuscules, avec des variantes courantes (« Mat », « Date d’entrée », « Raison sociale »,
« SKU »…). Les colonnes inconnues sont ignorées et signalées.

### Formats acceptés

| Donnée | Accepté |
| --- | --- |
| Fichier | `.xlsx` (première feuille visible) ou `.csv` (séparateur `;`, `,` ou tabulation, UTF-8 ou Windows) |
| Dates | cellule date Excel, `JJ/MM/AAAA`, `AAAA-MM-JJ` |
| Nombres | `1234.5`, `1 234,500`, `1.234,5` (le dernier séparateur est la virgule décimale) |
| Oui / non | `oui`, `non`, `x`, `1`, `0`, vide |
| Listes | plusieurs codes séparés par `,` `;` ou `/` (ex. sites `FERME, STATION`) |

Limites : 5 000 lignes et 20 Mo par fichier (au-delà, découper le fichier).

**Format Texte obligatoire** dans Excel pour les CIN, RIB, comptes comptables et codes-barres : sinon Excel
supprime les zéros du début ou arrondit les longs numéros. L’import refuse un numéro trop long qu’Excel a transformé en
nombre (un RIB, par exemple) et un CIN privé de son zéro, plutôt que d’enregistrer un numéro faux.

### Et les PDF ?

Un PDF ne se relit pas de façon fiable (colonnes mélangées, chiffres collés, pages scannées) : l’import le
refuse avec une explication. Dans l’ordre de préférence :

1. exporter la même liste en **Excel ou CSV** depuis l’ancien ERP (presque tous le permettent : « Exporter »,
   « Excel », « Fichier texte ») ;
2. sinon, **recopier** la liste dans le modèle Excel ;
3. sinon, nous transmettre les PDF : ils seront convertis vers les modèles, puis **vérifiés dans le logiciel**
   comme n’importe quel fichier avant import.

Un ancien fichier `.xls` (Excel 97-2003) est aussi refusé : l’ouvrir dans Excel puis « Enregistrer sous » `.xlsx`.

## Date de bascule

Choisir une date de début de période, idéalement le **1er janvier 2027** :

- **La paie (EasyRH & Paie)** ne reprend pas les cumuls annuels de l’ancien logiciel : la première paie calculée dans EasyRH & Paie
  doit être celle d’un mois complet, de préférence janvier.
- **EasyCompta** démarre avec une pièce d’à-nouveaux à cette date (balance de l’ancien logiciel au
  31 décembre).
- **EasyStock** démarre avec le stock compté physiquement ce jour-là (inventaire).

Les données courantes (pointages, récoltes, factures, mouvements) sont saisies dans Easy Suite à partir de
cette date. Les historiques détaillés restent consultables dans l’ancien logiciel (le garder en lecture seule).

## Ordre de reprise

Certains imports s’appuient sur d’autres (une équipe sur un site, un salarié sur une équipe…). La page affiche
l’ordre conseillé et le rappelle sur chaque import (« À importer après… »).

| # | Logiciel | Import | Clé | À savoir |
| --- | --- | --- | --- | --- |
| 1 | EasyRH | Sites | code | FERME et STATION existent déjà |
| 2 | EasyRH | Équipes | code | rattachées à un site |
| 3 | EasyRH | Salariés | matricule | contrat en cours, identité (CIN, CNSS…), sortie éventuelle. **Garder les matricules de l’ancien logiciel** : ils relient le salarié à sa paie. Leur fiche paie existe aussitôt (même logiciel) ; ils partent vers EasyAgri par EasyHub (quelques secondes). |
| 4 | EasyRH | Habilitations | matricule + code | visite médicale, phytosanitaire, CACES… avec leur échéance |
| 5 | EasyRH & Paie | Grille, puis fiches paie | catégorie + échelon ; matricule | grille : salaire de base et technicité par jour. Fiches : grille ou montant, mode de paie, régime CNSS (déduit si vide), situation familiale, chef de famille, enfants, département, service, fonction, mode de paiement, RIB. |
| 6 | EasyAgri | Serres | code | surface en m² |
| 7 | EasyAgri | Cycles | serre + campagne | un seul cycle en cours par serre ; les cycles passés avec leur date de clôture |
| 8 | EasyAgri | Clients | code | marché local (TND) ou export (devise), délai de paiement |
| 9 | EasyStock | Articles | code article | codes communs à la suite (TC-VRAC, TC-BARQ-250…), suivi par lot et péremption |
| 10 | EasyStock | Fournisseurs | code | |
| 11 | EasyStock | Stock initial | — | quantités comptées par dépôt (et par lot), coût unitaire. **Une seule fois** par article et dépôt ; corriger ensuite par un inventaire. |
| 12 | EasyCompta | Plan comptable | compte | comptes à 8 chiffres, classes 1 à 7 |
| 13 | EasyCompta | À-nouveaux | — | une pièce équilibrée dans le journal **AN** à la date de bascule ; comptes de bilan seulement (classes 1 à 5) ; tiers sur les comptes 401 / 411 |
| 14 | EasyCompta | Créances ouvertes | n° de facture | factures clients non soldées, pour suivre encaissements et retards |

**EasyBI** n’a rien à importer : il se remplit tout seul à partir des autres logiciels.

### Points d’attention en comptabilité

- **Stock** : le stock initial importé dans EasyStock est envoyé à EasyCompta par EasyHub (compte de stock au
  débit, compte d’attente 47100000 au crédit). Ne pas reprendre en plus les comptes de stock (3x) dans les
  à-nouveaux : l’expert-comptable solde ensuite le 47100000 par une écriture d’opérations diverses.
- **Créances** : le reste dû des créances ouvertes doit égaler le solde des comptes clients (411) des
  à-nouveaux. Le rapport d’import l’indique, ou affiche l’écart à vérifier.
- **Refaire les à-nouveaux** : contrepasser la pièce AN dans EasyCompta (Écritures → la pièce → Contrepasser).
  Les créances reprises qui s’y rattachent sont retirées avec elle (impossible si un encaissement a déjà été
  saisi). Réimporter ensuite à-nouveaux puis créances.

## Déroulement conseillé

1. **Essai à blanc** sur une copie de test (jamais sur l’essai en ligne Railway, qui ne doit contenir que des
   données fictives) : remplir les modèles, vérifier, importer, contrôler les totaux (effectifs, surfaces,
   valeur du stock, balance).
2. Le jour de la bascule : arrêter les saisies dans l’ancien logiciel, faire l’inventaire physique, exporter
   les listes à jour.
3. Importer dans l’ordre ci-dessus **sur le serveur local de production**. Les données réelles (CIN, CNSS,
   RIB, salaires) restent sur ce serveur (loi organique 2004-63 sur les données personnelles).
4. Contrôles finaux : tableau de bord de chaque logiciel, balance EasyCompta, valeur du stock, liste des
   salariés et fiches paie complètes (EasyRH & Paie → Paie → Fiches paie → filtre « Sans fiche paie »).

## Pour les développeurs

- Paquet partagé `@easy/import-kit` : lecture `.xlsx`/CSV, conversion et contrôle des cellules, modèle Excel,
  rapport. Chaque API déclare ses imports (`src/modules/imports/imports.handlers.ts`) : colonnes, contrôles en
  base (`check`, sans écriture), enregistrement (`commit`, dans une transaction).
- Routes (préfixe `/api/v1`) : `GET /imports`, `GET /imports/:type/modele`,
  `POST /imports/:type/verifier` et `POST /imports/:type/importer` (corps : le fichier brut,
  `Content-Type: application/octet-stream`, nom dans l’en-tête `X-File-Name`).
- Tests : `packages/import-kit/test` et `apps/*/api/test/imports.e2e-spec.ts`.
