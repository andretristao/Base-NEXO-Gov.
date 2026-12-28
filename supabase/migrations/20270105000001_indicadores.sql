-- NEXO Gov · F6b (POC PREVINA)
-- Painel de indicadores gerenciais com filtros (req. 175-181), painel operacional de pendências
-- (req. 182) e contadores do menu, inclusive de não lidos (req. 038).

-- Quem vê os indicadores consolidados do órgão: administração, gestão, auditoria e equipe NEXO.
create function public.pode_ver_indicadores(p_orgao uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.tem_papel(p_orgao, array['administrador', 'gestor', 'auditor']::public.papel_orgao[]);
$$;

-- Documentos do universo filtrado (setor atual ou por onde passou, tipo, assunto com
-- subassuntos, usuário responsável ou autor). Base comum dos indicadores.
create function public.documentos_filtrados(
  p_orgao uuid, p_setor uuid, p_tipo uuid, p_assunto uuid, p_usuario uuid
)
returns setof public.documentos
language sql stable security definer set search_path = ''
as $$
  select d.* from public.documentos d
  where d.orgao_id = p_orgao
    and public.pode_ver_indicadores(p_orgao)
    and (p_setor is null or d.setor_id = p_setor
         or exists (select 1 from public.tramitacoes t where t.documento_id = d.id and t.setor_destino_id = p_setor))
    and (p_tipo is null or d.tipo_id = p_tipo)
    and (p_assunto is null or d.assunto_id = p_assunto
         or d.assunto_id in (select a.id from public.assuntos a where a.pai_id = p_assunto))
    and (p_usuario is null or d.responsavel_id = p_usuario or d.criado_por = p_usuario);
$$;

create function public.indicadores_gerenciais(
  p_orgao uuid,
  p_de date,
  p_ate date,
  p_setor uuid default null,
  p_tipo uuid default null,
  p_assunto uuid default null,
  p_usuario uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ini timestamptz := p_de::timestamp at time zone 'America/Sao_Paulo';
  v_fim timestamptz := (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo';
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v jsonb;
begin
  if not public.pode_ver_indicadores(p_orgao) then
    raise exception 'indicadores disponíveis à administração, à gestão e à auditoria' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 3660 then
    raise exception 'período inválido' using errcode = '22023';
  end if;

  with
  docs as materialized (select * from public.documentos_filtrados(p_orgao, p_setor, p_tipo, p_assunto, p_usuario)),
  criados as (select * from docs d where d.criado_em >= v_ini and d.criado_em < v_fim),
  concluidos as (
    select d.*, coalesce(d.arquivado_em, d.publicado_em) as concluido_em from docs d
    where coalesce(d.arquivado_em, d.publicado_em) >= v_ini and coalesce(d.arquivado_em, d.publicado_em) < v_fim
  ),
  abertos as (
    select * from docs d
    where d.criado_em < v_fim and (coalesce(d.arquivado_em, d.publicado_em) is null or coalesce(d.arquivado_em, d.publicado_em) >= v_fim)
  ),
  recebidos as (
    select distinct t.documento_id from public.tramitacoes t
    join docs d on d.id = t.documento_id
    where t.criado_em >= v_ini and t.criado_em < v_fim and t.tipo in ('tramitacao', 'encaminhamento')
      and t.setor_destino_id is not null and (p_setor is null or t.setor_destino_id = p_setor)
      and t.id > (select min(x.id) from public.tramitacoes x where x.documento_id = t.documento_id)
  ),
  leitura as (
    select extract(epoch from (min(l.primeira_em) - d.criado_em)) / 3600.0 as horas
    from criados d join public.leituras l on l.documento_id = d.id and l.usuario_id is distinct from d.criado_por
    group by d.id, d.criado_em
  ),
  movimento as (
    select extract(epoch from (min(t.criado_em) - d.criado_em)) / 3600.0 as horas
    from criados d join public.tramitacoes t on t.documento_id = d.id
    where t.id > (select min(x.id) from public.tramitacoes x where x.documento_id = d.id)
    group by d.id, d.criado_em
  ),
  meses as (
    select generate_series(date_trunc('month', p_de::timestamp), date_trunc('month', p_ate::timestamp), interval '1 month')::date as mes
  )
  select jsonb_build_object(
    'periodo', jsonb_build_object('de', p_de, 'ate', p_ate),
    'quantitativos', jsonb_build_object(
      'criados', (select count(*) from criados),
      'recebidos', (select count(*) from recebidos),
      'concluidos', (select count(*) from concluidos),
      'em_tramitacao', (select count(*) from abertos),
      'vencidos', (select count(*) from abertos a where a.prazo < least(v_hoje, p_ate + 1)),
      'emitidos', (select count(*) from criados c where c.publicado_em is not null or c.arquivado_em is not null),
      'criados_em_tramitacao', (select count(*) from criados c where c.publicado_em is null and c.arquivado_em is null),
      'anexos', (select count(*) from public.anexos x join docs d on d.id = x.documento_id
                 where x.criado_em >= v_ini and x.criado_em < v_fim)
    ),
    'desempenho', jsonb_build_object(
      'primeira_leitura_horas', (select round(avg(horas)::numeric, 1) from leitura),
      'primeira_movimentacao_horas', (select round(avg(horas)::numeric, 1) from movimento),
      'conclusao_dias', (select round(avg(extract(epoch from (c.concluido_em - c.criado_em)) / 86400.0)::numeric, 1) from concluidos c),
      'percentual_concluidos', (select case when count(*) = 0 then null
                                  else round(100.0 * count(*) filter (where c.publicado_em is not null or c.arquivado_em is not null) / count(*), 1) end
                                from criados c)
    ),
    'evolucao', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'mes', to_char(m.mes, 'YYYY-MM'),
        'criados', (select count(*) from criados c where date_trunc('month', c.criado_em at time zone 'America/Sao_Paulo') = m.mes),
        'concluidos', (select count(*) from concluidos c where date_trunc('month', c.concluido_em at time zone 'America/Sao_Paulo') = m.mes),
        'anexos', (select count(*) from public.anexos x join docs d on d.id = x.documento_id
                   where x.criado_em >= v_ini and x.criado_em < v_fim
                     and date_trunc('month', x.criado_em at time zone 'America/Sao_Paulo') = m.mes)
      ) order by m.mes), '[]'::jsonb) from meses m
    ),
    'por_setor', (
      select coalesce(jsonb_agg(x order by x ->> 'setor'), '[]'::jsonb) from (
        select jsonb_build_object(
          'setor_id', s.id, 'setor', s.nome, 'sigla', s.sigla,
          'em_tramitacao', (select count(*) from abertos a where a.setor_id = s.id),
          'vencidos', (select count(*) from abertos a where a.setor_id = s.id and a.prazo < least(v_hoje, p_ate + 1)),
          'concluidos', (select count(*) from concluidos c where c.setor_id = s.id),
          'conclusao_dias', (select round(avg(extract(epoch from (c.concluido_em - c.criado_em)) / 86400.0)::numeric, 1)
                             from concluidos c where c.setor_id = s.id),
          'parados_mais_7_dias', (select count(*) from abertos a where a.setor_id = s.id and a.atualizado_em < now() - interval '7 days')
        ) as x
        from public.setores s
        where s.orgao_id = p_orgao and s.ativo and (p_setor is null or s.id = p_setor)
      ) z
      where (x ->> 'em_tramitacao')::int + (x ->> 'concluidos')::int > 0 or p_setor is not null
    ),
    'por_tipo', (
      select coalesce(jsonb_agg(jsonb_build_object('tipo', t.nome, 'criados', n.criados, 'concluidos', n.concluidos) order by n.criados desc), '[]'::jsonb)
      from (select c.tipo_id, count(*) as criados,
                   count(*) filter (where c.publicado_em is not null or c.arquivado_em is not null) as concluidos
            from criados c group by c.tipo_id) n
      join public.tipos_documento t on t.id = n.tipo_id
    ),
    'por_assunto', (
      select coalesce(jsonb_agg(jsonb_build_object('assunto', coalesce(a.nome, 'Sem assunto da lista'), 'criados', n.criados) order by n.criados desc), '[]'::jsonb)
      from (select c.assunto_id, count(*) as criados from criados c group by c.assunto_id) n
      left join public.assuntos a on a.id = n.assunto_id
    ),
    'assinaturas', jsonb_build_object(
      'realizadas', (select count(*) from public.assinaturas a join docs d on d.id = a.documento_id
                     where a.criado_em >= v_ini and a.criado_em < v_fim),
      'solicitadas', (select count(*) from public.solicitacoes_assinatura s join docs d on d.id = s.documento_id
                      where s.solicitado_em >= v_ini and s.solicitado_em < v_fim),
      'pendentes', (select count(*) from public.solicitacoes_assinatura s join docs d on d.id = s.documento_id
                    where s.situacao = 'pendente'),
      'tempo_medio_horas', (select round(avg(extract(epoch from (s.concluido_em - s.solicitado_em)) / 3600.0)::numeric, 1)
                            from public.solicitacoes_assinatura s join docs d on d.id = s.documento_id
                            where s.situacao = 'assinada' and s.concluido_em >= v_ini and s.concluido_em < v_fim)
    ),
    'estrutura', jsonb_build_object(
      'servidores', (select count(*) from public.membros m where m.orgao_id = p_orgao and m.ativo
                     and (p_setor is null or m.setor_id = p_setor
                          or exists (select 1 from public.membro_setores ms where ms.orgao_id = m.orgao_id and ms.usuario_id = m.usuario_id and ms.setor_id = p_setor))),
      'externos', (select count(*) from public.perfis_externos p where p.orgao_id = p_orgao),
      'setores', (select count(*) from public.setores s where s.orgao_id = p_orgao and s.ativo
                  and (p_setor is null or s.id = p_setor or s.pai_id = p_setor)),
      'armazenamento_bytes', coalesce((select sum(x.tamanho) from public.anexos x where x.orgao_id = p_orgao), 0)
                           + coalesce((select sum(v.tamanho) from public.pdf_versoes v where v.orgao_id = p_orgao), 0)
                           + coalesce((select sum((a ->> 'tamanho')::bigint) from public.chamado_mensagens m, jsonb_array_elements(m.anexos) a
                                       where m.orgao_id = p_orgao), 0),
      'acessos_por_dia', (
        select coalesce(jsonb_agg(jsonb_build_object('dia', dia, 'usuarios', usuarios, 'acessos', acessos) order by dia), '[]'::jsonb)
        from (
          select (au.criado_em at time zone 'America/Sao_Paulo')::date as dia, count(distinct au.usuario_id) as usuarios, count(*) as acessos
          from public.auditoria au
          where au.acao = 'login_2fa' and au.criado_em >= v_ini and au.criado_em < v_fim
            and exists (select 1 from public.membros m where m.orgao_id = p_orgao and m.usuario_id = au.usuario_id)
          group by 1
        ) q
      )
    )
  ) into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Painel operacional do usuário (req. 182) e contadores do menu (req. 038)
