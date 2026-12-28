-- Complementares da POC PREVINA:
--   117: a lista "Meus protocolos" da Central mostra se há anexos e prazos sem abrir o protocolo;
--   129: alertas individuais de vencimento de prazo (forma do lembrete e dias de antecedência);
--   134: indicadores de satisfação a partir das avaliações dos usuários externos.

-- ---------------------------------------------------------------------------
-- 117: quantidade de anexos visíveis ao requerente na lista da Central
-- ---------------------------------------------------------------------------
drop function public.central_meus_protocolos(uuid);

create function public.central_meus_protocolos(p_orgao uuid)
returns table (
  id uuid, protocolo text, assunto text, servico text, tipo text, situacao text, setor text,
  criado_em timestamptz, ultima_movimentacao timestamptz, concluido boolean, respostas_novas int, vence_em date,
  anexos int
)
language sql stable security definer set search_path = ''
as $$
  select d.id, d.protocolo, d.assunto, sv.nome, t.nome, e.nome, s.nome, d.criado_em,
    greatest(
      (select max(m.criado_em) from public.tramitacoes m where m.documento_id = d.id),
      (select max(i.criado_em) from public.documento_interacoes i where i.documento_id = d.id)
    ),
    not public.protocolo_aberto(d.id),
    (select count(*)::int from public.documento_interacoes i
      where i.documento_id = d.id and i.lado = 'interno' and i.lida_requerente_em is null),
    (select min(pz.vence_em) from public.documento_prazos pz where pz.documento_id = d.id and pz.concluido_em is null),
    (select count(*)::int from public.anexos a
      where a.documento_id = d.id and (a.externo or a.criado_por = auth.uid()))
  from public.documentos d
  join public.tipos_documento t on t.id = d.tipo_id
  join public.etapas e on e.id = d.etapa_id
  left join public.servicos sv on sv.id = d.servico_id
  left join public.setores s on s.id = d.setor_id
  where d.orgao_id = p_orgao and d.requerente_id = auth.uid() and auth.uid() is not null
  order by d.criado_em desc;
$$;

