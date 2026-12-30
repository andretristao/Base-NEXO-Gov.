#!/bin/sh
# Gera o arquivo .env com senhas e chaves novas, e pergunta os endereços e o bucket.
# Uso: sh gerar-env.sh            (pergunta tudo)
#      APP_DOMINIO=... API_DOMINIO=... EMAIL_ENDERECO=... EMAIL_NOME=... SMTP_HOST=... sh gerar-env.sh   (sem perguntas)
# Usuário e senha do SMTP ficam para depois: edite o .env (nano .env) quando tiver.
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
pergunta APP_DOMINIO "Endereço do sistema" "previna.nexoprojetosdesign.com.br"
pergunta API_DOMINIO "Endereço da API" "previna-api.nexoprojetosdesign.com.br"
pergunta EMAIL_ENDERECO "Remetente dos e-mails" "nao-responda@gov.nexoprojetosdesign.com.br"
pergunta EMAIL_NOME "Nome do remetente" "PREVINA"
pergunta SMTP_HOST "Servidor SMTP" "smtp.email.sa-saopaulo-1.oci.oraclecloud.com"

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
# Oracle São Paulo: sa-saopaulo-1; AWS São Paulo: sa-east-1
REGIAO=sa-saopaulo-1
# Arquivos: file = disco desta máquina. Para S3: STORAGE_BACKEND=s3 e S3_BUCKET (na AWS, o papel IAM basta).
STORAGE_BACKEND=file
S3_BUCKET=
S3_ENDPOINT=
S3_CHAVE_ID=
S3_CHAVE_SEGREDO=

POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$jwt_secret
JWT_EXPIRY=3600
ANON_KEY=$(token anon)
SERVICE_ROLE_KEY=$(token service_role)
TAREFAS_SEGREDO=$(openssl rand -hex 24)
RELE_SEGREDO=$(openssl rand -hex 24)

EMAIL_ENDERECO=$EMAIL_ENDERECO
EMAIL_NOME=$EMAIL_NOME
# E-mail: rele = SMTP abaixo (Oracle Email Delivery); ses = API do Amazon SES (AWS)
EMAIL_PROVEDOR=rele
SMTP_HOST=$SMTP_HOST
SMTP_PORT=587
# Oracle: Perfil > Credenciais SMTP > Gerar. AWS: SES > Configurações SMTP.
SMTP_USUARIO=
SMTP_SENHA=
SES_CONFIGURACAO=

# Cópia diária do banco para um bucket S3 compatível (Oracle Object Storage ou Amazon S3). Vazio = só no disco.
BACKUP_BUCKET=
BACKUP_ENDPOINT=
BACKUP_CHAVE_ID=
BACKUP_CHAVE_SEGREDO=

SUPORTE_EMAIL=
SUPORTE_WHATSAPP=
SUPORTE_TELEFONE=
ARMAZENAMENTO_CAPACIDADE_GB=30
SAFEID_CLIENT_ID=
SAFEID_CLIENT_SECRET=
FIM
echo "Pronto: .env criado (só o dono da máquina lê). Falta preencher SMTP_USUARIO e SMTP_SENHA (nano .env)."
