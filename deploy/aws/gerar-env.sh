#!/bin/sh
# Gera o arquivo .env com senhas e chaves novas, e pergunta os endereços e o bucket.
# Uso: sh gerar-env.sh            (pergunta tudo)
#      APP_DOMINIO=... API_DOMINIO=... EMAIL_ENDERECO=... S3_BUCKET=... sh gerar-env.sh   (sem perguntas)
# As senhas do SMTP do SES ficam para depois: edite o .env (nano .env) quando tiver.
set -e
cd "$(dirname "$0")"
if [ -f .env ] && [ "$1" != "--sobrescrever" ]; then
  echo "Já existe um .env aqui. Para gerar outro (e perder as chaves atuais), rode: sh gerar-env.sh --sobrescrever" >&2
  exit 1
fi
command -v openssl >/dev/null || { echo "Falta o openssl." >&2; exit 1; }

pergunta() { # variável, texto, padrão
  eval "atual=\${$1:-}"
  if [ -z "$atual" ]; then
    printf '%s [%s]: ' "$2" "$3"; read -r atual || true
    [ -n "$atual" ] || atual="$3"
  fi
  eval "$1=\$atual"
}
pergunta APP_DOMINIO "Endereço do sistema" "previna-aws.nexoprojetosdesign.com.br"
pergunta API_DOMINIO "Endereço da API" "previna-api.nexoprojetosdesign.com.br"
pergunta EMAIL_ENDERECO "Remetente dos e-mails" "nao-responda@gov.nexoprojetosdesign.com.br"
pergunta EMAIL_NOME "Nome do remetente" "PREVINA"
pergunta S3_BUCKET "Bucket S3 dos arquivos" "nexo-previna-arquivos"

b64url() { openssl enc -base64 -A | tr '+/' '-_' | tr -d '='; }
jwt_secret=$(openssl rand -hex 32)
cab=$(printf '%s' '{"alg":"HS256","typ":"JWT"}' | b64url)
iat=$(date +%s); exp=$((iat + 10 * 365 * 86400))
token() {
  corpo=$(printf '%s' "{\"role\":\"$1\",\"iss\":\"supabase\",\"iat\":$iat,\"exp\":$exp}" | b64url)
  ass=$(printf '%s' "$cab.$corpo" | openssl dgst -binary -sha256 -hmac "$jwt_secret" | b64url)
  printf '%s' "$cab.$corpo.$ass"
}

umask 077
cat > .env <<FIM
# Gerado em $(date -u +%Y-%m-%dT%H:%MZ). NÃO copie este arquivo para o chat nem para o Git.
APP_DOMINIO=$APP_DOMINIO
API_DOMINIO=$API_DOMINIO
AWS_REGIAO=sa-east-1
S3_BUCKET=$S3_BUCKET
STORAGE_BACKEND=s3

POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$jwt_secret
JWT_EXPIRY=3600
ANON_KEY=$(token anon)
SERVICE_ROLE_KEY=$(token service_role)
TAREFAS_SEGREDO=$(openssl rand -hex 24)

EMAIL_ENDERECO=$EMAIL_ENDERECO
EMAIL_NOME=$EMAIL_NOME
# Credenciais SMTP do SES (console do SES > Configurações SMTP > Criar credenciais SMTP)
SES_SMTP_USUARIO=
SES_SMTP_SENHA=
# Conjunto de configuração do SES (monitoramento de entregas), opcional
SES_CONFIGURACAO=

SUPORTE_EMAIL=
SUPORTE_WHATSAPP=
SUPORTE_TELEFONE=
ARMAZENAMENTO_CAPACIDADE_GB=30
SAFEID_CLIENT_ID=
SAFEID_CLIENT_SECRET=
FIM
echo "Pronto: .env criado (só o dono da máquina lê). Falta preencher SES_SMTP_USUARIO e SES_SMTP_SENHA."
