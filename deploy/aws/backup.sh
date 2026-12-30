#!/bin/sh
# Cópia diária do banco para o S3 (São Paulo). Instalado no cron por instalar.sh.
# Os arquivos já ficam no S3 com versionamento; o disco inteiro tem snapshot diário no AWS Backup.
set -e
cd "$(dirname "$0")"
. ./.env
mkdir -p backups
arq="backups/banco-$(date -u +%Y%m%d-%H%M).sql.gz"
docker compose exec -T db pg_dumpall -U supabase_admin --clean --if-exists < /dev/null | gzip -9 > "$arq"
aws s3 cp --only-show-errors --sse AES256 "$arq" "s3://$S3_BUCKET/backups-banco/$(basename "$arq")"
# Mantém só os 7 mais recentes no disco; no S3 a regra de ciclo de vida apaga depois de 35 dias.
ls -1t backups/banco-*.sql.gz | tail -n +8 | xargs -r rm -f
echo "Backup enviado: $(basename "$arq")"
