#!/bin/sh
# Aplica no banco desta máquina as migrações do repositório que ainda não foram aplicadas
# (supabase/migrations/*.sql, em ordem). Cada arquivo roda numa transação; se um falhar, para ali.
# Uso: sh aplicar-migracoes.sh
set -e
cd "$(dirname "$0")"
psql_db() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres "$@"; }
psql_db -c "create table if not exists public.nexo_migracoes (versao text primary key, aplicada_em timestamptz not null default now()); revoke all on public.nexo_migracoes from anon, authenticated;" >/dev/null
aplicadas=$(psql_db -At -c "select versao from public.nexo_migracoes")
n=0
for f in ../../supabase/migrations/*.sql; do
  v=$(basename "$f" .sql)
  if printf '%s\n' "$aplicadas" | grep -qx "$v"; then continue; fi
  echo "Aplicando $v"
  { cat "$f"; printf '\ninsert into public.nexo_migracoes (versao) values (%s);\n' "'$v'"; } | psql_db -1 -f - >/dev/null
  n=$((n + 1))
done
# O PostgREST relê o esquema para enxergar tabelas e funções novas.
psql_db -c "notify pgrst, 'reload schema'" >/dev/null
echo "Migrações aplicadas agora: $n"
