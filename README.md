# Easy Suite — ERP local de Zina Fresh

Six logiciels séparés pour une exploitation de **tomates cerises** (serres, station de conditionnement,
export), installés sur **le serveur de l'entreprise** — pas de cloud — et reliés entre eux.

| Logiciel | Domaine | Statut |
|---|---|---|
| **EasyStock** | Gestion de stock : intrants, emballages, produits frais, lots FEFO, inventaires, achats, mobile hors ligne | ✅ disponible |
| EasyAgri | ERP agricole : serres, cycles, pointage, pesées, lots, station, qualité, export | ⏳ phase 2 |
| **EasyRH** | Ressources humaines : dossiers salariés, contrats, équipes, habilitations, badges QR | ✅ disponible |
| EasyPaie | Paie : prépaie, bulletins, CNSS, virements | ⏳ phase 3 |
| EasyCompta | Comptabilité : journaux, écritures reçues, lettrage | ⏳ phase 3 |
| EasyBI | Pilotage : coût par kilo, marges, alertes | ⏳ phase 4 |

## Comment c'est organisé

```
apps/<logiciel>/        un dossier par logiciel (api, web, mobile) — chacun sa base de données
platform/hub/           EasyHub : transmet les événements d'un logiciel aux autres
platform/portal/        page d'accueil : un bouton par logiciel
packages/contracts/     ce que les logiciels ont le droit de s'envoyer (contrats d'échange)
packages/*              règles métier, traductions FR / EN / derja, design communs
infra/                  installation sur le serveur (Docker Compose), passerelle, sauvegardes
```

Chaque logiciel fonctionne seul ; quand il fait une opération, il note un **événement** dans la même
transaction, et **EasyHub** le transmet aux logiciels concernés (ex. une réception d'emballages dans
EasyStock arrive dans EasyCompta et EasyAgri). Si le réseau ou un logiciel tombe, rien n'est perdu :
les événements attendent et repartent tout seuls, sans doublon.

## Installer sur le serveur

```bash
cd infra && sudo ./install.sh
```
Puis ouvrir `http://<serveur>` depuis n'importe quel poste. Détails : [docs/DEPLOIEMENT_LOCAL.md](docs/DEPLOIEMENT_LOCAL.md).

## Développer

```bash
pnpm install
pnpm build:packages
pnpm --filter @easy/stock-api exec prisma generate
pnpm typecheck && pnpm test          # tests unitaires + hub (PostgreSQL requis pour le hub)
pnpm stock:test:e2e                  # tests d'intégration EasyStock (PostgreSQL)
pnpm dev:hub ; pnpm stock:dev:api ; pnpm stock:dev:web
```

## Documentation

- [Architecture de la suite](docs/ARCHITECTURE.md) — qui est maître de quoi, flux, choix techniques
- [Intégration entre logiciels](docs/INTEGRATION.md) — événements, EasyHub, comment brancher un nouveau logiciel
- [Déploiement local](docs/DEPLOIEMENT_LOCAL.md) — serveur, installation, sauvegardes, HTTPS
- [Feuille de route](docs/FEUILLE_DE_ROUTE.md) — phases et prochaines tâches
- [EasyStock](docs/easystock/README.md) — documentation détaillée du logiciel de stock
- [EasyRH](apps/easyrh/README.md) — référentiel des personnes, badges et habilitations

---

### بالتونسي، باختصار

- **6 لوجيسيالات منفصلين**، كل واحد عندو قاعدة بيانات متاعو، الكل على **سرفور محلي** في الشركة (موش على الإنترنت).
- **EasyHub** هو اللي يربطهم: كي تصير عملية في لوجيسيال (مثلاً دخول كراتين للمخزن)، توصل وحدها للّوجيسيالات الأخرين. كان يطيح الريزو، حتى شي ما يضيع.
- **EasyStock و EasyRH جاهزين**. البقية (EasyAgri، EasyPaie، EasyCompta، EasyBI) مكتوب شنوة يعملو وشنوة يبعثو، ويتزادو واحد بواحد.
- **باش تنصّب**: `cd infra && sudo ./install.sh`، ومن بعد تحل `http://<السرفور>` من أي بي سي.
