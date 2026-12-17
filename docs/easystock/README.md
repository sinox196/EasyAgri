> **Easy Suite** — documentation d'origine d'EasyStock (ex-StockItEasy). Pour l'installation sur le serveur de Zina Fresh, suivre [docs/DEPLOIEMENT_LOCAL.md](../DEPLOIEMENT_LOCAL.md) ; pour la suite, [docs/ARCHITECTURE.md](../ARCHITECTURE.md).

<p align="center"><img src="assets/logo.png" alt="EasyStock" width="260"></p>

# StockItEasy — gestion de stock intelligente

> *StockItEasy ne se contente pas de gérer ton stock : il t'aide à anticiper tes besoins, préserver ta trésorerie et prendre de meilleures décisions commerciales.*

SaaS de gestion de stock multi-entreprise pour le marché tunisien (extensible), en **français (défaut)**, **anglais** et **derja tunisienne (RTL)**, sur **Web**, **Android** et **iOS**. (Nom de travail dans le cahier des charges : *StockPilot AI* ; la marque du dépôt et des maquettes, **StockItEasy**, est utilisée partout.)

| Couche | Technologie | Dossier |
|---|---|---|
| API | NestJS 11, Prisma 6, PostgreSQL 16, Redis + BullMQ, OpenAPI | `apps/easystock/api` |
| Web | Next.js 15 (App Router), React 19, Tailwind, Radix, TanStack Query, Recharts | `apps/easystock/web` |
| Mobile | Expo SDK 54, React Native 0.81, Expo Router, expo-camera, expo-sqlite, SecureStore | `apps/easystock/mobile` |
| IA (prévision) | Python FastAPI, NumPy/SciPy | `apps/easystock/ai` |
| Partagé | règles métier, schémas Zod, i18n, design tokens, client API typé | `packages/*` |

## Démarrage rapide (local)

> **Sous Windows**, suivre le guide pas à pas : [docs/WINDOWS.md](WINDOWS.md) (installation de Node/pnpm/Docker, commandes PowerShell).

```bash
pnpm install
cp apps/easystock/api/.env.example apps/easystock/api/.env          # renseigner JWT_ACCESS_SECRET
docker compose up -d postgres redis             # ou vos propres PostgreSQL/Redis
pnpm build:packages
pnpm --filter @easy/stock-api exec prisma migrate deploy
SEED_DEMO_PASSWORD='ChoisirUnMotDePasse1' pnpm stock:db:seed   # comptes et données de DÉMO
pnpm stock:dev:api        # http://localhost:4000/api/docs
pnpm stock:dev:web        # http://localhost:3000
pnpm stock:dev:mobile     # Expo (voir docs/MOBILE.md)
```

Tout-en-un avec Docker : `cp .env.example .env` (définir `JWT_ACCESS_SECRET`) puis `docker compose up --build`.

Comptes de démonstration créés par le seed local (mot de passe = `SEED_DEMO_PASSWORD`, ou affiché une fois s'il est généré) :
`owner@demo.stockiteasy.local` (propriétaire), `cashier@demo.stockiteasy.local` (caissier), `stock@demo.stockiteasy.local` (magasinier), `admin@demo.stockiteasy.local` (super admin SaaS). Toutes les données du seed sont marquées **démo** dans l'interface.

## Documentation

- [Architecture](ARCHITECTURE.md) · [Règles métier](BUSINESS_RULES.md) · [API (OpenAPI)](API.md)
- [Lancement local](LOCAL_SETUP.md) · [Windows pas à pas](WINDOWS.md) · [Mobile Android/iOS](MOBILE.md) · [Déploiement](DEPLOYMENT.md)
- [Tests](TESTING.md) · [Sécurité & conformité](SECURITY.md)
- **[État réel des fonctionnalités](STATUS.md)** · [Journal de développement](DEVLOG.md)
