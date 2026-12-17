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
2. construit et démarre PostgreSQL, Redis, EasyHub, EasyStock (API, web, prévision), EasyRH (API, web), EasyPaie (API, web), la passerelle et les sauvegardes ;
3. crée la société **Zina Fresh** (`zina-fresh`), ses dépôts (MAG-INT, MAG-EMB, STATION, FROID),
   un catalogue de départ sans prix, et le compte administrateur demandé.

Ensuite, depuis n'importe quel poste du réseau : `http://<serveur>` (portail) → **EasyStock** (:8101), **EasyPaie** (:8104) ou **EasyRH** (:8105).

Le même compte administrateur (e-mail + mot de passe demandés une fois) est créé dans EasyStock,
EasyRH et EasyPaie (avec le barème légal tunisien de départ, à faire valider par le comptable).
Sur un serveur déjà installé, relancer `./install.sh` suffit pour ajouter EasyRH ou EasyPaie : les
secrets manquants sont ajoutés à `.env` sans toucher aux existants, les bases `easyrh` / `easypaie`
sont créées, puis les logiciels sont mis en service. Renseigner `COMPANY_CNSS` et `COMPANY_TAX_ID`
dans `infra/.env` pour qu'ils figurent sur les bulletins de paie.
L'administrateur invite les utilisateurs (Paramètres → Utilisateurs) ; l'inscription libre est fermée.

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
| Salariés reçus, paies envoyées à EasyCompta | EasyPaie → « Comptes et liaison » (administrateur paie) |
| Dernière sauvegarde | `cat infra/backups/derniere-sauvegarde.txt` |
| Journaux | `docker compose logs --since 1h stock-api hub` |
