# Feuille de route

Reprend le calendrier du dossier v1.0 (page 16). Chaque phase se termine par une recette signée
(scénarios T01 à T07 du dossier, page 17).

| Phase | Contenu | Statut |
|---|---|---|
| **1 — Socle + EasyStock** | Dépôt de la suite, contrats, EasyHub, portail, déploiement local, sauvegardes. EasyStock : intrants, emballages, produits frais, lots FEFO, inventaires, achats, mobile hors ligne, événements vers la suite. | ✅ livré dans ce dépôt |
| 2 — EasyRH + EasyAgri terrain | ✅ **EasyRH livré** : référentiel salariés, contrats, habilitations (J-30/J-7), badges QR, rôles, journal. ⏳ EasyAgri terrain : pointage par segments, pesées, lots bruts, synchronisation hors ligne (scénario « un salarié change de serre »). `agri.harvest.lot.received` consommé par EasyStock. | ⏳ semaines 4 à 6 |
| 3 — EasyPaie + EasyCompta | ✅ **EasyPaie livré** : paie tunisienne (CNSS RSNA/RSAA/RSA, IRPP LF 2025, CSS, AT, TFP, FOPROLOS), barème versionné, double validation, bulletins, livre de paie, virements, déclaration CNSS, coût par équipe ; reçoit les salariés d'EasyRH, publie `paie.period.approved`. Reste : 2 cycles en parallèle de la paie actuelle avec validation du barème par l'expert-comptable. ⏳ EasyCompta : mapping du plan 2026, écriture de salaires depuis `paie.period.approved`, statut des pièces. | ⏳ semaines 7 à 13 |
| 4 — Station, qualité, export | Fabrications et filiation, palettes / SSCC, libération, rappel < 15 min, BL, factures export. | ⏳ mois 4 à 6 |
| 5 — EasyBI | Coût par kilo, marges, alertes du soir, trésorerie 13 semaines, prévision des récoltes. | ⏳ mois 7 à 12 |

## Prochaines tâches concrètes (phase 2)

1. EasyStock : consommer `agri.harvest.lot.received` (entrée du lot en STATION, bloqué si `PROVISIONAL`) et `agri.lot.status_changed` (blocage / déblocage) — table inbox + `HubClient.pull/ack`.
2. ~~Créer `apps/easyrh` et publier `rh.employee.upserted`~~ — fait. Reste : MFA pour les comptes RH (décision à prendre), import initial des salariés depuis le fichier actuel (CSV).
3. Créer `apps/easyagri` (api + web + mobile) : cycles, ordres de récolte, pointage, pesées. Consommer `rh.employee.upserted` (badge → salarié, sites autorisés, habilitation phyto obligatoire avant affectation à un traitement).
4. Décisions à faire signer (dossier, page 18) : émetteur unique des factures, moteur de paie de référence, responsable des règles agronomiques, personne habilitée à libérer les lots.
