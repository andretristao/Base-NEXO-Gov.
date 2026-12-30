-- Fila de e-mails agendados para provedores que não agendam sozinhos (relé SMTP ou Amazon SES, no servidor próprio).
-- Só o servidor (service_role) lê e grava; usuários comuns não enxergam a tabela.
-- No Cloudflare com Resend a fila fica vazia: o Resend guarda os agendados.
create table public.email_fila (
  id uuid primary key default gen_random_uuid(),
  para text not null,
  assunto text not null,
  html text not null,
  texto text not null,
  responder_para text,
  enviar_em timestamptz not null,
  idempotencia text not null unique,
  enviado_em timestamptz,
  cancelado_em timestamptz,
  tentativas int not null default 0,
  erro text,
  mensagem_id text,
  criado_em timestamptz not null default now()
);

create index email_fila_pendentes_idx on public.email_fila (enviar_em)
  where enviado_em is null and cancelado_em is null;

alter table public.email_fila enable row level security;
revoke all on public.email_fila from anon, authenticated;
grant select, insert, update, delete on public.email_fila to service_role;
