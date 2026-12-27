-- Vínculos entre processos e documentos, documento complementar e gestão de anexos
-- (TR PREVINA, req. 096, 097, 108 e 110).

-- ---------------------------------------------------------------------------
-- Vínculos (req. 097) e documento complementar (req. 096)
-- ---------------------------------------------------------------------------

create table public.documento_vinculos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  vinculado_id uuid not null references public.documentos (id) on delete cascade,
  relacao text not null default 'referencia' check (relacao in ('referencia', 'complementar', 'apensado', 'anterior', 'resposta')),
  -- versão referenciada (PDF assinado ou não); nula = o documento como está
  versao_id uuid references public.pdf_versoes (id) on delete set null,
  observacao text check (observacao is null or length(observacao) <= 500),
  criado_por uuid references public.usuarios (id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (documento_id, vinculado_id),
  check (documento_id <> vinculado_id)
);
create index documento_vinculos_vinculado_idx on public.documento_vinculos (vinculado_id);
comment on table public.documento_vinculos is 'Referências entre documentos e processos. Quem consulta precisa ter acesso ao documento referenciado para abri-lo.';

alter table public.documento_vinculos enable row level security;
-- vê o vínculo quem vê um dos dois lados; abrir o outro lado segue o acesso dele
create policy "autorizados veem vínculos" on public.documento_vinculos
  for select to authenticated using (public.pode_ver_documento(documento_id) or public.pode_ver_documento(vinculado_id));

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check check (tipo in (
  'tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao', 'recebimento', 'envio_externo', 'assinatura',
  'formulario', 'vinculo', 'avaliacao_anexo', 'nota'
));

create function public.rotulo_documento(p_documento uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(d.identificador, t.sigla || ' nº ' || d.numero || '/' || d.ano) || ' (protocolo ' || d.protocolo || ')'
  from public.documentos d join public.tipos_documento t on t.id = d.tipo_id
  where d.id = p_documento and (auth.uid() is null or public.pode_ver_documento(d.id));
$$;

create function public.vincular_documento(
  p_documento uuid, p_vinculado uuid, p_relacao text default 'referencia', p_versao uuid default null, p_observacao text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_alvo public.documentos;
  v_id uuid;
begin
  select * into v_doc from public.documentos where id = p_documento;
  select * into v_alvo from public.documentos where id = p_vinculado;
  if v_doc.id is null or v_alvo.id is null or v_alvo.orgao_id <> v_doc.orgao_id
     or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id) or not public.pode_ver_documento(v_alvo.id) then
    raise exception 'sem permissão para vincular estes documentos' using errcode = '42501';
  end if;
  if p_versao is not null and not exists (select 1 from public.pdf_versoes v where v.id = p_versao and v.documento_id = v_alvo.id) then
    raise exception 'a versão escolhida não é do documento referenciado' using errcode = '23514';
  end if;
  if exists (select 1 from public.documento_vinculos where documento_id = v_doc.id and vinculado_id = v_alvo.id) then
    raise exception 'estes documentos já estão vinculados' using errcode = '23505';
  end if;
  insert into public.documento_vinculos (orgao_id, documento_id, vinculado_id, relacao, versao_id, observacao, criado_por)
  values (v_doc.orgao_id, v_doc.id, v_alvo.id, p_relacao, p_versao, nullif(trim(p_observacao), ''), auth.uid())
  returning id into v_id;
  perform public.registrar_movimentacao(v_doc.id, 'vinculo',
    case p_relacao when 'complementar' then 'Documento complementar gerado a partir de ' else 'Vinculado a ' end
    || public.rotulo_documento(v_alvo.id)
    || coalesce(', versão ' || (select v.versao from public.pdf_versoes v where v.id = p_versao), '')
    || coalesce(': ' || nullif(trim(p_observacao), ''), '') || '.');
  -- o processo de origem registra o complementar no próprio histórico (req. 096)
  if p_relacao = 'complementar' then
    perform public.registrar_movimentacao(v_alvo.id, 'vinculo', 'Documento complementar gerado: ' || public.rotulo_documento(v_doc.id) || '.');
  end if;
  return v_id;
end;
$$;

create function public.desvincular_documento(p_vinculo uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.documento_vinculos;
begin
  select * into v from public.documento_vinculos where id = p_vinculo;
  if v.id is null or not public.pode_editar(v.orgao_id) or not public.pode_ver_documento(v.documento_id) then
    raise exception 'sem permissão para desfazer este vínculo' using errcode = '42501';
  end if;
  if v.relacao = 'complementar' then
    raise exception 'o vínculo de documento complementar faz parte do histórico e não é desfeito' using errcode = '23514';
  end if;
  delete from public.documento_vinculos where id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'vinculo', 'Vínculo desfeito com ' || public.rotulo_documento(v.vinculado_id) || '.');
end;
$$;

-- Busca de documentos para vincular: número, protocolo ou assunto, só entre os que a pessoa vê.
create function public.buscar_para_vincular(p_orgao uuid, p_termo text)
returns table (id uuid, rotulo text, assunto text, tipo text)
language sql stable security definer set search_path = ''
as $$
  select d.id, public.rotulo_documento(d.id), d.assunto, t.nome
  from public.documentos d join public.tipos_documento t on t.id = d.tipo_id
  where d.orgao_id = p_orgao and length(trim(coalesce(p_termo, ''))) >= 2
    and public.pode_ver_documento(d.id)
    and (d.protocolo ilike '%' || trim(p_termo) || '%' or d.identificador ilike '%' || trim(p_termo) || '%'
         or (t.sigla || ' ' || d.numero || '/' || d.ano) ilike '%' || trim(p_termo) || '%'
         or d.assunto ilike '%' || trim(p_termo) || '%')
  order by d.criado_em desc
  limit 20;
$$;

-- ---------------------------------------------------------------------------
-- Anexos: ordem (req. 108) e aprovação/reprovação com motivo (req. 110)
-- ---------------------------------------------------------------------------

alter table public.anexos
  add column ordem int,
  add column situacao text not null default 'pendente' check (situacao in ('pendente', 'aprovado', 'reprovado')),
  add column avaliacao_motivo text check (avaliacao_motivo is null or length(avaliacao_motivo) <= 1000),
  add column avaliado_por uuid references public.usuarios (id) on delete set null,
  add column avaliado_em timestamptz;

-- ordem inicial: a de inclusão
update public.anexos a set ordem = x.n
from (select id, row_number() over (partition by documento_id order by criado_em, nome_arquivo) as n from public.anexos) x
where x.id = a.id;

create function public.ordem_anexo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.ordem is null then
    select coalesce(max(ordem), 0) + 1 into new.ordem from public.anexos where documento_id = new.documento_id;
  end if;
  new.situacao := 'pendente';
  new.avaliacao_motivo := null;
  new.avaliado_por := null;
  new.avaliado_em := null;
  return new;
end;
$$;

create trigger anexos_ordem before insert on public.anexos
  for each row execute function public.ordem_anexo();

create function public.ordenar_anexos(p_documento uuid, p_anexos uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id) then
    raise exception 'sem permissão para organizar os anexos' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(p_anexos) a where not exists (select 1 from public.anexos x where x.id = a and x.documento_id = v_doc.id)) then
    raise exception 'anexo de outro documento' using errcode = '23514';
  end if;
  update public.anexos a set ordem = o.n
  from unnest(p_anexos) with ordinality as o(id, n)
  where a.id = o.id;
