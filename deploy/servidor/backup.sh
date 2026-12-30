#!/bin/sh
# Cópia diária do banco. Fica sempre no disco (7 mais recentes) e, se BACKUP_BUCKET estiver no .env,
# também vai para um bucket S3 compatível (Oracle Object Storage ou Amazon S3). Instalado no cron por instalar.sh.
set -e
cd "$(dirname "$0")"
. ./.env
mkdir -p backups
arq="backups/banco-$(date -u +%Y%m%d-%H%M).sql.gz"
docker compose exec -T db pg_dumpall -U supabase_admin --clean --if-exists < /dev/null | gzip -9 > "$arq"
chmod 600 "$arq"
if [ -n "${BACKUP_BUCKET:-}" ]; then
  AWS_ACCESS_KEY_ID="${BACKUP_CHAVE_ID:-}" AWS_SECRET_ACCESS_KEY="${BACKUP_CHAVE_SEGREDO:-}" AWS_DEFAULT_REGION="${REGIAO:-sa-east-1}" \
    aws s3 cp --only-show-errors ${BACKUP_ENDPOINT:+--endpoint-url "$BACKUP_ENDPOINT"} "$arq" "s3://$BACKUP_BUCKET/backups-banco/$(basename "$arq")"
  # Arquivos guardados no disco desta máquina (STORAGE_BACKEND=file): cópia incremental para o bucket.
  if [ "${STORAGE_BACKEND:-file}" = "file" ]; then
    pasta=$(docker volume inspect -f '{{ .Mountpoint }}' nexo-gov_storage-local)
    AWS_ACCESS_KEY_ID="${BACKUP_CHAVE_ID:-}" AWS_SECRET_ACCESS_KEY="${BACKUP_CHAVE_SEGREDO:-}" AWS_DEFAULT_REGION="${REGIAO:-sa-east-1}" \
      aws s3 sync --only-show-errors ${BACKUP_ENDPOINT:+--endpoint-url "$BACKUP_ENDPOINT"} "$pasta" "s3://$BACKUP_BUCKET/arquivos/"
  fi
fi
ls -1t backups/banco-*.sql.gz | tail -n +8 | xargs -r rm -f
echo "Backup feito: $(basename "$arq")"
