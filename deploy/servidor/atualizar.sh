#!/bin/sh
# Traz a versão nova do GitHub, remonta o sistema e aplica as migrações novas.
# Uso: cd /opt/nexo-gov/deploy/servidor && sudo sh atualizar.sh
set -e
cd "$(dirname "$0")"
git -C ../.. pull -q --ff-only
docker compose up -d --build
sh aplicar-migracoes.sh
docker image prune -f >/dev/null
echo "Atualizado para $(git -C ../.. log -1 --format='%h %s')"
