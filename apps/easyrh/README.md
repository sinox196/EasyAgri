# EasyRH — Ressources humaines

> **Statut : disponible (phase 2).** Interface sur le serveur : `http://<serveur>:8105`.
> Référentiel maître des personnes de Zina Fresh : EasyAgri et EasyPaie ne créent jamais de salarié.

| Dossier | Contenu |
|---|---|
| `api/` | NestJS + Prisma, base `easyrh` dédiée (port 4200 en développement) |
| `web/` | Next.js (port 3100 en développement), même apparence qu'EasyStock |
| `shared/` | `@easy/rh-shared` : rôles, permissions, schémas de validation communs API / web |

## Ce que fait le logiciel

- **Dossiers salariés** : matricule automatique (`ZF-00001`…), équipe, sites autorisés, embauche,
  suspension / réactivation / sortie avec motif. Verrou optimiste : deux personnes qui modifient le même
  dossier ne s'écrasent pas.
- **Contrats** : historique (CDI, CDD, saisonnier, occasionnel, stage ; régime agricole ou non). La base
  refuse deux contrats qui se chevauchent ; une sortie arrête les contrats ouverts à la date de sortie.
- **Habilitations et aptitudes** (aptitude médicale, application phyto, hygiène station, chariot…) avec
  échéance. Alertes **J-30 / J-7 / dépassé**, et alerte « sans contrat » / « fin de contrat ».
- **Badges QR** imprimables (format carte). Le QR ne contient qu'un jeton opaque (`EZRH1:…`), aucune
  donnée personnelle ; badge perdu → « Remplacer le badge », l'ancien n'est plus reconnu.
- **Données personnelles** (CIN, CNSS, naissance, téléphone, adresse, contact d'urgence) : affichées à la
  demande, réservées aux rôles RH, **chaque lecture est journalisée**. Elles ne quittent jamais EasyRH.
- **Journal** en ajout seul (la base refuse modification et suppression) : qui, quand, quoi — les noms
  des champs modifiés, jamais leurs valeurs.

## Rôles

| Rôle | Peut |
|---|---|
| Administrateur RH | tout, y compris les comptes et l'état de la liaison |
| Gestionnaire RH | dossiers, contrats, habilitations, données personnelles, badges, sites et équipes |
| Chef d'équipe | voir **uniquement les salariés de ses équipes** et leurs habilitations (ni contrats ni données personnelles) |
| Direction | tableau de bord, dossiers et contrats en lecture |

Les comptes sont créés par l'administrateur avec un **mot de passe provisoire** que la personne doit
changer à la première connexion. 5 essais ratés → compte bloqué 15 minutes. Session : jeton d'accès de
15 minutes + cookie httpOnly renouvelé à chaque usage ; un cookie volé et rejoué ferme la session.

## Ce qu'il publie sur EasyHub

`rh.employee.upserted` (sensibilité *restricted*) → **EasyPaie**, **EasyAgri** (jamais EasyBI) :
l'état complet du dossier après chaque modification — matricule, nom affiché, statut, contrat et régime en
cours, codes des sites, code équipe, dates d'embauche / sortie, jeton du badge, habilitations et
échéances. Écrit dans `outbox_events` **dans la même transaction** que la modification.

## Ce qu'il reçoit

— (rien pour l'instant). EasyPaie applique `rh.employee.upserted` dès réception : un salarié créé ou
modifié ici apparaît dans EasyPaie en quelques secondes (voir `apps/easypaie/README.md`).

## Développement

```bash
pnpm build:packages
pnpm --filter @easy/rh-api exec prisma generate
pnpm rh:db:migrate                       # base easyrh (DATABASE_URL dans apps/easyrh/api/.env)
ZINA_ADMIN_EMAIL=… ZINA_ADMIN_PASSWORD=… pnpm rh:setup:zina   # admin + sites FERME, STATION
pnpm rh:dev:api                          # :4200
pnpm rh:dev:web                          # :3100
pnpm rh:test:e2e                         # 27 tests sur PostgreSQL réel + EasyHub dans le processus
```

## Points d'attention

- Biométrie écartée au pilote (INPDP, loi organique 2004-63).
- À décider : double authentification (MFA) pour les comptes RH ; import initial des salariés (CSV).
