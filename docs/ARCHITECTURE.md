# Architecture de l'Easy Suite — Zina Fresh

Six logiciels **séparés**, installés sur **un serveur local** de l'entreprise (aucun service cloud),
reliés entre eux par un bus d'événements local, **EasyHub**. Document de référence fonctionnel :
*Zina Fresh — Architecture ERP v1.0 (17 déc. 2026)*.

## 1. Vue d'ensemble

```
   Postes du bureau / station          Téléphones Android (terrain)
          │  navigateur                        │  application EasyStock (hors ligne)
          ▼                                    ▼
 ┌──────────────────────── Passerelle Caddy (serveur local) ────────────────────────┐
 │  :80 portail   :8101 EasyStock   :8102 EasyAgri   :8103 EasyCompta               │
 │                :8104 EasyPaie    :8105 EasyRH     :8106 EasyBI                   │
 └──────┬──────────────┬──────────────┬──────────────┬──────────────┬──────────────┘
        ▼              ▼              ▼              ▼              ▼
   ┌─────────┐   ┌─────────┐    ┌──────────┐   ┌─────────┐    ┌─────────┐   ┌───────┐
   │EasyStock│   │EasyAgri │    │EasyCompta│   │EasyPaie │    │ EasyRH  │   │EasyBI │
   │ api+web │   │ api+web │    │ api+web  │   │ api+web │    │ api+web │   │       │
   └──┬───┬──┘   └──┬───┬──┘    └──┬───┬───┘   └──┬───┬──┘    └──┬───┬──┘   └─┬──┬──┘
      │   │ outbox  │   │          │   │          │   │          │   │        │  │
      │   └────────►├───┴──────────┴───┴──────────┴───┴──────────┴───┴────────┴──┘
      │             │            EasyHub  (journal d'événements + curseurs)
      ▼             ▼              ▼              ▼              ▼            ▼
   base          base           base           base           base         base
 easystock     easyagri      easycompta      easypaie        easyrh       easybi
 └──────────────────────────── PostgreSQL 16 (une base + un rôle par logiciel) ─────┘
```

### Trois règles qui gardent la suite simple

1. **Un logiciel = une base.** Chaque logiciel a son rôle PostgreSQL et sa base ; aucun ne peut se
   connecter à la base d'un autre (`REVOKE CONNECT`, vérifié). Chacun peut être arrêté, mis à jour ou
   restauré seul.
2. **Un référentiel = un maître.** Chaque donnée a un seul logiciel propriétaire ; les autres reçoivent
   une copie par événement et ne la ressaisissent jamais.
3. **On se parle par événements, jamais par les tables.** Un logiciel écrit ce qui s'est passé dans sa
   table `outbox_events`, *dans la même transaction* que l'opération ; EasyHub le distribue aux
   logiciels autorisés.

## 2. Qui est maître de quoi

| Référentiel | Maître | Les autres reçoivent |
|---|---|---|
| Personnes, contrats, habilitations | **EasyRH** | matricule, statut, équipe, sites (`rh.employee.upserted`) — jamais CIN/CNSS |
| Stock physique : intrants, emballages, produits frais en magasin / station / froid | **EasyStock** | chaque mouvement valorisé (`stock.movement.posted`) |
| Cycles, traitements, DAR, pointage, pesées, lots, fabrications, qualité, ventes export | **EasyAgri** | lots reçus et statuts, journées validées, factures |
| Bulletins définitifs | **EasyPaie** | totaux et coût employeur par centre de coût (`paie.period.approved`) |
| Comptes, journaux, soldes, lettrage, règlements | **EasyCompta** | statut des pièces, encaissements |
| Indicateurs | **EasyBI** | (lecture seule) |

Choix structurant par rapport au dossier v1.0 : le dossier proposait qu'Agri tienne aussi chaque
mouvement de stock. Ici, **EasyStock reste l'unique source de vérité du stock** (demande : un logiciel
de stock séparé) ; EasyAgri déclare les lots (`agri.harvest.lot.received`), EasyStock les fait entrer,
et EasyAgri rattache les sorties d'intrants/emballages au cycle grâce à `stock.movement.posted`.
Il n'y a donc jamais deux stocks.

## 3. Flux d'une journée (exemple du dossier)

```
EasyRH ──rh.employee.upserted──► EasyAgri ──agri.work.validated──► EasyPaie ──paie.period.approved──► EasyCompta
                                     │                                                                   ▲
                                     ├─agri.harvest.lot.received──► EasyStock ──stock.movement.posted────┤
                                     │       (lot R04, 600 kg)        (entrée STATION, FEFO, palettes)    │
                                     └─agri.invoice.issued (F-86) ────────────────────────────────────────┘
                                                                  ◄── compta.document.status (numéro / rejet)
```

Recherche de rappel « F-86 → BL-31 → P01/P02 → C17 → R04/R09 → traitements » : chaque logiciel garde
les identifiants métier des autres (`subject`, `lotNumber`, `referenceType/Id`), sans lire leurs tables.

