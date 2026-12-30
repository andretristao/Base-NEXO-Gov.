# NEXO Gov na AWS São Paulo (sa-east-1)

Instalação completa do sistema numa conta AWS, sem Cloudflare, Supabase Cloud nem Resend.
Motivo: o requisito documental 003 do PREVINA pede ISO 27001, 27017, 27018 e 9001 de todos os
serviços "efetivamente utilizados". Todos os serviços abaixo estão no escopo das quatro normas
(https://aws.amazon.com/compliance/iso-certified/); os certificados se baixam no AWS Artifact.

| Peça | Serviço AWS | Onde |
|---|---|---|
| Sistema (Next.js) + Supabase instalado por nós (Postgres, login, API, arquivos) | EC2 t4g.small (ARM, 2 GB) + disco EBS gp3 30 GB criptografado | sa-east-1 |
| Arquivos (anexos, PDFs, imagens) e cópias diárias do banco | S3 com criptografia e versionamento | sa-east-1 |
| E-mails (login, ofícios, lembretes) com SPF, DKIM e DMARC | Amazon SES | sa-east-1 |
| Snapshot diário do disco, 35 dias | AWS Backup | sa-east-1 |

Fora da AWS ficam só o DNS (Cloudflare, apenas resolve o nome; o tráfego não passa por lá),
o certificado TLS gratuito (Let's Encrypt, emitido pelo Caddy na própria máquina) e o código no GitHub.
O Turnstile (Cloudflare) não é usado aqui: o antirrobô fica no campo-isca e no limite de tentativas.

## Custo estimado (preço sob demanda em sa-east-1, sem impostos)

| Item | US$/mês |
|---|---|
| EC2 t4g.small (US$ 0,0268/h) | 19,60 |
| Disco gp3 30 GB | ~4,60 |
| IP público fixo (US$ 0,005/h) | 3,65 |
| Snapshots do AWS Backup | ~1 a 2 |
| S3 (10 GB) + SES (até 10 mil e-mails) | ~1,50 |
| **Total** | **~30** |

Se precisar de mais fôlego, a t4g.medium (4 GB) leva o total para uns US$ 50. Durante os 6 meses do
plano gratuito, os créditos (US$ 100 a 200) cobrem a t4g.small.

## Arquivos desta pasta

- `docker-compose.yml`: todos os serviços. `Caddyfile`: TLS e rotas. `modelos-email/`: e-mails do login em português.
- `instalar.sh`: prepara a máquina e sobe tudo. `atualizar.sh`: traz a versão nova do GitHub.
- `gerar-env.sh`: cria o `.env` com senhas e chaves novas (fica só na máquina).
- `aplicar-migracoes.sh`: aplica `supabase/migrations` que faltam.
- `migrar-do-supabase.sh` + `copiar-arquivos.mjs`: copia banco, usuários (com 2FA) e arquivos do Supabase antigo.
- `backup.sh`: cópia diária do banco para o S3 (instalada no cron).
- `politica-iam.json`: permissões do papel da máquina (S3 do sistema e envio pelo SES).

## Passo a passo no console (região América do Sul, São Paulo)

1. **Bucket S3.** S3 > Criar bucket > nome `nexo-previna-arquivos` (se estiver em uso, acrescente um número e
   troque o nome em `politica-iam.json` e no `.env`). Deixe "Bloquear todo o acesso público" marcado,
   ative **Versionamento** e mantenha a criptografia SSE-S3. Depois, em Gerenciamento > Criar regra de ciclo
   de vida: prefixo `backups-banco/`, expirar versões atuais após 35 dias e versões anteriores após 35 dias.
2. **Papel da máquina.** IAM > Funções > Criar função > Serviço da AWS > EC2. Anexe a política gerenciada
   `AmazonSSMManagedInstanceCore` (acesso pelo navegador, sem porta 22). Nome `previna-ec2`. Depois, na função,
   Adicionar permissões > Criar política em linha > JSON > cole `politica-iam.json` > nome `previna-s3-ses`.
3. **SES.** Identidades > Criar identidade > Domínio `gov.nexoprojetosdesign.com.br`, DKIM fácil (RSA 2048),
   MAIL FROM personalizado `mail.gov.nexoprojetosdesign.com.br`. Crie no Cloudflare os 3 CNAME do DKIM,
   o MX e o TXT do MAIL FROM, todos com proxy desligado (nuvem cinza). Depois: Configurações SMTP >
   Criar credenciais SMTP (guarde usuário e senha no gerenciador de senhas) e Painel da conta >
   Solicitar acesso de produção (Transacional). Enquanto estiver no sandbox, só chegam e-mails para
   endereços verificados em Identidades.
4. **Máquina.** EC2 > Executar instância: nome `previna-app`; Ubuntu Server 24.04 LTS **64 bits (Arm)**;
   tipo `t4g.small`; par de chaves: prosseguir sem; rede: permitir HTTP e HTTPS da internet e
   **desmarcar SSH**; armazenamento 30 GiB gp3 com **Criptografado**. Em Detalhes avançados: perfil de
   instância `previna-ec2`, metadados **somente V2** e **limite de saltos 2** (os contêineres precisam disso
   para usar o papel).
5. **IP fixo.** EC2 > IPs elásticos > Alocar > Associar à instância `previna-app`.
6. **DNS no Cloudflare.** Registros A `previna-aws` e `previna-api` apontando para o IP elástico, com
   proxy desligado (nuvem cinza).
7. **Instalar.** EC2 > instância > Conectar > Session Manager > Conectar. No terminal:
   ```sh
   sudo su - ubuntu
   curl -fsSL https://raw.githubusercontent.com/andretristao/base-nexo-gov./main/deploy/aws/instalar.sh | sh
   ```
   Tecle Enter para aceitar os endereços sugeridos e informe o nome do bucket.
8. **SMTP.** `cd /opt/nexo-gov/deploy/aws && nano .env`, preencha `SES_SMTP_USUARIO` e `SES_SMTP_SENHA`,
   salve (Ctrl+O, Enter, Ctrl+X) e rode `sudo docker compose up -d auth`.
9. **Dados.** `sudo sh migrar-do-supabase.sh` copia órgãos, usuários (com senha e 2FA) e arquivos do
   Supabase atual. Ele pede a connection string (Supabase > Connect > Session pooler, com a senha do banco),
   a URL e a secret key do projeto antigo.
10. **Backup do disco.** AWS Backup > Planos de backup > Criar > modelo "Daily-35day-Retention" >
    Atribuir recursos > tipo EC2 > instância `previna-app`.
11. **Alerta de custo.** Faturamento > Orçamentos > Criar orçamento > modelo de gasto mensal, US$ 40.

## Operação

- Estado: `cd /opt/nexo-gov/deploy/aws && sudo docker compose ps`
- Logs do sistema: `sudo docker compose logs -f --tail 100 app`
- SQL: `sudo docker compose exec db psql -U postgres`
- Atualizar para a versão mais nova da `main`: `sudo sh atualizar.sh`
- Restaurar um backup do banco: baixe de `s3://<bucket>/backups-banco/` e rode
  `gunzip -c banco-AAAAMMDD-HHMM.sql.gz | sudo docker compose exec -T db psql -U supabase_admin -d postgres`

## Teste local (sem AWS)

Com `STORAGE_BACKEND=file` no `.env` e endereços próprios, o pacote sobe em qualquer Docker. Foi testado assim:
login, 2FA, upload e download de arquivo, link assinado, convite em português, envio da fila de lembretes
(SES simulado, assinatura SigV4 conferida com a biblioteca aws4) e a cópia completa do banco e dos arquivos.
