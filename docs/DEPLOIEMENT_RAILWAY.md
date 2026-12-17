# Easy Suite sur Railway (essai en ligne)

> Pour tester avec des **données fictives** uniquement. La cible de Zina Fresh reste le serveur local
> (`infra/`, voir DEPLOIEMENT_LOCAL.md) : les données RH réelles (CIN, CNSS) ne doivent pas être
> hébergées hors de l'entreprise (INPDP, loi organique 2004-63).

Un projet Railway ; on commence par EasyRH (trois services), tous construits depuis la racine du dépôt :

| Service | Source | Réglages (repris de `apps/easyrh/*/railway.json`) |
|---|---|---|
| `Postgres` | modèle PostgreSQL Railway | — |
| `rh-api` | ce dépôt, branche de travail | Dockerfile `infra/docker/rh-api.Dockerfile`, healthcheck `/api/v1/health` (timeout 120 s), start command ci-dessous |
| `rh-web` | ce dépôt, branche de travail | Dockerfile `infra/docker/rh-web.Dockerfile`, healthcheck `/connexion` |

Laisser **Root Directory vide** (les Dockerfiles copient plusieurs dossiers du monorepo).
Railway n'accepte plus de fichier Config-as-code sur un nouveau service : saisir ces réglages
directement dans Settings (les fichiers `railway.json` servent de référence).

Start command de `rh-api` :

```
sh -c 'npx prisma migrate deploy && (node dist/cli/setup-rh.js || true) && node dist/main.js'
```

## Variables

`rh-api` :

```
NODE_ENV=production
PORT=4200
HOST=::
DATABASE_URL=${{Postgres.DATABASE_URL}}
JWT_ACCESS_SECRET=<openssl rand -hex 32>
COOKIE_SECURE=true
CORS_ORIGINS=https://${{rh-web.RAILWAY_PUBLIC_DOMAIN}}
COMPANY_ID=zina-fresh
MATRICULE_PREFIX=ZF
ZINA_ADMIN_EMAIL=<e-mail de l'administrateur>
ZINA_ADMIN_PASSWORD=<12 caractères minimum>
```

`HOST=::` est nécessaire : le réseau privé de Railway passe par IPv6. Au premier démarrage, l'API
applique les migrations et crée l'administrateur et les sites FERME / STATION (sans effet ensuite).

`rh-web` :

```
PORT=3000
API_URL=http://${{rh-api.RAILWAY_PRIVATE_DOMAIN}}:4200
```

Puis `rh-web` → Settings → Networking → **Generate Domain** (port 3000) : c'est le lien à ouvrir.
`rh-api` n'a pas besoin de domaine public (le web lui parle par le réseau privé).

Une fois connecté, changer le mot de passe administrateur (bouton « Mot de passe » en haut à droite), puis supprimer
`ZINA_ADMIN_PASSWORD` des variables de `rh-api`.

## EasyPaie et EasyHub (même projet)

Quatre services de plus, tous construits depuis la racine du dépôt (Root Directory vide) :

| Service | Réglages |
|---|---|
| `Postgres-PR6X` | second modèle PostgreSQL Railway, réservé à EasyHub (comme la base `easyhub` du serveur local) |
| `hub` | Dockerfile `infra/docker/hub.Dockerfile`, healthcheck `/health` |
| `paie-api` | Dockerfile `infra/docker/paie-api.Dockerfile`, healthcheck `/api/v1/health` (timeout 120 s), start command ci-dessous |
| `paie-web` | Dockerfile `infra/docker/paie-web.Dockerfile`, healthcheck `/connexion`, **Generate Domain** (port 3000) |

Start command de `paie-api` (migrations, puis admin + barème légal au premier démarrage) :

```
sh -c 'npx prisma migrate deploy && (node dist/cli/setup-paie.js || true) && node dist/main.js'
```

Générer deux clés (`openssl rand -hex 24`), une pour EasyRH et une pour EasyPaie.

`hub` :

```
PORT=4100
HOST=::
DATABASE_URL=${{Postgres-PR6X.DATABASE_URL}}
HUB_KEYS=easyrh=<clé RH>,easypaie=<clé Paie>
```

`paie-api` : la paie utilise le Postgres d'EasyRH, mais dans **son propre schéma** `easypaie`.