## 4. EasyHub — le bus local (`platform/hub`)

| Point | Choix |
|---|---|
| Technologie | Node 22, Fastify, PostgreSQL (base `easyhub`) |
| Publication | `POST /v1/events` par lots ; chaque événement reçoit `accepted`, `duplicate`, `conflict` ou `rejected` |
| Idempotence | `eventId` choisi par le producteur ; même id + même empreinte = doublon ignoré ; contenu différent = conflit à traiter par une personne |
| Ordre | verrou consultatif à l'écriture : l'ordre des `seq` est l'ordre de validation, aucun événement « sauté » par un lecteur |
| Lecture | `GET /v1/events?after=` : chaque logiciel lit **ses** sujets, puis `POST /v1/ack` avance son curseur (jamais en arrière) |
| Droits | une clé par logiciel ; un logiciel ne publie que ses sujets (`stock.*` pour EasyStock…) et ne lit que ceux qui lui sont destinés |
| Données sensibles | sujets `restricted` (personnes, rendement individuel) jamais distribués à EasyBI — vérifié par test |
| Journal | append-only (trigger) : la preuve de ce qui a été échangé est conservée |
| Supervision | `GET /v1/status` (clé d'exploitation) : retard et plus ancien message en attente par logiciel |

Contrats : `packages/contracts` (enveloppe, catalogue des sujets, schémas des payloads, client). Les
neuf sujets du catalogue sont publiés et consommés ; un nouveau sujet est d'abord ajouté en `planned`,
payload figé, avant que son producteur soit livré.
Détails : [INTEGRATION.md](INTEGRATION.md).

### Pourquoi un bus maison et pas Kafka / RabbitMQ / Odoo ?

Volume d'une exploitation (quelques milliers d'événements par jour), un seul serveur, pas d'équipe
d'exploitation dédiée : PostgreSQL déjà présent suffit, se sauvegarde avec le reste et se lit en SQL.
Le contrat (`/v1/events`, `/v1/ack`) permet de remplacer le hub plus tard sans toucher aux logiciels.

## 5. Socle technique commun

| Couche | Technologie | Où |
|---|---|---|
| API de chaque logiciel | NestJS 11, Prisma 6, PostgreSQL 16 | `apps/<logiciel>/api` |
| Web | Next.js 15, React 19, Tailwind | `apps/<logiciel>/web` |
| Mobile terrain | Expo / React Native, SQLite hors ligne | `apps/easystock/mobile` (modèle pour EasyAgri) |
| Bibliothèques partagées | règles métier, i18n FR / EN / derja (RTL), design, client API, contrats | `packages/*` |
| Plateforme | EasyHub, portail | `platform/*` |
| Exploitation | Docker Compose, Caddy, sauvegardes | `infra/` |

Le dossier v1.0 proposait Django + Vue ; la suite reprend le socle TypeScript d'EasyStock (issu de
StockItEasy, déjà testé : moteur de stock transactionnel, FEFO, hors ligne, RBAC, derja) pour n'avoir
**qu'une seule façon de construire** les six logiciels. Le service de prévision reste en Python.

## 6. Arborescence

```
EasyAgri/                      dépôt de la suite (nom historique)
├── apps/
│   ├── easystock/             ✅ api · web · mobile · ai
│   ├── easyagri/              ⏳ README : périmètre, événements, démarrage
│   ├── easycompta/            ⏳
│   ├── easypaie/              ✅ api · web · shared (moteur de paie tunisien)
│   ├── easyrh/                ✅ api · web · shared
│   └── easybi/                ⏳
├── platform/
│   ├── hub/                   ✅ EasyHub
│   └── portal/                ✅ page d'accueil (un bouton par logiciel)
├── packages/
│   ├── contracts/             ✅ contrats d'échange de la suite
│   ├── shared/ i18n/ design-tokens/ api-client/
├── infra/                     ✅ docker-compose, passerelle, sauvegardes, install.sh
└── docs/                      ce document, intégration, déploiement, feuille de route
```

## 7. Sécurité (rappel du dossier, page 15)

- Comptes créés **sur invitation** uniquement sur le serveur local (`PUBLIC_SIGNUP=false`).
- Rôles et permissions vérifiés côté serveur dans chaque logiciel (matrice RBAC d'EasyStock réutilisée).
- PostgreSQL et EasyHub non exposés au réseau local ; seule la passerelle l'est.
- Secrets générés aléatoirement à l'installation (`infra/.env`, droits 600), jamais commités.
- Sauvegarde quotidienne de toutes les bases + restauration trimestrielle chronométrée.
- À décider : HTTPS interne (Caddy `tls internal`) dès que le Wi-Fi est partagé ; MFA pour les comptes
  sensibles (RH, paie, finance) à l'arrivée d'EasyRH / EasyPaie.
