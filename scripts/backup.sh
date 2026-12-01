#!/bin/sh
# Sauvegarde de la base automaths (garde les 30 dernières). À lancer depuis le dossier du projet.
set -e
COMPOSE=${COMPOSE:-docker compose}
mkdir -p backups
F="backups/automaths-$(date +%Y%m%d-%H%M%S).sqlite"
C="backups/commun-$(date +%Y%m%d-%H%M%S).sqlite"
$COMPOSE exec -T app node --disable-warning=ExperimentalWarning -e "new (require('node:sqlite').DatabaseSync)('/data/automaths.sqlite').exec(\"VACUUM INTO '/data/backup.tmp'\"); new (require('node:sqlite').DatabaseSync)('/commun/commun.sqlite').exec(\"VACUUM INTO '/data/commun.tmp'\")"
mv data/backup.tmp "$F"
mv data/commun.tmp "$C"
ls -1t backups/automaths-*.sqlite | tail -n +31 | xargs -r rm --
ls -1t backups/commun-*.sqlite | tail -n +31 | xargs -r rm --
echo "Sauvegarde : $F et $C"
