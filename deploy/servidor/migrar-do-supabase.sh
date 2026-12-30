#!/bin/sh
# Copia os dados do Supabase contratado (Cloudflare/gov.) para o banco desta máquina.
# Use num banco recém-criado: depois de aplicar-migracoes.sh e ANTES de rodar os SQL do órgão.
# Tudo o que houver nas tabelas do sistema e nos usuários daqui é APAGADO e substituído.
#
# Uso: sh migrar-do-supabase.sh
# Ele pede a "connection string" do Supabase antigo (Project Settings > Database > Connect >
# Session pooler, com a senha do banco). A senha não fica gravada em lugar nenhum.
set -e
cd "$(dirname "$0")"
printf 'Cole a connection string do Supabase antigo (Session pooler) e tecle Enter: '
stty -echo 2>/dev/null || true; read -r ORIGEM; stty echo 2>/dev/null || true; echo
[ -n "$ORIGEM" ] || { echo "Nada colado." >&2; exit 1; }
. ./.env
printf 'URL do Supabase antigo (ex.: https://xxxx.supabase.co): '; read -r URL_ORIGEM
printf 'Secret key do Supabase antigo (sb_secret_...; não aparece na tela): '
stty -echo 2>/dev/null || true; read -r CHAVE_ORIGEM; stty echo 2>/dev/null || true; echo
printf 'Isto APAGA os dados deste servidor e copia os do Supabase antigo. Digite SIM para continuar: '
read -r ok; [ "$ok" = "SIM" ] || { echo "Cancelado."; exit 1; }

mkdir -p backups
arq="backups/origem-$(date -u +%Y%m%d-%H%M).sql"
echo "1/3 Lendo os dados do Supabase antigo..."
docker compose exec -T -e ORIGEM="$ORIGEM" db sh -c 'pg_dump "$ORIGEM" --data-only --no-owner --no-privileges \
  --schema=public --schema=auth --exclude-table=public.nexo_migracoes \
  --exclude-table=auth.schema_migrations --exclude-table=auth.instances' < /dev/null > "$arq"
echo "   $(wc -c < "$arq") bytes em $arq"

echo "2/3 Limpando este banco e gravando os dados..."
{
  echo "set session_replication_role = replica;"
  echo "do \$\$ declare t record; begin"
  echo "  for t in select format('%I.%I', schemaname, tablename) n from pg_tables"
  echo "    where (schemaname = 'public' and tablename <> 'nexo_migracoes') or (schemaname = 'auth' and tablename not in ('schema_migrations', 'instances'))"
  echo "  loop execute 'truncate ' || t.n || ' cascade'; end loop; end \$\$;"
  cat "$arq"
} | docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U supabase_admin -d postgres -1 -f - >/dev/null
docker compose exec -T db psql -q -U postgres -d postgres -c "notify pgrst, 'reload schema'" < /dev/null >/dev/null

echo "3/3 Copiando os arquivos (anexos, PDFs, imagens)..."
docker run --rm --network nexo-gov_default -v "$PWD/copiar-arquivos.mjs:/copiar.mjs:ro" \
  -e URL_ORIGEM="$URL_ORIGEM" -e CHAVE_ORIGEM="$CHAVE_ORIGEM" -e CHAVE_DESTINO="$SERVICE_ROLE_KEY" \
  node:22-bookworm-slim node /copiar.mjs < /dev/null
echo "Pronto. Confira entrando no sistema; o arquivo $arq pode ser apagado depois."