```
NODE_ENV=production
PORT=4400
HOST=::
DATABASE_URL=${{Postgres.DATABASE_URL}}?schema=easypaie
JWT_ACCESS_SECRET=<openssl rand -hex 32>
COOKIE_SECURE=true
CORS_ORIGINS=https://${{paie-web.RAILWAY_PUBLIC_DOMAIN}}
COMPANY_ID=zina-fresh
ZINA_ADMIN_EMAIL=<e-mail de l'administrateur>
ZINA_ADMIN_PASSWORD=<12 caractères minimum>
HUB_URL=http://${{hub.RAILWAY_PRIVATE_DOMAIN}}:4100
HUB_API_KEY=<clé Paie>
```

`paie-web` :

```
PORT=3000
API_URL=http://${{paie-api.RAILWAY_PRIVATE_DOMAIN}}:4400
```

`rh-api` : ajouter `HUB_URL=http://${{hub.RAILWAY_PRIVATE_DOMAIN}}:4100` et `HUB_API_KEY=<clé RH>`.

Après le redémarrage de `rh-api` :
- les dossiers déjà saisis dans EasyRH partent vers le hub (ils attendaient dans `outbox_events`) ;
- EasyPaie les reçoit en quelques secondes ;
- l'état est visible dans EasyPaie → « Comptes et liaison ».

## EasyAgri, EasyCompta et EasyBI (même projet)

Six services de plus, construits depuis la racine du dépôt (Root Directory vide), réglages repris de
`apps/easy{agri,compta,bi}/{api,web}/railway.json` :

| Service | Dockerfile | Healthcheck | Start command |
|---|---|---|---|
| `agri-api` | `infra/docker/agri-api.Dockerfile` | `/api/v1/health` (120 s) | `sh -c 'npx prisma migrate deploy && (node dist/cli/setup-agri.js \|\| true) && node dist/main.js'` |
| `compta-api` | `infra/docker/compta-api.Dockerfile` | `/api/v1/health` (120 s) | `sh -c 'npx prisma migrate deploy && (node dist/cli/setup-compta.js \|\| true) && node dist/main.js'` |
| `bi-api` | `infra/docker/bi-api.Dockerfile` | `/api/v1/health` (300 s) | `sh -c 'npx prisma migrate deploy && (node dist/cli/setup-bi.js \|\| true) && (EASY_DEMO=1 node dist/cli/demo-bi.js \|\| true) && node dist/main.js'` |
| `agri-web`, `compta-web`, `bi-web` | `infra/docker/<app>-web.Dockerfile` | `/connexion` | — ; **Generate Domain** (port 3000) |

Sur Railway seulement, `bi-api` charge au premier démarrage **13 mois de données fictives** (récolte,
paies, factures, encaissements) pour que les tableaux soient lisibles ; les événements réels d'EasyAgri,
EasyPaie et EasyCompta s'y ajoutent ensuite. Jamais sur le serveur de Zina Fresh. Les données fictives
d'EasyCompta (`demo-compta`) ne sont **pas** chargées ici : elles publieraient des centaines de statuts
de pièces vers EasyAgri et EasyBI par le hub partagé.