end;
$$;

create function public.avaliar_anexo(p_anexo uuid, p_situacao text, p_motivo text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.anexos;
begin
  select * into v from public.anexos where id = p_anexo;
  if v.id is null or not public.pode_editar(v.orgao_id) or not public.pode_ver_documento(v.documento_id) then
    raise exception 'sem permissão para avaliar este anexo' using errcode = '42501';
  end if;
  if p_situacao not in ('pendente', 'aprovado', 'reprovado') then
    raise exception 'situação inválida' using errcode = '23514';
  end if;
  if p_situacao = 'reprovado' and length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'informe o motivo da reprovação' using errcode = '23514';
  end if;
  update public.anexos
  set situacao = p_situacao,
      avaliacao_motivo = case when p_situacao = 'reprovado' then trim(p_motivo) else nullif(trim(p_motivo), '') end,
      avaliado_por = case when p_situacao = 'pendente' then null else auth.uid() end,
      avaliado_em = case when p_situacao = 'pendente' then null else now() end
  where id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'avaliacao_anexo',
    'Anexo ' || v.nome_arquivo || ': ' || case p_situacao when 'aprovado' then 'aprovado' when 'reprovado' then 'reprovado' else 'voltou a pendente' end
    || coalesce(' (' || nullif(trim(p_motivo), '') || ')', '') || '.');
end;
$$;

-- ---------------------------------------------------------------------------
-- Nota interna: manifestação registrada no histórico sem tramitar (entra na árvore do processo)
-- ---------------------------------------------------------------------------

create function public.registrar_nota_interna(p_documento uuid, p_texto text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id) then
    raise exception 'sem permissão para registrar nota neste documento' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_texto, ''))) < 2 then
    raise exception 'escreva a nota' using errcode = '23514';
  end if;
  perform public.registrar_movimentacao(v_doc.id, 'nota', trim(p_texto));
end;
$$;

revoke execute on function public.rotulo_documento(uuid) from public, anon;
revoke execute on function public.vincular_documento(uuid, uuid, text, uuid, text) from public, anon;
revoke execute on function public.desvincular_documento(uuid) from public, anon;
revoke execute on function public.buscar_para_vincular(uuid, text) from public, anon;
revoke execute on function public.ordem_anexo() from public, anon, authenticated;
revoke execute on function public.ordenar_anexos(uuid, uuid[]) from public, anon;
revoke execute on function public.avaliar_anexo(uuid, text, text) from public, anon;
revoke execute on function public.registrar_nota_interna(uuid, text) from public, anon;
grant execute on function public.rotulo_documento(uuid) to authenticated;
grant execute on function public.vincular_documento(uuid, uuid, text, uuid, text) to authenticated;
grant execute on function public.desvincular_documento(uuid) to authenticated;
grant execute on function public.buscar_para_vincular(uuid, text) to authenticated;
grant execute on function public.ordenar_anexos(uuid, uuid[]) to authenticated;
grant execute on function public.avaliar_anexo(uuid, text, text) to authenticated;
grant execute on function public.registrar_nota_interna(uuid, text) to authenticated;
