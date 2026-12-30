# NEXO Gov em servidor próprio (Oracle Cloud São Paulo; AWS como alternativa)

Instalação completa do sistema numa única máquina, sem Cloudflare, Supabase Cloud nem Resend.
Motivo: o requisito documental 003 do PREVINA pede ISO 27001, 27017, 27018 e 9001 de todos os
serviços "efetivamente utilizados". A Oracle Cloud tem as quatro
(https://blogs.oracle.com/cloud-infrastructure/oracle-clouds-latest-iso-and-hds-program-certificates-are-here-with-expanded-services-and-data-regions);
os certificados se baixam no console (Governança > Conformidade). Conferir lá se a região São Paulo
(sa-saopaulo-1) e os serviços Compute, Block Volume, Object Storage e Email Delivery estão no escopo.

| Peça | Oracle Cloud (plano Sempre Grátis) |
|---|---|
| Sistema (Next.js) + Supabase instalado por nós (Postgres 17, login com 2FA, API, arquivos) | 1 instância Ampere A1 (2 OCPU, 12 GB, ARM) com disco de 100 GB criptografado |
| Cópia diária do banco e dos arquivos | Object Storage (até 20 GB grátis), pela API compatível com S3 |
| E-mails (login, ofícios, lembretes) com TLS, SPF e DKIM | Email Delivery (3.000 e-mails/mês grátis), por SMTP |

Tudo em São Paulo. Fora da Oracle ficam só o DNS (Cloudflare, apenas resolve o nome, com o proxy
desligado), o certificado TLS gratuito (Let's Encrypt, emitido pelo Caddy na própria máquina) e o código no GitHub.
O Turnstile (Cloudflare) não é usado: o antirrobô fica no campo-isca e no limite de tentativas.

Custo: zero dentro dos limites do Sempre Grátis (https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm).

## Arquivos desta pasta

- `docker-compose.yml`: todos os serviços. `Caddyfile`: TLS e rotas. `modelos-email/`: e-mails do login em português.
- `correio/`: relé que recebe o e-mail do sistema pela rede interna e entrega por SMTP com TLS obrigatório.
- `instalar.sh`: prepara a máquina (abre 80/443 no firewall da imagem da Oracle) e sobe tudo. `atualizar.sh`: traz a versão nova.
- `gerar-env.sh`: cria o `.env` com senhas e chaves novas (fica só na máquina, nunca no Git nem no chat).
- `aplicar-migracoes.sh`: aplica as `supabase/migrations` que faltam.
- `migrar-do-supabase.sh` + `copiar-arquivos.mjs`: copia banco, usuários (com senha e 2FA) e arquivos do Supabase antigo.
- `backup.sh`: cópia diária do banco e dos arquivos (cron às 3h de Brasília).
- `politica-iam.json`: só para a variante AWS.

## Passo a passo na Oracle Cloud (região inicial Brazil East, São Paulo)

1. **Rede.** Menu > Rede > Redes virtuais na nuvem > Iniciar Assistente de VCN > "Criar VCN com conectividade
   com a Internet". Nome `previna-vcn`. Depois, na VCN > Listas de segurança > Default Security List >
   Adicionar regras de entrada: origem `0.0.0.0/0`, TCP, porta de destino `80`; repita para `443`.
2. **Servidor.** Menu > Computação > Instâncias > Criar instância. Nome `previna-app`. Imagem: Canonical Ubuntu 24.04.
   Forma: Ampere `VM.Standard.A1.Flex` com 2 OCPU e 12 GB. Rede: `previna-vcn`, sub-rede pública, atribuir IPv4
   público. Chaves SSH: "Gerar um par de chaves para mim" > **Salvar chave privada** (guarde o arquivo).
   Volume de inicialização: tamanho personalizado 100 GB. Se der "Out of capacity", tente de novo mais tarde.
3. **DNS no Cloudflare.** Registros A `previna` e `previna-api` apontando para o IP público
   da instância, com proxy desligado (nuvem cinza).
4. **Entrar no servidor.** No console da Oracle, ícone do Cloud Shell (>_) no alto. No menu do Cloud Shell,
   Fazer upload > a chave privada. Depois:
   ```sh
   chmod 600 ssh-key-*.key
   ssh -i ssh-key-*.key ubuntu@IP_PUBLICO
   ```
5. **Instalar.**
   ```sh
   curl -fsSL https://raw.githubusercontent.com/andretristao/base-nexo-gov./main/deploy/servidor/instalar.sh | sh
   ```
   Tecle Enter para aceitar os valores sugeridos (ou digite os endereços escolhidos no passo 3).
6. **E-mail.** Menu > Serviços ao desenvolvedor > Email Delivery: Domínios de e-mail > Criar
   `gov.nexoprojetosdesign.com.br` > Adicionar DKIM > crie no Cloudflare o CNAME mostrado e o TXT de SPF que
   a página indicar (nuvem cinza). Remetentes aprovados > Criar `nao-responda@gov.nexoprojetosdesign.com.br`.
   Seu perfil (canto superior direito) > Credenciais SMTP > Gerar. No servidor:
   `cd /opt/nexo-gov/deploy/servidor && nano .env`, preencha `SMTP_USUARIO` e `SMTP_SENHA`, salve
   (Ctrl+O, Enter, Ctrl+X) e rode `sudo docker compose up -d auth correio`.
7. **Dados.** `sudo sh migrar-do-supabase.sh` copia órgãos, usuários (com senha e 2FA) e arquivos do Supabase
   atual. Pede a connection string (Supabase > Connect > Session pooler, com a senha do banco), a URL e a
   secret key do projeto antigo.
8. **Backup fora da máquina.** Menu > Armazenamento > Buckets > Criar `nexo-previna-backup` (privado).
   Seu perfil > Chaves secretas do cliente > Gerar. No `.env`: `BACKUP_BUCKET=nexo-previna-backup`,
   `BACKUP_ENDPOINT=https://NAMESPACE.compat.objectstorage.sa-saopaulo-1.oraclecloud.com` (o namespace aparece
   nos detalhes do bucket), `BACKUP_CHAVE_ID` e `BACKUP_CHAVE_SEGREDO`. Teste com `sudo sh backup.sh`.

## Variante AWS (sa-east-1)

O mesmo pacote roda numa EC2 Ubuntu 24.04 ARM (t4g.small, ~US$ 30/mês). Diferenças no `.env`:
`REGIAO=sa-east-1`, `EMAIL_PROVEDOR=ses` (API do SES com o papel IAM da máquina, ver `politica-iam.json`;
metadados IMDSv2 com limite de saltos 2), `SMTP_HOST=email-smtp.sa-east-1.amazonaws.com` com as credenciais
SMTP do SES, e, se quiser os arquivos no S3, `STORAGE_BACKEND=s3` e `S3_BUCKET`. O plano gratuito da AWS
prende a conta em Ohio (EUA); São Paulo exige o plano pago.

## Operação

- Estado: `cd /opt/nexo-gov/deploy/servidor && sudo docker compose ps`
- Logs do sistema: `sudo docker compose logs -f --tail 100 app` (e-mail: `... logs correio`)
- SQL: `sudo docker compose exec db psql -U postgres`
- Atualizar para a versão mais nova da `main`: `sudo sh atualizar.sh`
- Restaurar um backup do banco:
  `gunzip -c backups/banco-AAAAMMDD-HHMM.sql.gz | sudo docker compose exec -T db psql -U supabase_admin -d postgres`

## Teste local (sem nuvem)

Testado em Docker local com SMTP de teste: login, 2FA, upload, download e link assinado de arquivo, convite
em português com link `/auth/confirmar`, lembrete agendado saindo pela fila e pelo relé, assinatura SigV4 do SES
conferida com a biblioteca aws4, e a cópia completa do banco e dos arquivos com login e 2FA funcionando depois.
