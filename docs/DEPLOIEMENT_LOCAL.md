# Déploiement sur le serveur local

## Matériel conseillé pour le pilote

- 1 serveur Linux (Ubuntu Server 24.04 LTS) : 4 cœurs, 16 Go RAM, 2 disques SSD 500 Go en miroir (RAID 1).
- Onduleur pour le serveur **et** le switch / borne Wi-Fi.
- Disque USB chiffré (ou NAS sur un autre bâtiment) pour la copie hors serveur des sauvegardes.
- Adresse IP fixe (réservation DHCP) ; nom local facultatif (`zina.local`).

## Installation

```bash
# 1. Docker
curl -fsSL https://get.docker.com | sh
# 2. Code de la suite
git clone <dépôt> /opt/easy-suite && cd /opt/easy-suite/infra
# 3. Installation guidée : secrets, construction, démarrage, compte administrateur
sudo ./install.sh
```

Le script :
1. génère `infra/.env` avec des secrets aléatoires (droits 600) et demande le nom/IP du serveur ;
2. construit et démarre PostgreSQL, Redis, EasyHub, EasyStock (API, web, prévision), puis l'API et le web d'EasyRH & Paie, EasyAgri, EasyCompta et EasyBI, la passerelle et les sauvegardes ;
3. crée la société **Zina Fresh** (`zina-fresh`), ses dépôts (MAG-INT, MAG-EMB, STATION, FROID),
   un catalogue de départ sans prix, les serres d'EasyAgri (`AGRI_GREENHOUSES` dans `infra/.env`,
   format `S01:Serre 1:4000,S02:Serre 2:4000` = code : nom : surface en m²), le plan comptable
   d'EasyCompta, et le compte administrateur demandé.

Ensuite, depuis n'importe quel poste du réseau : `http://<serveur>` (portail), puis :

| Logiciel | Adresse |
|---|---|
| EasyStock | `http://<serveur>:8101` |
| EasyAgri | `http://<serveur>:8102` |
| EasyCompta | `http://<serveur>:8103` |
| EasyRH & Paie (ancienne adresse de la paie, redirigée) | `http://<serveur>:8104` → `:8105/paie` |
| EasyRH | `http://<serveur>:8105` |
| EasyBI | `http://<serveur>:8106` |

Le même compte administrateur (e-mail + mot de passe demandés une fois) est créé dans les six
logiciels (EasyRH & Paie avec le barème légal tunisien et la grille A / 1 de départ, à faire valider par le comptable).
Sur un serveur déjà installé, relancer `./install.sh` suffit pour ajouter les logiciels manquants : les
secrets manquants sont ajoutés à `.env` sans toucher aux existants, les bases (`easyrh`,
`easyagri`, `easycompta`, `easybi`) sont créées, puis les logiciels sont mis en service.

Pour que les lots de récolte entrent dans EasyStock, chaque serre doit livrer un **dépôt** et un
**article** connus d'EasyStock (code de dépôt et sku déclarés dans EasyAgri). Sinon l'événement reste en
échec : créer le dépôt ou l'article, puis relancer (`POST /api/v1/suite/retry` d'EasyStock). Renseigner `COMPANY_CNSS` et `COMPANY_TAX_ID`
dans `infra/.env` pour qu'ils figurent sur les bulletins de paie.
L'administrateur invite les utilisateurs (Paramètres → Utilisateurs) ; l'inscription libre est fermée.

## Pointeuses ZKTeco

1. Brancher la pointeuse sur le réseau de l'entreprise (Menu → Communication → Ethernet), avec une adresse fixe si possible.
2. Menu → Communication → **Serveur cloud** (ou *Paramètres ADMS*) : adresse = IP du serveur
   (ex. `192.168.1.10`), port **8107**, nom de domaine désactivé, proxy désactivé. Redémarrer.
3. Dans EasyRH & Paie → **Pointeuses** : l'appareil apparaît « en attente » en moins d'une minute → **Autoriser**.
   Il envoie alors tout ce qu'il a en mémoire, puis chaque passage en quelques secondes.
4. Vérifier l'heure de la pointeuse (Menu → Système → Date/heure) : c'est elle qui fait foi.

Le port 8107 ne répond qu'aux adresses privées (réseau local) : **ne jamais le rediriger sur la box
Internet**. Pour un site distant sans liaison, utiliser l'import du fichier `attlog.dat` de la clé USB.

## Application mobile EasyStock (Android)

Construire l'APK avec l'adresse du serveur : `EXPO_PUBLIC_API_URL=http://<serveur>:8101/api/v1`
(voir `docs/easystock/MOBILE.md`). Les comptages et ajustements fonctionnent hors ligne et se
synchronisent au retour du Wi-Fi.

## Mises à jour

```bash
cd /opt/easy-suite && git pull && cd infra && sudo ./install.sh
```
Les migrations de base sont appliquées automatiquement au démarrage (en avant uniquement).
Faire une sauvegarde manuelle avant : `docker compose run --rm backup /scripts/backup.sh now`.

## Sauvegardes et restauration

- Automatique chaque nuit (`BACKUP_HOUR`, 1 h par défaut) : `infra/backups/AAAA-MM-JJ/<base>.dump`, 14 jours.
- **Copier `infra/backups` hors du serveur** chaque semaine au minimum.
- Restaurer une base :
  ```bash
  docker compose stop stock-api
  docker compose run --rm backup /scripts/restore.sh 2026-12-17 easystock
  docker compose start stock-api
  ```
- Exercice trimestriel (dossier, page 17, T07) : restaurer sur une machine isolée, chronométrer,
  retrouver un lot et un mouvement connus.

## HTTPS sur le réseau local (recommandé)

Dans `infra/gateway/Caddyfile`, remplacer `:80` par `https://<serveur>` et ajouter `tls internal`
dans chaque bloc, puis installer le certificat racine (`docker compose exec gateway cat
/data/caddy/pki/authorities/local/root.crt`) sur les postes et téléphones. Passer `COOKIE_SECURE=true`.

## Supervision quotidienne

| Vérifier | Comment |
|---|---|
| Liaison entre logiciels | voyant du portail ; détail : `GET /v1/status` du hub (voir INTEGRATION.md) |
| Événements EasyStock en attente / refusés | `GET /api/v1/suite/status` (administrateur) |
| Événements EasyRH en attente / refusés | EasyRH → « Comptes et liaison » (administrateur RH) |
| Journées reçues d'EasyAgri, paies envoyées à EasyCompta | EasyRH & Paie → « Comptes et liaison » (administrateur) |
| Lots reçus de EasyAgri, échecs | EasyStock : `GET /api/v1/suite/status` (champ `inbox`) |
| Pièces en anomalie | EasyCompta → « Anomalies » |
| Documents rejetés, fraîcheur des données | EasyBI → « Sources » |
| Dernière sauvegarde | `cat infra/backups/derniere-sauvegarde.txt` |
| Journaux | `docker compose logs --since 1h stock-api hub` |
