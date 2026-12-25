# Intégration entre logiciels — contrats et EasyHub

Source de vérité : `packages/contracts/src/topics.ts`. Ce document l'explique ; en cas d'écart, le code fait foi.

## Enveloppe commune

| Champ | Rôle |
|---|---|
| `eventId` | UUID choisi par le producteur (= id de sa ligne outbox). Renvoyer ne duplique jamais. |
| `topic`, `version` | sujet du catalogue et version de son payload |
| `source` | logiciel producteur (doit correspondre à la clé utilisée) |
| `companyId` | société, ex. `zina-fresh` (identique dans toute la suite) |
| `siteId` | site physique si utile |
| `subject` | clé métier stable : `movement:<uuid>`, `invoice:F-86`, `lot:R04` |
| `correlationId` | chaîne d'opérations (lot, commande, période de paie) |
| `actor` | identifiant opaque de l'auteur (jamais un nom) |
| `occurredAt` | date effective de l'opération |
| `payload` | contenu, validé par le schéma du sujet |

Montants et quantités : **texte décimal** (`"3600.000"`, `"0.120000"`), jamais de flottant. Devise ISO (`TND`, `EUR`).

## Catalogue

| Sujet | Producteur | Consommateurs | Sensibilité | Statut |
|---|---|---|---|---|
| `stock.movement.posted` | EasyStock | EasyCompta, EasyAgri, EasyBI | normal | **live** |
| `rh.employee.upserted` | EasyRH & Paie (`easyrh`) | EasyAgri | restricted | **live** |
| `agri.harvest.lot.received` | EasyAgri | EasyStock, EasyBI | normal | **live** |
| `agri.lot.status_changed` | EasyAgri | EasyStock, EasyBI | normal | **live** |
| `agri.work.validated` | EasyAgri | EasyRH & Paie | restricted | **live** |
| `agri.invoice.issued` | EasyAgri | EasyCompta, EasyBI | normal | **live** |
| `paie.period.approved` | EasyRH & Paie (`easyrh`, préfixe `paie.`) | EasyCompta, EasyAgri, EasyBI | normal (totaux) | **live** |
| `compta.document.status` | EasyCompta | EasyStock, EasyAgri, EasyRH & Paie, EasyBI | normal | **live** (EasyStock l'ignore pour l'instant) |
| `compta.payment.matched` | EasyCompta | EasyAgri, EasyBI | normal | **live** |

Changer un payload = **nouvelle version** du sujet (le hub refuse une version inconnue), les deux
versions coexistant le temps que les consommateurs suivent.

## Côté producteur : la table outbox

```
transaction métier ─┬─ écrit l'opération (ex. mouvement de stock)
                    └─ écrit l'événement dans outbox_events     ← même COMMIT / ROLLBACK
relais (toutes les 5 s) ── POST /v1/events ── accepted / duplicate → PUBLISHED
                                           ── rejected / conflict  → FAILED (motif, traité par une personne)
                                           ── hub injoignable      → PENDING, nouvel essai 5 s, 10 s, 20 s… ≤ 10 min
```

Le payload est validé **avant** l'écriture : un écart de contrat ne bloque jamais l'opération métier,
il apparaît en `FAILED` dans `GET /api/v1/suite/status`.
Implémentation de référence : `apps/easystock/api/src/modules/suite/`.

## Côté consommateur : lire, appliquer, accuser

```ts
const hub = new HubClient({ baseUrl: process.env.HUB_URL!, apiKey: process.env.HUB_API_KEY! });
const { events, cursor } = await hub.pull({ limit: 200 });   // reprend au curseur enregistré
await db.$transaction(async (tx) => {
  for (const e of events) {
    // table inbox (eventId unique) : un événement n'est appliqué qu'une fois, même après un crash
    if (await alreadyApplied(tx, e.eventId)) continue;
    await apply(tx, e);
    await markApplied(tx, e.eventId);
  }
});
await hub.ack(cursor);                                       // seulement après le COMMIT
```

Ce cycle est fourni par `InboxConsumer` (`@easy/suite-node`) ; le logiciel ne déclare que ses
gestionnaires par sujet. Table `inbox_events` (une ligne par événement reçu, `eventId` unique) :

| Statut | Sens |
|---|---|
| `APPLIED` | appliqué, dans la même transaction que l'écriture de la ligne |
| `IGNORED` | sujet sans gestionnaire chez ce logiciel (rien à faire) |
| `REJECTED` | payload refusé par le contrat (écart de version) : à corriger par le producteur |
| `FAILED` | le gestionnaire a échoué (ex. salarié inconnu) : bouton « Réessayer » dans « Comptes et liaison » |

Le curseur n'avance qu'une fois toutes les lignes du lot écrites : un redémarrage relit au pire le
dernier lot, sans double application. Implémentation de référence : `apps/easyrh/api/src/modules/suite/`.

### Ce que chaque logiciel fait des sujets reçus

| Logiciel | Sujet | Effet |
|---|---|---|
| EasyStock | `agri.harvest.lot.received` | entrée du lot (`lotNumber` = code du lot, coût 0, DLC = récolte + 10 j si l'article en a une) dans le dépôt indiqué ; bloqué tant que le lot n'est pas `RELEASED`. Article (sku) ou dépôt inconnu → `FAILED`, à créer puis « Réessayer » (`POST /api/v1/suite/retry`) |
| EasyStock | `agri.lot.status_changed` | blocage / déblocage de la quantité restante du lot et de ses lots dérivés, sans double blocage (table `agri_lot_links`) |
| EasyAgri | `rh.employee.upserted`, `stock.movement.posted`, `paie.period.approved`, `compta.document.status`, `compta.payment.matched` | salariés, intrants par cycle, coût main-d'œuvre, statut et règlement des factures |
| EasyRH & Paie | `agri.work.validated`, `compta.document.status` | heures validées, statut de l'écriture de paie (les salariés sont dans la même base) |
| EasyCompta | `stock.movement.posted`, `paie.period.approved`, `agri.invoice.issued` | écritures ; publie `compta.document.status` et `compta.payment.matched` |
| EasyBI | tous les sujets `normal` | indicateurs (jamais les sujets `restricted`) |

Les lots de récolte entrent à **coût 0** dans EasyStock : la valeur des tomates vient de la paie et des
intrants (EasyBI), et EasyCompta ne passe aucune écriture pour un mouvement de valeur nulle. EasyStock
n'a pas encore d'écran pour ces liaisons : état et relance via `GET /api/v1/suite/status`,
`POST /api/v1/suite/sync` et `POST /api/v1/suite/retry` (droit `settings.update`).

## API du hub

| Route | Clé | Usage |
|---|---|---|
| `GET /health` | — | santé (utilisée par le portail via `/etat/hub`) |
| `GET /v1/topics` | logiciel | catalogue et sujets reçus par l'appelant |
| `POST /v1/events` | logiciel | publication par lot (≤ 500) |
| `GET /v1/events?after=&limit=` | logiciel | lecture des sujets destinés à l'appelant |
| `POST /v1/ack` | logiciel | avance le curseur (jamais en arrière, jamais au-delà du dernier événement) |
| `GET /v1/status` | exploitation | retard et plus ancien message en attente par logiciel |

Essai rapide sur le serveur :

```bash
docker compose exec hub node -e "fetch('http://localhost:4100/v1/status',{headers:{authorization:'Bearer '+process.env.HUB_ADMIN_KEY}}).then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2)))"
```