-- ---------------------------------------------------------------------------

-- Documentos abertos que pedem algo do usuário: sob sua responsabilidade ou nos setores em que
-- atua, inclusive encaminhamentos pendentes ao setor. Respeita o RLS (security invoker).
create function public.minhas_pendencias(p_orgao uuid, p_limite int default 50)
returns table (
  id uuid, protocolo text, numero int, ano int, identificador text, tipo_id uuid, assunto text, prazo date,
  prioridade text, atualizado_em timestamptz, setor_id uuid, comigo boolean, nao_lido boolean
)
language sql stable security invoker set search_path = ''
as $$
  with meus as (select s from public.meus_setores(p_orgao) s)
  select d.id, d.protocolo, d.numero, d.ano, d.identificador, d.tipo_id, d.assunto, d.prazo, d.prioridade::text, d.atualizado_em,
         d.setor_id, d.responsavel_id = auth.uid(),
         not exists (select 1 from public.leituras l where l.documento_id = d.id and l.usuario_id = auth.uid() and l.ultima_em >= d.atualizado_em)
  from public.documentos d
  where d.orgao_id = p_orgao and d.publicado_em is null and d.arquivado_em is null
    and (d.responsavel_id = auth.uid()
         or (d.responsavel_id is null and d.setor_id in (select s from meus))
         or exists (select 1 from public.documento_destinos dd where dd.documento_id = d.id and dd.concluido_em is null
                    and dd.arquivado_em is null and dd.setor_id in (select s from meus) and not d.informativa))
  order by (d.responsavel_id = auth.uid()) desc, d.atualizado_em desc
  limit least(coalesce(p_limite, 50), 500);