revoke execute on function public.central_meus_protocolos(uuid) from public, anon;
grant execute on function public.central_meus_protocolos(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 129: alertas de vencimento configurados por cada usuário
-- ---------------------------------------------------------------------------
-- prazo_id nulo = prazo principal do documento (documentos.prazo); preenchido = uma
-- atividade com prazo (documento_prazos). O e-mail é agendado no provedor (Resend) e o
-- identificador fica em email_id para cancelar ou reagendar quando a data mudar.
create table public.alertas_prazo (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade default auth.uid(),
  documento_id uuid not null references public.documentos (id) on delete cascade,
  prazo_id uuid references public.documento_prazos (id) on delete cascade,
  dias_antes int not null default 1 check (dias_antes between 0 and 60),
  forma text not null default 'painel' check (forma in ('painel', 'email', 'ambos')),
  email_id text,
  email_para timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create unique index alertas_prazo_unico on public.alertas_prazo
  (usuario_id, documento_id, coalesce(prazo_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index alertas_prazo_documento_idx on public.alertas_prazo (documento_id);

-- Confere órgão, documento e prazo do alerta.
create function public.conferir_alerta_prazo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.documentos d where d.id = new.documento_id and d.orgao_id = new.orgao_id) then
    raise exception 'documento de outro órgão' using errcode = '23514';
  end if;
  if new.prazo_id is not null and not exists (
    select 1 from public.documento_prazos p where p.id = new.prazo_id and p.documento_id = new.documento_id
  ) then
    raise exception 'o prazo não pertence ao documento' using errcode = '23514';
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;

create trigger alertas_prazo_conferir before insert or update on public.alertas_prazo
  for each row execute function public.conferir_alerta_prazo();

alter table public.alertas_prazo enable row level security;

-- Cada pessoa vê e mexe só nos próprios alertas, nos documentos que pode ver.
create policy alertas_prazo_ler on public.alertas_prazo for select to authenticated
  using (usuario_id = (select auth.uid()));
create policy alertas_prazo_incluir on public.alertas_prazo for insert to authenticated
  with check (usuario_id = (select auth.uid()) and public.pode_ver_documento(documento_id)
              and public.escrita_liberada(orgao_id));
create policy alertas_prazo_alterar on public.alertas_prazo for update to authenticated
  using (usuario_id = (select auth.uid()))
  with check (usuario_id = (select auth.uid()) and public.pode_ver_documento(documento_id)
              and public.escrita_liberada(orgao_id));
create policy alertas_prazo_excluir on public.alertas_prazo for delete to authenticated
  using (usuario_id = (select auth.uid()));

grant select, insert, update, delete on public.alertas_prazo to authenticated;

-- Data de vencimento vigente de um alerta (nula se o prazo já foi concluído ou o documento encerrado).
create function public.vencimento_do_alerta(p_documento uuid, p_prazo uuid)
returns date
language sql stable security definer set search_path = ''
as $$
  select case
    when p_prazo is not null then
      (select p.vence_em from public.documento_prazos p where p.id = p_prazo and p.concluido_em is null)
    else
      (select d.prazo from public.documentos d where d.id = p_documento and d.publicado_em is null and d.arquivado_em is null)
  end;
$$;

-- Alertas do usuário com a data vigente, para o painel e para o agendamento de e-mail.
create function public.meus_alertas_prazo(p_orgao uuid)
returns table (
  id uuid, documento_id uuid, prazo_id uuid, protocolo text, assunto text, descricao text,
  vence_em date, dias_antes int, forma text, avisar_em date, email_id text, email_para timestamptz
)
language sql stable security invoker set search_path = ''
as $$
  select a.id, a.documento_id, a.prazo_id, d.protocolo, d.assunto,
    coalesce((select p.descricao from public.documento_prazos p where p.id = a.prazo_id), 'Prazo do documento'),
    v.vence, a.dias_antes, a.forma, v.vence - a.dias_antes, a.email_id, a.email_para
  from public.alertas_prazo a
  join public.documentos d on d.id = a.documento_id
  cross join lateral (select public.vencimento_do_alerta(a.documento_id, a.prazo_id) as vence) v
  where a.orgao_id = p_orgao and a.usuario_id = auth.uid()
  order by v.vence nulls last;
$$;

-- Alertas de todos os usuários ligados a um documento, para reagendar ou cancelar e-mails
-- quando o prazo muda ou é concluído. Só para quem pode ver o documento; devolve o e-mail
-- de quem configurou o alerta, porque é para ele que o lembrete vai.
create function public.alertas_do_documento(p_documento uuid)
returns table (
  id uuid, usuario_email text, usuario_nome text, prazo_id uuid, descricao text, protocolo text, assunto text,
  vence_em date, dias_antes int, forma text, email_id text, email_para timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select a.id, u.email, coalesce(u.nome, u.email), a.prazo_id,
    coalesce((select p.descricao from public.documento_prazos p where p.id = a.prazo_id), 'Prazo do documento'),
    d.protocolo, d.assunto, public.vencimento_do_alerta(a.documento_id, a.prazo_id), a.dias_antes, a.forma,
    a.email_id, a.email_para
  from public.alertas_prazo a
  join public.usuarios u on u.id = a.usuario_id
  join public.documentos d on d.id = a.documento_id
  where a.documento_id = p_documento and public.pode_ver_documento(p_documento);
$$;

-- Guarda o agendamento feito no provedor de e-mail (ou o limpa, com nulos).
create function public.registrar_agendamento_alerta(p_alerta uuid, p_email_id text, p_para timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc uuid;
begin
  select documento_id into v_doc from public.alertas_prazo where id = p_alerta;
  if v_doc is null or not public.pode_ver_documento(v_doc) then
    raise exception 'alerta não encontrado' using errcode = '42501';
  end if;
  update public.alertas_prazo set email_id = p_email_id, email_para = p_para where id = p_alerta;
end;
$$;

revoke execute on function public.conferir_alerta_prazo() from public, anon, authenticated;
revoke execute on function public.vencimento_do_alerta(uuid, uuid) from public, anon;
revoke execute on function public.meus_alertas_prazo(uuid) from public, anon;
revoke execute on function public.alertas_do_documento(uuid) from public, anon;
revoke execute on function public.registrar_agendamento_alerta(uuid, text, timestamptz) from public, anon;
grant execute on function public.vencimento_do_alerta(uuid, uuid) to authenticated;
grant execute on function public.meus_alertas_prazo(uuid) to authenticated;
grant execute on function public.alertas_do_documento(uuid) to authenticated;
grant execute on function public.registrar_agendamento_alerta(uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 134: satisfação dos usuários externos, com os filtros do painel de indicadores
-- ---------------------------------------------------------------------------
create function public.indicadores_satisfacao(
  p_orgao uuid, p_de date, p_ate date,
  p_setor uuid default null, p_tipo uuid default null, p_assunto uuid default null, p_usuario uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ini timestamptz := (p_de::timestamp at time zone 'America/Sao_Paulo');
  v_fim timestamptz := ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo');
  v jsonb;
begin
  if not public.pode_ver_indicadores(p_orgao) then
    raise exception 'indicadores disponíveis à administração, à gestão e à auditoria' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 3660 then
    raise exception 'período inválido' using errcode = '22023';
  end if;
  with av as materialized (
    select a.nota, a.comentario, a.criado_em, d.assunto_id, d.setor_id, d.protocolo, d.id as documento_id
    from public.documento_avaliacoes a
    join public.documentos_filtrados(p_orgao, p_setor, p_tipo, p_assunto, p_usuario) d on d.id = a.documento_id
    where a.criado_em >= v_ini and a.criado_em < v_fim
  )
  select jsonb_build_object(
    'total', (select count(*) from av),
    'media', (select round(avg(nota)::numeric, 2) from av),
    'satisfeitos_percentual', (select round(100.0 * count(*) filter (where nota >= 4) / nullif(count(*), 0), 1) from av),
    'distribuicao', (select jsonb_agg(jsonb_build_object('nota', g, 'quantidade', (select count(*) from av where nota = g)) order by g desc)
                     from generate_series(1, 5) g),
    'por_mes', (select coalesce(jsonb_agg(jsonb_build_object('mes', m.mes, 'quantidade', m.n, 'media', m.media) order by m.mes), '[]'::jsonb)
                from (select to_char(criado_em at time zone 'America/Sao_Paulo', 'YYYY-MM') as mes, count(*) as n,
                             round(avg(nota)::numeric, 2) as media from av group by 1) m),
    'por_assunto', (select coalesce(jsonb_agg(jsonb_build_object('assunto', coalesce(s.nome, 'Sem assunto da lista'), 'quantidade', m.n, 'media', m.media)
                                              order by m.n desc), '[]'::jsonb)
                    from (select assunto_id, count(*) as n, round(avg(nota)::numeric, 2) as media from av group by 1) m
                    left join public.assuntos s on s.id = m.assunto_id),
    'por_setor', (select coalesce(jsonb_agg(jsonb_build_object('setor', coalesce(s.nome, 'Sem setor'), 'quantidade', m.n, 'media', m.media)
                                            order by m.n desc), '[]'::jsonb)
                  from (select setor_id, count(*) as n, round(avg(nota)::numeric, 2) as media from av group by 1) m
                  left join public.setores s on s.id = m.setor_id),
    'comentarios', (select coalesce(jsonb_agg(jsonb_build_object('documento_id', c.documento_id, 'protocolo', c.protocolo, 'nota', c.nota,
                                                                 'comentario', c.comentario, 'em', c.criado_em) order by c.criado_em desc), '[]'::jsonb)
                    from (select * from av where comentario is not null and length(trim(comentario)) > 0
                          order by criado_em desc limit 10) c)
  ) into v;
  return v;
end;
$$;

revoke execute on function public.indicadores_satisfacao(uuid, date, date, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.indicadores_satisfacao(uuid, date, date, uuid, uuid, uuid, uuid) to authenticated;
