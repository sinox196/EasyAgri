# Lecture seule d'une pointeuse ZKTeco

`zk_lecture.py` lit la pointeuse par le réseau local (port 4370, protocole SDK ZKTeco),
**sans rien y modifier** : pas d'effacement, pas de changement d'utilisateurs, d'empreintes, d'heure
ni de réglages. Les commandes d'écriture de la bibliothèque `pyzk` sont bloquées dans l'outil.
Pratique pour brancher EasyRH & Paie sans toucher aux réglages de la pointeuse (autre solution :
envoi en direct par le « Serveur cloud / ADMS », voir `docs/DEPLOIEMENT_LOCAL.md`).

À lancer sur un PC du même réseau que la pointeuse (Python 3.8 ou plus) :

```bash
pip install pyzk==0.9
```

```bash
python zk_lecture.py chercher 192.168.1.0/24
```

```bash
python zk_lecture.py info 192.168.1.201
```

```bash
python zk_lecture.py exporter 192.168.1.201 -o pointages.txt --depuis 2026-12-01
```

Le fichier `pointages.txt` s'importe dans EasyRH & Paie → Pointeuses → « Fichier de la clé USB »
(vérifier, puis importer ; les passages déjà reçus sont ignorés). Ou directement :

```bash
python zk_lecture.py envoyer 192.168.1.201 --serveur http://192.168.1.10:8105 --email rh@zina-fresh.tn
```

- Les passages des salariés sont des données personnelles : les envoyer seulement au serveur
  EasyRH & Paie de l'entreprise, jamais au site de test.
- Le compte utilisé doit avoir le droit « pointage.manage » (administrateur RH ou gestionnaire RH).
- Si la pointeuse a une « clé de communication » (Menu → Communication → Connexion PC), la passer
  avec `--mot-de-passe-pointeuse`. Anciens modèles sans TCP : `--udp`.
- Pour un envoi automatique, planifier `envoyer --depuis <début du mois>` toutes les 15 minutes
  (Planificateur de tâches Windows ou cron), avec le mot de passe dans `EASYRH_MOT_DE_PASSE`.