Variables des API (une base par logiciel = un schéma du Postgres d'EasyRH) :

```
NODE_ENV=production
PORT=4300                      # 4500 compta, 4600 bi
HOST=::
TZ=Africa/Tunis
DATABASE_URL=${{Postgres.DATABASE_URL}}?schema=easyagri     # easycompta, easybi
JWT_ACCESS_SECRET=<openssl rand -hex 32>
COOKIE_SECURE=true
CORS_ORIGINS=https://${{agri-web.RAILWAY_PUBLIC_DOMAIN}}
COMPANY_ID=zina-fresh
COMPANY_NAME=${{paie-api.COMPANY_NAME}}
ZINA_ADMIN_EMAIL=${{paie-api.ZINA_ADMIN_EMAIL}}           # même compte administrateur que la paie
ZINA_ADMIN_PASSWORD=${{paie-api.ZINA_ADMIN_PASSWORD}}
HUB_URL=http://${{hub.RAILWAY_PRIVATE_DOMAIN}}:4100
HUB_API_KEY=<openssl rand -hex 24>
AGRI_GREENHOUSES=S01:Serre 1:4000,S02:Serre 2:4000,...    # agri-api seulement
```

Web : `PORT=3000`, `API_URL=http://${{agri-api.RAILWAY_PRIVATE_DOMAIN}}:4300` (4500, 4600).

`hub` : les clés sont lues sur chaque API, il n'y a plus de clé recopiée à la main :

```
HUB_KEYS=easystock=${{stock-api.HUB_API_KEY}},easyrh=${{rh-api.HUB_API_KEY}},easypaie=${{paie-api.HUB_API_KEY}},easyagri=${{agri-api.HUB_API_KEY}},easycompta=${{compta-api.HUB_API_KEY}},easybi=${{bi-api.HUB_API_KEY}}
```

## EasyStock (même projet)

| Service | Dockerfile | Healthcheck | Start command |
|---|---|---|---|
| `stock-api` | `infra/docker/stock-api.Dockerfile` | `/api/v1/health` (300 s) | `sh -c 'npx prisma migrate deploy && (node dist/cli/setup-zina.js \|\| true) && (EASY_DEMO=1 node dist/cli/demo-stock.js \|\| true) && node dist/main.js'` |
| `stock-web` | `infra/docker/stock-web.Dockerfile` | `/login` | — ; **Generate Domain** (port 3000) |

`setup-zina` crée l'organisation Zina Fresh, ses dépôts (dont `STATION`, où entrent les lots d'EasyAgri)
et le catalogue aux codes de la suite (`TC-VRAC`, `TC-GRAPPE`, `TC-BARQ-250`, `TC-BARQ-500`).
Sur Railway seulement, `demo-stock` ajoute des fournisseurs, réceptions et consommations **fictives**
sur 75 jours (alertes palettes et cartons comprises) ; il ne fait rien si la base a déjà des mouvements.

Variables de `stock-api` (en plus de `NODE_ENV`, `HOST=::`, `TZ`, `COOKIE_SECURE`, `HUB_URL`,
`HUB_API_KEY`, `ZINA_ADMIN_*` comme ci-dessus) :

```
PORT=4000
DATABASE_URL=${{Postgres.DATABASE_URL}}?schema=easystock
JWT_SECRET=<openssl rand -hex 32>
WEB_URL=https://${{stock-web.RAILWAY_PUBLIC_DOMAIN}}
CORS_ORIGINS=https://${{stock-web.RAILWAY_PUBLIC_DOMAIN}}
PUBLIC_SIGNUP=false
ENABLE_SWAGGER=false
```

`stock-web` : `PORT=3000`, `API_URL=http://${{stock-api.RAILWAY_PRIVATE_DOMAIN}}:4000`.

## Portail Easy Suite : choisir son logiciel et s'y connecter

Service `portal` : Dockerfile `infra/docker/portal.Dockerfile` (Caddy, fichiers de `platform/portal`),
healthcheck `/`, **Generate Domain** (port 8080). Variables :

```
PORT=8080
HUB_INTERNAL=${{hub.RAILWAY_PRIVATE_DOMAIN}}:4100       # pastille « hub en ligne »
PORTAL_LABEL=Easy Suite · essai en ligne, données fictives
EASYSTOCK_URL=https://${{stock-web.RAILWAY_PUBLIC_DOMAIN}}
EASYAGRI_URL=https://${{agri-web.RAILWAY_PUBLIC_DOMAIN}}
EASYCOMPTA_URL=https://${{compta-web.RAILWAY_PUBLIC_DOMAIN}}
EASYPAIE_URL=https://${{paie-web.RAILWAY_PUBLIC_DOMAIN}}
EASYRH_URL=https://${{rh-web.RAILWAY_PUBLIC_DOMAIN}}
EASYBI_URL=https://${{bi-web.RAILWAY_PUBLIC_DOMAIN}}
```

Sur **chacun des six services web**, ajouter `PORTAL_URL=https://${{portal.RAILWAY_PUBLIC_DOMAIN}}` puis
redéployer : le logiciel n'accepte une connexion venue du portail que si l'origine est celle-là
(sinon 403), et son bouton « Easy Suite » y ramène.

Parcours : le portail affiche les six logiciels ; un clic ouvre le formulaire (e-mail, mot de passe) ;
le formulaire est posté à `<logiciel>/portail/connexion`, qui ouvre la session sur le domaine du
logiciel et affiche son tableau de bord. En cas d'échec, retour au portail avec le motif
(identifiants, compte bloqué, trop d'essais, logiciel indisponible). Chaque logiciel garde sa propre
session : un compte désactivé dans un logiciel ne passe pas par le portail.
