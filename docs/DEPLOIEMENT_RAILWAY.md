# EasyRH sur Railway (essai en ligne)

> Pour tester avec des **données fictives** uniquement. La cible de Zina Fresh reste le serveur local
> (`infra/`, voir DEPLOIEMENT_LOCAL.md) : les données RH réelles (CIN, CNSS) ne doivent pas être
> hébergées hors de l'entreprise (INPDP, loi organique 2004-63).

Un projet Railway, trois services, tous construits depuis la racine du dépôt :

| Service | Source | Fichier de config (Settings → Config-as-code) |
|---|---|---|
| `Postgres` | base PostgreSQL Railway | — |
| `rh-api` | ce dépôt, branche de travail | `apps/easyrh/api/railway.json` |
| `rh-web` | ce dépôt, branche de travail | `apps/easyrh/web/railway.json` |

Laisser **Root Directory vide** (les Dockerfiles copient plusieurs dossiers du monorepo).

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
