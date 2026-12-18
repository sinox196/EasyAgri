# Easy Suite — ERP local de Zina Fresh

Six logiciels séparés pour une exploitation de **tomates cerises** (serres, station de conditionnement,
export), installés sur **le serveur de l'entreprise** — pas de cloud — et reliés entre eux.

| Logiciel | Domaine | Statut |
|---|---|---|
| **EasyStock** | Gestion de stock : intrants, emballages, produits frais, lots FEFO, inventaires, achats, mobile hors ligne | ✅ disponible |
| **EasyAgri** | ERP agricole : serres, cycles, traitements et DAR, pointage, pesées, lots, qualité, ventes | ✅ disponible |
| **EasyRH** | Ressources humaines : dossiers salariés, contrats, équipes, habilitations, badges QR | ✅ disponible |
| **EasyPaie** | Paie tunisienne : bulletins, CNSS, IRPP, virements | ✅ disponible |
| **EasyCompta** | Comptabilité : écritures reçues sans devinette, anomalies, encaissements, balance | ✅ disponible |
| **EasyBI** | Pilotage : récolte, coût direct par kilo, ventes et marge, trésorerie, alertes | ✅ disponible |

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
for a in stock rh paie agri compta bi; do pnpm --filter @easy/$a-api exec prisma generate; done
pnpm typecheck && pnpm test          # tests unitaires + hub (PostgreSQL requis pour le hub)
pnpm stock:test:e2e                  # tests d'intégration d'un logiciel (stock, rh, paie, agri, compta, bi)
pnpm dev:hub ; pnpm agri:dev:api ; pnpm agri:dev:web
```

## Documentation

- [Architecture de la suite](docs/ARCHITECTURE.md) — qui est maître de quoi, flux, choix techniques
- [Intégration entre logiciels](docs/INTEGRATION.md) — événements, EasyHub, comment brancher un nouveau logiciel
- [Déploiement local](docs/DEPLOIEMENT_LOCAL.md) — serveur, installation, sauvegardes, HTTPS
- [Reprise des données de l’ancien logiciel](docs/MIGRATION.md) — modèles Excel, vérification, ordre d’import, date de bascule
- [Essai en ligne (Railway)](docs/DEPLOIEMENT_RAILWAY.md) — six logiciels et portail sur Railway, données fictives uniquement
- [Texte de la vidéo de démonstration](docs/DEMO_VIDEO_DERJA.md) — parcours complet de la suite, bel derja ([en lettres arabes](docs/DEMO_VIDEO_DERJA_AR.md))
- [Feuille de route](docs/FEUILLE_DE_ROUTE.md) — phases et prochaines tâches
- [EasyStock](docs/easystock/README.md) — documentation détaillée du logiciel de stock
- [EasyRH](apps/easyrh/README.md) — référentiel des personnes, badges et habilitations
- [EasyPaie](apps/easypaie/README.md) — paie tunisienne
- [EasyAgri](apps/easyagri/README.md) — serres, pointage, récolte, qualité, ventes
- [EasyCompta](apps/easycompta/README.md) — comptabilité
- [EasyBI](apps/easybi/README.md) — tableau de bord de la direction

---

### بالتونسي، باختصار

- **6 لوجيسيالات منفصلين**، كل واحد عندو قاعدة بيانات متاعو، الكل على **سرفور محلي** في الشركة (موش على الإنترنت).
- **EasyHub** هو اللي يربطهم: كي تصير عملية في لوجيسيال (مثلاً دخول كراتين للمخزن)، توصل وحدها للّوجيسيالات الأخرين. كان يطيح الريزو، حتى شي ما يضيع.
- **الستة الكل جاهزين**: EasyStock، EasyRH، EasyPaie، EasyAgri، EasyCompta و EasyBI، ومربوطين ببعضهم عن طريق EasyHub.
- **باش تنصّب**: `cd infra && sudo ./install.sh`، ومن بعد تحل `http://<السرفور>` من أي بي سي.