$$;

create function public.contadores_painel(p_orgao uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'nao_lidos', (select count(*) from public.minhas_pendencias(p_orgao, 500) p where p.nao_lido),
    'pendencias', (select count(*) from public.minhas_pendencias(p_orgao, 500)),
    'assinaturas', (select count(*) from public.solicitacoes_assinatura s
                    where s.orgao_id = p_orgao and s.usuario_id = auth.uid() and s.situacao = 'pendente'),
    'prazos_vencidos', (select count(*) from public.minhas_pendencias(p_orgao, 500) p
                        where p.prazo < (now() at time zone 'America/Sao_Paulo')::date)
                     + (select count(*) from public.documento_prazos dp
                        where dp.orgao_id = p_orgao and dp.concluido_em is null
                          and dp.vence_em < (now() at time zone 'America/Sao_Paulo')::date
                          and (dp.responsavel_id = auth.uid() or dp.setor_id in (select s from public.meus_setores(p_orgao) s))),
    'chamados', (select count(*) from public.chamados c
                 where c.orgao_id = p_orgao and c.situacao <> 'encerrado'
                   and case when public.is_superadmin() then c.lido_suporte_em is null or c.ultima_mensagem_em > c.lido_suporte_em
                            else c.solicitante_id = auth.uid() and c.ultima_mensagem_em > c.lido_solicitante_em end)
  );
$$;

revoke execute on function public.documentos_filtrados(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.indicadores_gerenciais(uuid, date, date, uuid, uuid, uuid, uuid) from public, anon;
revoke execute on function public.pode_ver_indicadores(uuid) from public, anon;
revoke execute on function public.minhas_pendencias(uuid, int) from public, anon;
revoke execute on function public.contadores_painel(uuid) from public, anon;
