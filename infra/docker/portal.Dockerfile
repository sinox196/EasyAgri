# syntax=docker/dockerfile:1.7
# Portail Easy Suite pour l'essai en ligne (Railway). Sur le serveur local, la passerelle
# (infra/gateway) sert le même dossier platform/portal.
#   docker build -f infra/docker/portal.Dockerfile -t easy/portal .
FROM caddy:2-alpine
COPY infra/railway/portal.Caddyfile /etc/caddy/Caddyfile
COPY platform/portal /srv/portal
EXPOSE 8080
