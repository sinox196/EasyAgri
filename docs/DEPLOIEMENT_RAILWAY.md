# EasyRH et EasyPaie sur Railway (essai en ligne)

> Pour tester avec des **données fictives** uniquement. La cible de Zina Fresh reste le serveur local
> (`infra/`, voir DEPLOIEMENT_LOCAL.md) : les données RH réelles (CIN, CNSS) ne doivent pas être
> hébergées hors de l'entreprise (INPDP, loi organique 2004-63).

Un projet Railway, trois services, tous construits depuis la racine du dépôt :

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
