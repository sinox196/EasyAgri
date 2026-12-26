#!/usr/bin/env python3
"""
Lecture seule d'une pointeuse ZKTeco (protocole SDK, port 4370) pour EasyRH & Paie.

Rien n'est jamais écrit sur la pointeuse : ni effacement, ni modification des utilisateurs,
des empreintes, de l'heure ou des réglages. Toute commande d'écriture de la bibliothèque est
bloquée avant de partir (voir LECTURE_SEULE plus bas).

  python zk_lecture.py chercher 192.168.1.0/24          trouver les pointeuses du réseau
  python zk_lecture.py info 192.168.1.201               n° de série, modèle, nombre de passages
  python zk_lecture.py exporter 192.168.1.201 -o pointages.txt [--depuis 2026-12-01]
  python zk_lecture.py envoyer 192.168.1.201 --serveur http://192.168.1.10:8105 --email rh@...

« exporter » écrit un fichier que la page EasyRH & Paie → Pointeuses → « Fichier de la clé USB »
sait lire. « envoyer » fait la même chose directement (vérification puis import).
Dépendance : pip install pyzk==0.9
"""
from __future__ import annotations

import argparse
import datetime as dt
import getpass
import ipaddress
import json
import os
import socket
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

try:
    from zk import ZK
except ImportError:  # pragma: no cover
    sys.exit("Installez d'abord la bibliothèque : pip install pyzk==0.9")

# Commandes de la bibliothèque qui modifient la pointeuse : interdites ici.
LECTURE_SEULE = (
    "set_user", "delete_user", "save_user_template", "delete_user_template", "clear_data",
    "clear_attendance", "set_time", "restart", "poweroff", "enable_device", "disable_device",
    "unlock", "enroll_user", "refresh_data", "test_voice", "cancel_capture", "reg_event",
    "set_sdk_build_1", "live_capture", "_clear_error",
)


class ZKLectureSeule(ZK):
    pass


def _interdit(nom):
    def f(*_a, **_k):
        raise RuntimeError(f"« {nom} » modifierait la pointeuse : commande bloquée (outil en lecture seule).")
    return f


for _nom in LECTURE_SEULE:
    setattr(ZKLectureSeule, _nom, _interdit(_nom))


def ouvrir(ip: str, port: int, mot_de_passe: int, udp: bool):
    zk = ZKLectureSeule(ip, port=port, timeout=20, password=mot_de_passe, force_udp=udp, ommit_ping=True)
    return zk.connect()


def chercher(reseau: str, port: int) -> None:
    hotes = list(ipaddress.ip_network(reseau, strict=False).hosts())
    if len(hotes) > 1024:
        sys.exit("Réseau trop grand : donnez un /24 (ex. 192.168.1.0/24).")

    def essai(h):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(0.6)
        try:
            return str(h) if s.connect_ex((str(h), port)) == 0 else None
        finally:
            s.close()

    with ThreadPoolExecutor(64) as ex:
        trouves = [h for h in ex.map(essai, hotes) if h]
    if not trouves:
        print(f"Aucun appareil ne répond sur le port {port} dans {reseau}.")
        print("Vérifiez l'adresse IP de la pointeuse : Menu → Communication → Ethernet.")
    for h in trouves:
        print(f"Port {port} ouvert : {h}   →  python zk_lecture.py info {h}")


def info(c) -> dict:
    c.read_sizes()
    d = {
        "numero_serie": c.get_serialnumber(),
        "nom": c.get_device_name(),
        "plateforme": c.get_platform(),
        "firmware": c.get_firmware_version(),
        "utilisateurs": c.users,
        "passages_en_memoire": c.records,
        "heure_pointeuse": str(c.get_time()),
        "heure_pc": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    return d


def lire_passages(c, depuis: str | None):
    rows = []
    for a in c.get_attendance():
        t = a.timestamp
        if depuis and t.strftime("%Y-%m-%d") < depuis:
            continue
        rows.append((str(a.user_id).strip(), t.strftime("%Y-%m-%d %H:%M:%S"), int(a.status or 0), int(a.punch or 0)))
    rows.sort(key=lambda r: (r[1], r[0]))
    return rows


def texte(rows) -> str:
    # Même format que le fichier attlog.dat de la clé USB : numéro, date heure, état, vérification.
    return "".join(f"{p}\t{t}\t{s}\t{v}\n" for p, t, s, v in rows)


def _requete(url, data=None, headers=None, methode="POST"):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=methode)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        corps = e.read().decode("utf-8", "replace")
        sys.exit(f"EasyRH & Paie a refusé ({e.code}) : {corps[:300]}")


