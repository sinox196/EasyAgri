# Feuille de route

Reprend le calendrier du dossier v1.0 (page 16). Chaque phase se termine par une recette signée
(scénarios T01 à T07 du dossier, page 17).

| Phase | Contenu | Statut |
|---|---|---|
| **1 — Socle + EasyStock** | Dépôt de la suite, contrats, EasyHub, portail, déploiement local, sauvegardes. EasyStock : intrants, emballages, produits frais, lots FEFO, inventaires, achats, mobile hors ligne, événements vers la suite. | ✅ livré dans ce dépôt |
| 2 — EasyRH + EasyAgri terrain | ✅ **EasyRH livré** : référentiel salariés, contrats, habilitations (J-30/J-7), badges QR, rôles, journal. ✅ **EasyAgri livré** : serres et cycles, registre phyto (DAR, rentrée), pointage par segments avec badge QR, validation → paie (EasyRH & Paie), pesées et lots provisoires, libération / blocage / rappel, ventes et factures. ✅ EasyStock reçoit les lots (`agri.harvest.lot.received`, `agri.lot.status_changed`). Reste : application mobile hors ligne pour le pointage et les pesées. | ✅ livré (mobile à venir) |
| 3 — Paie + EasyCompta | ✅ **Paie livrée, intégrée à EasyRH (« EasyRH & Paie », un seul logiciel)** : grille catégorie / échelon et prime de technicité, rendement et notes saisis par le chef de production et versés après le net, bulletin au format de l'ancien logiciel, impression de tous les bulletins ; paie tunisienne (CNSS RSNA/RSAA/RSA, IRPP LF 2025, CSS, AT, TFP, FOPROLOS), barème versionné, double validation, bulletins, livre de paie, virements, déclaration CNSS, coût par équipe ; salariés du même logiciel, publie `paie.period.approved`. Reste : 2 cycles en parallèle de la paie actuelle avec validation du barème par l'expert-comptable. ✅ **EasyCompta livré** : plan comptable et règles d'imputation, écritures depuis stock / paie / factures sans devinette (anomalie à corriger sinon), statut des pièces, clients et encaissements, balance et grand livre, clôtures mensuelles. Reste : faire valider le plan et les règles par l'expert-comptable. | ✅ livré (validation comptable à faire) |
| 4 — Station, qualité, export | ✅ libération / blocage / rappel des lots (et de leurs lots dérivés, jusque dans EasyStock), factures export en euros. ⏳ Fabrications et filiation détaillée, palettes / SSCC, BL, rappel < 15 min chronométré. | ⏳ mois 4 à 6 |
| 5 — EasyBI | ✅ **EasyBI livré** : récolte par serre, coût direct par kilo (main-d'œuvre du cycle + intrants), frais généraux à part, ventes et marge, encours clients et prévision de trésorerie, alertes, sources et documents rejetés. ⏳ Prévision des récoltes, alertes du soir par e-mail / SMS. | ✅ livré (prévision à venir) |

## Prochaines tâches concrètes

1. Recette sur le serveur de Zina Fresh (scénarios T01 à T07) avec les vraies serres (`AGRI_GREENHOUSES`), le vrai catalogue EasyStock (articles des lots de récolte) et deux paies en parallèle.
2. EasyAgri mobile (Expo, hors ligne) pour le pointage et les pesées, sur le modèle de `apps/easystock/mobile`.
3. EasyStock : écran « Liaison » (lots reçus, échecs, relance) — aujourd'hui uniquement par l'API — et prise en compte de `compta.document.status` (ignoré pour l'instant).
4. EasyRH : MFA pour les comptes RH (décision à prendre), import initial des salariés depuis le fichier actuel (CSV).
5. Station : fabrications et filiation, palettes / SSCC, BL ; EasyBI : prévision des récoltes.
6. Décisions à faire signer (dossier, page 18) : émetteur unique des factures (EasyAgri dans ce dépôt), moteur de paie de référence, responsable des règles agronomiques, personne habilitée à libérer les lots.