def envoyer(rows, serveur: str, email: str, nom: str) -> None:
    base = serveur.rstrip("/") + "/api/v1"
    mdp = os.environ.get("EASYRH_MOT_DE_PASSE") or getpass.getpass(f"Mot de passe EasyRH & Paie pour {email} : ")
    jeton = _requete(f"{base}/auth/login", json.dumps({"email": email, "password": mdp}).encode(), {"Content-Type": "application/json"})["accessToken"]
    h = {"Authorization": f"Bearer {jeton}", "Content-Type": "application/octet-stream", "X-File-Name": urllib.parse.quote(nom)}
    corps = texte(rows).encode("utf-8")
    v = _requete(f"{base}/pointage/fichier/verifier", corps, h)
    print(f"Vérification : {v['lines']} passage(s) du {v['from']} au {v['to']}, {v['employees']} salarié(s) reconnu(s).")
    if v["unknownPins"]:
        print(f"Numéros sans salarié dans EasyRH & Paie : {', '.join(v['unknownPins'][:40])}")
    if not v["lines"]:
        sys.exit("Rien à importer.")
    r = _requete(f"{base}/pointage/fichier/importer", corps, h)
    print(f"Import : {r['stored']} nouveau(x) passage(s), {r['duplicates']} déjà reçu(s).")


def main() -> None:
    ap = argparse.ArgumentParser(description="Lecture seule d'une pointeuse ZKTeco pour EasyRH & Paie.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("chercher", help="trouver les pointeuses du réseau local")
    s.add_argument("reseau", help="ex. 192.168.1.0/24")
    for nom in ("info", "exporter", "envoyer"):
        p = sub.add_parser(nom)
        p.add_argument("ip")
        p.add_argument("--mot-de-passe-pointeuse", type=int, default=0, help="« clé de communication » de la pointeuse, 0 par défaut")
        p.add_argument("--udp", action="store_true", help="anciens modèles qui ne répondent qu'en UDP")
        if nom != "info":
            p.add_argument("--depuis", help="AAAA-MM-JJ : seulement les passages à partir de ce jour")
        if nom == "exporter":
            p.add_argument("-o", "--sortie", default="pointages.txt")
        if nom == "envoyer":
            p.add_argument("--serveur", required=True, help="adresse d'EasyRH & Paie, ex. http://192.168.1.10:8105")
            p.add_argument("--email", required=True)
    ap.add_argument("--port", type=int, default=4370)
    a = ap.parse_args()

    if a.cmd == "chercher":
        return chercher(a.reseau, a.port)
    if getattr(a, "depuis", None):
        dt.date.fromisoformat(a.depuis)  # date invalide : arrêt avant toute connexion
    c = ouvrir(a.ip, a.port, a.mot_de_passe_pointeuse, a.udp)
    try:
        if a.cmd == "info":
            for k, v in info(c).items():
                print(f"{k:22} {v}")
            return
        rows = lire_passages(c, a.depuis)
    finally:
        c.disconnect()
    print(f"{len(rows)} passage(s) lu(s) sur la pointeuse (rien n'y a été modifié).")
    if a.cmd == "exporter":
        with open(a.sortie, "w", encoding="utf-8", newline="\n") as f:
            f.write(texte(rows))
        print(f"Fichier écrit : {a.sortie} → EasyRH & Paie → Pointeuses → Fichier de la clé USB.")
    else:
        envoyer(rows, a.serveur, a.email, f"pointeuse-{a.ip}-{dt.date.today()}.txt")


if __name__ == "__main__":
    main()
