-- NEXO Gov · F3b Protocolo eletrônico (POC PREVINA)
-- Anexos exigidos por assunto (126, 185), prazo automático por assunto (127, 188), histórico de
-- prazos (128), encerramento e reabertura com justificativa (125), troca de assunto com
-- justificativa (133) e procuradores, representantes e terceiros interessados (131).

-- ---------------------------------------------------------------------------
-- Movimentações novas no histórico
-- ---------------------------------------------------------------------------

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check
  check (tipo in ('tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
                  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao'));

-- Registra no histórico um evento que não muda etapa nem setor.
create function public.registrar_movimentacao(p_documento uuid, p_tipo text, p_texto text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento;
  insert into public.tramitacoes
    (orgao_id, documento_id, etapa_origem_id, etapa_destino_id, setor_destino_id, etapa_nome, setor_nome, despacho, usuario_id, tipo)
  select v_doc.orgao_id, v_doc.id, v_doc.etapa_id, v_doc.etapa_id, v_doc.setor_id, e.nome, s.nome, p_texto, auth.uid(), p_tipo
  from public.etapas e
  left join public.setores s on s.id = v_doc.setor_id
  where e.id = v_doc.etapa_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Assuntos: prazo automático e anexos exigidos
-- ---------------------------------------------------------------------------

alter table public.assuntos
  add column prazo_dias int check (prazo_dias is null or prazo_dias between 1 and 3650),
  add column prazo_uteis boolean not null default true,
  add column descricao text;

create table public.assunto_anexos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  assunto_id uuid not null references public.assuntos (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  orientacao text,
  obrigatorio boolean not null default true,
  -- extensões aceitas, sem ponto e em minúsculas; vazio = qualquer uma
  extensoes text[] not null default '{}',
  ordem int not null default 0,
  criado_em timestamptz not null default now(),
  unique (assunto_id, nome)
);

create function public.conferir_assunto_anexo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.assuntos where id = new.assunto_id and orgao_id = new.orgao_id) then
    raise exception 'assunto de outro órgão' using errcode = '23514';
  end if;
  new.extensoes := array(select distinct lower(trim(both '. ' from e)) from unnest(new.extensoes) e where trim(e) <> '');
  return new;
end;
$$;

create trigger assunto_anexos_conferir before insert or update on public.assunto_anexos
  for each row execute function public.conferir_assunto_anexo();

-- Anexo enviado para cumprir um item exigido
alter table public.anexos add column exigencia_id uuid references public.assunto_anexos (id) on delete set null;

-- Prazo automático na criação: o do serviço; sem ele, o do assunto (dias úteis ou corridos).
create function public.aplicar_prazo_automatico()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_dias int;
  v_uteis boolean;
  v_origem text;
begin
  select s.prazo_dias, s.prazo_uteis, s.nome into v_dias, v_uteis, v_origem from public.servicos s where s.id = new.servico_id;
  if v_dias is null then
    select a.prazo_dias, a.prazo_uteis, a.nome into v_dias, v_uteis, v_origem from public.assuntos a where a.id = new.assunto_id;
  end if;
  if v_dias is not null then
    insert into public.documento_prazos (orgao_id, documento_id, descricao, vence_em, setor_id, criado_por)
    values (new.orgao_id, new.id, 'Prazo de atendimento: ' || v_origem,
            public.calcular_prazo(new.orgao_id, (now() at time zone 'America/Sao_Paulo')::date, v_dias, v_uteis),
            new.setor_id, auth.uid());
  end if;
  return new;
end;
$$;

create trigger documentos_prazo_automatico after insert on public.documentos
  for each row execute function public.aplicar_prazo_automatico();

-- O prazo da Central agora vem do gatilho acima (serviço ou assunto).
create or replace function public.central_abrir_protocolo(p_servico uuid, p_texto text, p_assunto text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_servico public.servicos;
  v_doc public.documentos;
  v_texto text := trim(coalesce(p_texto, ''));
begin
  if auth.uid() is null then
    raise exception 'entre na Central de Atendimento para protocolar' using errcode = '42501';
  end if;
  select * into v_servico from public.servicos where id = p_servico;
  if v_servico.id is null or v_servico.situacao <> 'ativo' or v_servico.forma = 'presencial'
     or not exists (select 1 from public.orgaos o where o.id = v_servico.orgao_id and o.ativo) then
    raise exception 'este serviço não está disponível para solicitação on-line' using errcode = '23514';
  end if;
  if length(v_texto) < 3 then
    raise exception 'descreva a sua solicitação' using errcode = '23514';
  end if;
  perform public.conferir_limite_central(v_servico.orgao_id);

  perform set_config('nexo.central', 'sim', true);
  insert into public.documentos (orgao_id, tipo_id, servico_id, assunto, texto)
  values (v_servico.orgao_id, v_servico.tipo_id, v_servico.id,
          coalesce(nullif(trim(p_assunto), ''), v_servico.nome), p_texto)
  returning * into v_doc;
  perform set_config('nexo.central', '', true);

  return public.central_comprovante(v_doc.id);
end;
$$;

-- Prazos: inclusão, mudança de data e conclusão entram no histórico do documento (req. 128).
create function public.historico_prazo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.registrar_movimentacao(new.documento_id, 'prazo',
      'Prazo incluído: ' || new.descricao || ', vence em ' || to_char(new.vence_em, 'DD/MM/YYYY'));
  elsif new.vence_em is distinct from old.vence_em then
    perform public.registrar_movimentacao(new.documento_id, 'prazo',
      'Prazo alterado: ' || new.descricao || ', de ' || to_char(old.vence_em, 'DD/MM/YYYY') || ' para ' || to_char(new.vence_em, 'DD/MM/YYYY')
      || '. Justificativa: ' || coalesce(new.justificativa, ''));
  elsif (new.concluido_em is null) <> (old.concluido_em is null) then
    perform public.registrar_movimentacao(new.documento_id, 'prazo',
      case when new.concluido_em is not null then 'Prazo concluído: ' else 'Prazo reaberto: ' end || new.descricao);
  end if;
  return new;
end;
$$;

create trigger documento_prazos_historico after insert or update on public.documento_prazos
  for each row execute function public.historico_prazo();

-- ---------------------------------------------------------------------------
-- Troca de assunto com justificativa (req. 133)
-- ---------------------------------------------------------------------------

create function public.conferir_troca_assunto()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_just text := nullif(trim(coalesce(current_setting('nexo.justificativa', true), '')), '');
begin
  if old.assunto_id is not null and new.assunto_id is distinct from old.assunto_id and v_just is null then
    raise exception 'para trocar a classificação do assunto, use "Alterar assunto" e informe a justificativa' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger documentos_troca_assunto before update of assunto_id on public.documentos
  for each row execute function public.conferir_troca_assunto();

create function public.alterar_assunto(p_documento uuid, p_assunto uuid, p_justificativa text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_antes text;
  v_depois text;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id)
     or not public.pode_movimentar_linha(v_doc.orgao_id, v_doc.setor_id, v_doc.responsavel_id, v_doc.criado_por) then
    raise exception 'só o setor onde o documento está altera o assunto' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_justificativa, ''))) < 5 then
    raise exception 'informe a justificativa da alteração do assunto' using errcode = '23514';
  end if;
  if p_assunto is not null and not exists (select 1 from public.assuntos where id = p_assunto and orgao_id = v_doc.orgao_id and ativo) then
    raise exception 'assunto inválido' using errcode = '23514';
  end if;
  if p_assunto is not distinct from v_doc.assunto_id then
    raise exception 'o assunto escolhido é o mesmo de agora' using errcode = '23514';
  end if;
  select nome into v_antes from public.assuntos where id = v_doc.assunto_id;
  select nome into v_depois from public.assuntos where id = p_assunto;
  perform set_config('nexo.justificativa', p_justificativa, true);
  perform set_config('nexo.tramitando', 'sim', true);
  update public.documentos set assunto_id = p_assunto where id = v_doc.id;
  perform set_config('nexo.tramitando', '', true);
  perform set_config('nexo.justificativa', '', true);
  perform public.registrar_movimentacao(v_doc.id, 'troca_assunto',
    'Assunto alterado de "' || coalesce(v_antes, 'sem classificação') || '" para "' || coalesce(v_depois, 'sem classificação')
    || '". Justificativa: ' || trim(p_justificativa));
end;
$$;

-- ---------------------------------------------------------------------------
-- Encerramento definitivo e reabertura (req. 125)
-- ---------------------------------------------------------------------------

alter table public.documentos
  add column encerrado_em timestamptz,
  add column encerrado_por uuid references public.usuarios (id) on delete set null;

create or replace function public.protocolo_aberto(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documentos d
    join public.etapas e on e.id = d.etapa_id
    where d.id = p_documento and d.arquivado_em is null and d.publicado_em is null and d.encerrado_em is null
      and e.natureza = 'andamento'
  );
$$;

-- Encerrar ou reabrir: gestão (administrador, gestor) ou quem movimenta o documento no setor atual.
create function public.encerrar_protocolo(p_documento uuid, p_encerrar boolean, p_justificativa text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id)
     or not (public.tem_papel(v_doc.orgao_id, array['administrador', 'gestor']::public.papel_orgao[])
             or public.pode_movimentar_linha(v_doc.orgao_id, v_doc.setor_id, v_doc.responsavel_id, v_doc.criado_por)) then
    raise exception 'sem permissão para encerrar ou reabrir este protocolo' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_justificativa, ''))) < 5 then
    raise exception 'informe a justificativa' using errcode = '23514';
  end if;
  if p_encerrar and v_doc.encerrado_em is not null then
    raise exception 'o protocolo já está encerrado' using errcode = '23514';
  end if;
  if v_doc.publicado_em is not null or v_doc.arquivado_em is not null then
    raise exception 'documento concluído ou arquivado já não recebe interações' using errcode = '23514';
  end if;
  if not p_encerrar and v_doc.encerrado_em is null then
    raise exception 'o protocolo não está encerrado' using errcode = '23514';
  end if;
  perform set_config('nexo.encerrando', 'sim', true);
  update public.documentos
  set encerrado_em = case when p_encerrar then now() end,
      encerrado_por = case when p_encerrar then auth.uid() end
  where id = v_doc.id;
  perform set_config('nexo.encerrando', '', true);
  perform public.registrar_movimentacao(v_doc.id, case when p_encerrar then 'encerramento' else 'reabertura' end,
    case when p_encerrar then 'Protocolo encerrado. ' else 'Protocolo reaberto. ' end || 'Justificativa: ' || trim(p_justificativa));
end;
$$;

-- encerrado_em só muda por encerrar_protocolo()
create function public.travar_encerramento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.encerrado_em is distinct from old.encerrado_em or new.encerrado_por is distinct from old.encerrado_por)
     and coalesce(current_setting('nexo.encerrando', true), '') <> 'sim' then
    raise exception 'use Encerrar ou Reabrir protocolo' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger documentos_travar_encerramento before update of encerrado_em, encerrado_por on public.documentos
  for each row execute function public.travar_encerramento();

-- ---------------------------------------------------------------------------
-- Procuradores, representantes legais e terceiros interessados (req. 131)
-- ---------------------------------------------------------------------------

create table public.representacoes (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  representado_id uuid not null references public.perfis_externos (id) on delete cascade,
  representante_id uuid not null references public.perfis_externos (id) on delete cascade,
  -- procurador e representante agem por quem representam; interessado só acompanha
  papel text not null default 'procurador' check (papel in ('procurador', 'representante_legal', 'interessado')),
  -- nulo: todos os protocolos do representado; preenchido: só aquele protocolo
  documento_id uuid references public.documentos (id) on delete cascade,
  poderes text,
  pode_interagir boolean not null default true,
  -- quem incluiu: o próprio representado (central) ou a equipe, conferido o instrumento (atendente)
  origem text not null check (origem in ('central', 'atendente')),
  comprovante text,
  valido_ate date,
  revogado_em timestamptz,
  revogado_por uuid references public.usuarios (id) on delete set null,
  motivo_revogacao text,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now(),
  check (representado_id <> representante_id)
);

create index representacoes_representante_idx on public.representacoes (representante_id) where revogado_em is null;
create index representacoes_representado_idx on public.representacoes (representado_id);

create function public.meus_perfis_externos()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select id from public.perfis_externos where usuario_id = auth.uid();
$$;

-- Representação vigente do usuário atual sobre o protocolo (por todos os protocolos do
-- representado ou só por aquele).
create function public.representacao_vigente(p_documento uuid)
returns public.representacoes
language sql stable security definer set search_path = ''
as $$
  select r.* from public.representacoes r
  join public.documentos d on d.perfil_externo_id = r.representado_id
  where d.id = p_documento
    and r.representante_id in (select public.meus_perfis_externos())
    and r.revogado_em is null
    and (r.valido_ate is null or r.valido_ate >= (now() at time zone 'America/Sao_Paulo')::date)
    and (r.documento_id is null or r.documento_id = d.id)
  order by (r.papel = 'interessado'), r.criado_em
  limit 1;
$$;

-- e_requerente passa a valer também para procurador, representante e interessado vigentes:
-- todos acompanham; a mensagem depende de pode_interagir.
create or replace function public.e_requerente(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    exists (select 1 from public.documentos d where d.id = p_documento and d.requerente_id = auth.uid())
    or (public.representacao_vigente(p_documento)).id is not null
  );
$$;

create function public.pode_interagir_externo(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    exists (select 1 from public.documentos d where d.id = p_documento and d.requerente_id = auth.uid())
    or coalesce((public.representacao_vigente(p_documento)).pode_interagir, false)
  );
$$;

create function public.conferir_representacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_representado public.perfis_externos;
begin
  select * into v_representado from public.perfis_externos where id = new.representado_id;
  if v_representado.orgao_id <> new.orgao_id
     or not exists (select 1 from public.perfis_externos where id = new.representante_id and orgao_id = new.orgao_id) then
    raise exception 'cadastros de outro órgão' using errcode = '23514';
  end if;
  if new.documento_id is not null and not exists (
    select 1 from public.documentos where id = new.documento_id and perfil_externo_id = new.representado_id
  ) then
    raise exception 'o protocolo não é do representado' using errcode = '23514';
  end if;
  if new.papel = 'interessado' then
    new.pode_interagir := false;
  end if;
  if tg_op = 'UPDATE' then
    if new.representado_id <> old.representado_id or new.representante_id <> old.representante_id
       or new.documento_id is distinct from old.documento_id or new.papel <> old.papel or new.origem <> old.origem then
      raise exception 'para mudar a representação, revogue e cadastre outra' using errcode = '42501';
    end if;
    if old.revogado_em is not null then
      raise exception 'representação revogada não volta a valer' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger representacoes_conferir before insert or update on public.representacoes
  for each row execute function public.conferir_representacao();

-- Usuário externo autoriza alguém já cadastrado (pelo CPF/CNPJ) a acompanhar ou agir por ele.
create function public.central_autorizar_representante(p_orgao uuid, p_documento_representante text, p_papel text,
  p_documento uuid default null, p_poderes text default null, p_valido_ate date default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_eu public.perfis_externos;
  v_outro public.perfis_externos;
  v_id uuid;
begin
  select * into v_eu from public.perfis_externos where orgao_id = p_orgao and usuario_id = auth.uid();
  if v_eu.id is null then
    raise exception 'complete seu cadastro na Central de Atendimento' using errcode = '42501';
  end if;
  select * into v_outro from public.perfis_externos
  where orgao_id = p_orgao and documento = regexp_replace(coalesce(p_documento_representante, ''), '\D', '', 'g');
  if v_outro.id is null then
    raise exception 'não há cadastro na Central com esse CPF/CNPJ; peça que a pessoa crie a conta antes' using errcode = 'P0002';
  end if;
  if p_papel not in ('procurador', 'interessado') then
    raise exception 'escolha procurador ou interessado' using errcode = '23514';
  end if;
  insert into public.representacoes (orgao_id, representado_id, representante_id, papel, documento_id, poderes, origem, valido_ate)
  values (p_orgao, v_eu.id, v_outro.id, p_papel, p_documento, nullif(trim(p_poderes), ''), 'central', p_valido_ate)
  returning id into v_id;
  if p_documento is not null then
    perform public.registrar_movimentacao(p_documento, 'representacao',
      'Requerente autorizou ' || v_outro.nome || ' como ' || replace(p_papel, '_', ' ') || ' neste protocolo.');
  end if;
  return v_id;
end;
$$;

-- Revogação pelo representado, renúncia pelo representante, ou pela equipe do órgão.
create function public.revogar_representacao(p_representacao uuid, p_motivo text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.representacoes;
  v_externo boolean;
begin
  select * into v from public.representacoes where id = p_representacao for update;
  if v.id is null then
    raise exception 'representação não encontrada' using errcode = 'P0002';
  end if;
  v_externo := v.representado_id in (select public.meus_perfis_externos()) or v.representante_id in (select public.meus_perfis_externos());
  if not v_externo and not public.pode_editar(v.orgao_id) then
    raise exception 'sem permissão para revogar' using errcode = '42501';
  end if;
  if v.revogado_em is not null then
    raise exception 'já revogada' using errcode = '23514';
  end if;
  update public.representacoes
  set revogado_em = now(), revogado_por = auth.uid(), motivo_revogacao = nullif(trim(p_motivo), '')
  where id = v.id;
  if v.documento_id is not null then
    perform public.registrar_movimentacao(v.documento_id, 'representacao',
      'Representação revogada' || coalesce('. Motivo: ' || nullif(trim(p_motivo), ''), '') || '.');
  end if;
end;
$$;

-- Protocolos de quem eu represento.
create function public.central_protocolos_representados(p_orgao uuid)
returns table (
  id uuid, protocolo text, assunto text, representado text, papel text, situacao text, setor text,
  criado_em timestamptz, concluido boolean
)
language sql stable security definer set search_path = ''
as $$
  select d.id, d.protocolo, d.assunto, p.nome, r.papel, e.nome, s.nome, d.criado_em, not public.protocolo_aberto(d.id)
  from public.representacoes r
  join public.perfis_externos p on p.id = r.representado_id
  join public.documentos d on d.perfil_externo_id = r.representado_id and (r.documento_id is null or r.documento_id = d.id)
  join public.etapas e on e.id = d.etapa_id
  left join public.setores s on s.id = d.setor_id
  where r.orgao_id = p_orgao
    and r.representante_id in (select public.meus_perfis_externos())
    and r.revogado_em is null
    and (r.valido_ate is null or r.valido_ate >= (now() at time zone 'America/Sao_Paulo')::date)
  order by d.criado_em desc;
$$;

-- Representações que concedi e que recebi na Central (o externo não lê o cadastro dos outros).
create function public.central_minhas_representacoes(p_orgao uuid)
returns table (
  id uuid, sentido text, nome text, papel text, documento_id uuid, protocolo text, poderes text,
  origem text, valido_ate date, criado_em timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select r.id, case when r.representado_id in (select public.meus_perfis_externos()) then 'concedida' else 'recebida' end,
         case when r.representado_id in (select public.meus_perfis_externos()) then rep.nome else tit.nome end,
         r.papel, r.documento_id, d.protocolo, r.poderes, r.origem, r.valido_ate, r.criado_em
  from public.representacoes r
  join public.perfis_externos tit on tit.id = r.representado_id
  join public.perfis_externos rep on rep.id = r.representante_id
  left join public.documentos d on d.id = r.documento_id
  where r.orgao_id = p_orgao and r.revogado_em is null
    and (r.valido_ate is null or r.valido_ate >= (now() at time zone 'America/Sao_Paulo')::date)
    and (r.representado_id in (select public.meus_perfis_externos()) or r.representante_id in (select public.meus_perfis_externos()))
  order by r.criado_em desc;
$$;

-- Comprovante, detalhe e mensagens passam a aceitar o representante vigente.
create or replace function public.central_comprovante(p_documento uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', d.id,
    'protocolo', d.protocolo,
    'codigo_verificador', d.codigo_verificador,
    'criado_em', d.criado_em,
    'assunto', d.assunto,
    'servico', sv.nome,
    'tipo', t.nome,
    'numero', d.numero,
    'ano', d.ano,
    'sigla', t.sigla,
    'setor', s.nome,
    'forma_abertura', d.forma_abertura,
    'requerente', p.nome,
    'documento_requerente', p.documento,
    'vence_em', (select min(pz.vence_em) from public.documento_prazos pz where pz.documento_id = d.id and pz.concluido_em is null)
  )
  from public.documentos d
  join public.tipos_documento t on t.id = d.tipo_id
  left join public.servicos sv on sv.id = d.servico_id
  left join public.setores s on s.id = d.setor_id
  left join public.perfis_externos p on p.id = d.perfil_externo_id
  where d.id = p_documento
    and (public.e_requerente(d.id) or public.pode_ver_documento(d.id));
$$;

create or replace function public.central_protocolo(p_documento uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_resultado jsonb;
  v_titular boolean;
  v_rep public.representacoes;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.e_requerente(v_doc.id) then
    return null;
  end if;
  v_titular := v_doc.requerente_id = auth.uid();
  if not v_titular then
    v_rep := public.representacao_vigente(v_doc.id);
  end if;

  select public.central_comprovante(v_doc.id) || jsonb_build_object(
    'texto', v_doc.texto,
    'situacao', e.nome,
    'aberto', public.protocolo_aberto(v_doc.id),
    'encerrado_em', v_doc.encerrado_em,
    'arquivado_em', v_doc.arquivado_em,
    'titular', v_titular,
    'papel', v_rep.papel,
    'pode_interagir', public.pode_interagir_externo(v_doc.id),
    'setores', (
      select coalesce(jsonb_agg(distinct x.nome), '[]')
      from (
        select s.nome from public.setores s where s.id = v_doc.setor_id
        union select m.setor_nome from public.tramitacoes m where m.documento_id = v_doc.id and m.setor_nome is not null
        union select s.nome from public.documento_destinos dd join public.setores s on s.id = dd.setor_id where dd.documento_id = v_doc.id
      ) x
    ),
    'movimentacoes', (
      select coalesce(jsonb_agg(jsonb_build_object('data', m.criado_em, 'etapa', m.etapa_nome, 'setor', m.setor_nome, 'tipo', m.tipo) order by m.id), '[]')
      from public.tramitacoes m where m.documento_id = v_doc.id
        and m.tipo in ('tramitacao', 'encaminhamento', 'encerramento', 'reabertura', 'troca_assunto')
    ),
    'interacoes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'lado', i.lado, 'autor', case when i.lado = 'interno' then coalesce(i.setor_nome, 'Atendimento') else i.autor_nome end,
        'proprio', i.autor_id = auth.uid(),
        'texto', i.texto, 'criado_em', i.criado_em,
        'anexos', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.nome_arquivo, 'tamanho', a.tamanho) order by a.criado_em), '[]')
                   from public.anexos a where a.interacao_id = i.id and a.externo)
      ) order by i.id), '[]')
      from public.documento_interacoes i where i.documento_id = v_doc.id
    ),
    'anexos', (
      select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.nome_arquivo, 'tamanho', a.tamanho) order by a.criado_em), '[]')
      from public.anexos a where a.documento_id = v_doc.id and a.externo and a.interacao_id is null
    ),
    'representantes', case when v_titular then (
      select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'nome', p.nome, 'papel', r.papel, 'geral', r.documento_id is null) order by r.criado_em), '[]')
      from public.representacoes r join public.perfis_externos p on p.id = r.representante_id
      where r.representado_id = v_doc.perfil_externo_id and r.revogado_em is null and (r.documento_id is null or r.documento_id = v_doc.id)
    ) else '[]'::jsonb end,
    'avaliacao', (
      select jsonb_build_object('nota', av.nota, 'comentario', av.comentario, 'criado_em', av.criado_em)
      from public.documento_avaliacoes av where av.documento_id = v_doc.id
    )
  )
  into v_resultado
  from public.etapas e where e.id = v_doc.etapa_id;

  if v_titular then
    update public.documento_interacoes set lida_requerente_em = now()
    where documento_id = v_doc.id and lado = 'interno' and lida_requerente_em is null;
  end if;

  return v_resultado;
end;
$$;

create or replace function public.central_interagir(p_documento uuid, p_texto text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_nome text;
  v_rep public.representacoes;
  v_id bigint;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_interagir_externo(v_doc.id) then
    raise exception 'protocolo não encontrado' using errcode = '42501';
  end if;
  if not public.protocolo_aberto(v_doc.id) then
    raise exception 'protocolo concluído ou encerrado não recebe novas mensagens' using errcode = '23514';
  end if;
  perform public.conferir_limite_central(v_doc.orgao_id);
  if v_doc.requerente_id = auth.uid() then
    select nome into v_nome from public.perfis_externos where id = v_doc.perfil_externo_id;
  else
    v_rep := public.representacao_vigente(v_doc.id);
    select p.nome || ' (' || replace(v_rep.papel, '_', ' ') || ' de ' || o.nome || ')' into v_nome
    from public.perfis_externos p, public.perfis_externos o
    where p.id = v_rep.representante_id and o.id = v_rep.representado_id;
  end if;
  insert into public.documento_interacoes (orgao_id, documento_id, lado, autor_id, autor_nome, texto)
  values (v_doc.orgao_id, v_doc.id, 'externo', auth.uid(), coalesce(v_nome, 'Requerente'), trim(p_texto))
  returning id into v_id;
  return v_id;
end;
$$;

-- Registro de anexos: exige quem pode interagir; aceita o item exigido que o arquivo cumpre.
drop function public.central_registrar_anexos(uuid, bigint, jsonb);
create function public.central_registrar_anexos(p_documento uuid, p_interacao bigint, p_anexos jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_item jsonb;
  v_exig public.assunto_anexos;
  v_ext text;
  v_total int := 0;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_interagir_externo(v_doc.id) or not public.protocolo_aberto(v_doc.id) then
    raise exception 'protocolo não encontrado ou concluído' using errcode = '42501';
  end if;
  if p_interacao is not null and not exists (
    select 1 from public.documento_interacoes where id = p_interacao and documento_id = v_doc.id and autor_id = auth.uid()
  ) then
    raise exception 'mensagem de outro protocolo' using errcode = '23514';
  end if;
  if jsonb_array_length(coalesce(p_anexos, '[]')) > 10 then
    raise exception 'envie no máximo 10 arquivos por vez' using errcode = '23514';
  end if;
  for v_item in select * from jsonb_array_elements(coalesce(p_anexos, '[]')) loop
    if (v_item ->> 'caminho') not like v_doc.orgao_id || '/' || v_doc.id || '/central/%' then
      raise exception 'arquivo fora do protocolo' using errcode = '42501';
    end if;
    v_exig := null;
    if v_item ->> 'exigencia' is not null then
      select * into v_exig from public.assunto_anexos where id = (v_item ->> 'exigencia')::uuid and assunto_id = v_doc.assunto_id;
      if v_exig.id is null then
        raise exception 'documento exigido de outro assunto' using errcode = '23514';
      end if;
      v_ext := lower(substring(v_item ->> 'nome' from '\.([^.]+)$'));
      if cardinality(v_exig.extensoes) > 0 and (v_ext is null or not v_ext = any (v_exig.extensoes)) then
        raise exception '% aceita só arquivos %', v_exig.nome, array_to_string(v_exig.extensoes, ', ') using errcode = '23514';
      end if;
    end if;
    insert into public.anexos (orgao_id, documento_id, nome_arquivo, caminho, tipo_mime, tamanho, criado_por, interacao_id, externo, exigencia_id)
    values (v_doc.orgao_id, v_doc.id, left(v_item ->> 'nome', 255), v_item ->> 'caminho', v_item ->> 'tipo',
            (v_item ->> 'tamanho')::bigint, auth.uid(), p_interacao, true, v_exig.id);
    v_total := v_total + 1;
  end loop;
  return v_total;
end;
$$;

-- Só o titular avalia o atendimento.
create or replace function public.central_avaliar(p_documento uuid, p_nota int, p_comentario text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or v_doc.requerente_id is distinct from auth.uid() or auth.uid() is null then
    raise exception 'só o requerente avalia o atendimento' using errcode = '42501';
  end if;
  if public.protocolo_aberto(v_doc.id) then
    raise exception 'a avaliação fica disponível quando o atendimento for concluído' using errcode = '23514';
  end if;
  insert into public.documento_avaliacoes (documento_id, orgao_id, usuario_id, nota, comentario)
  values (v_doc.id, v_doc.orgao_id, auth.uid(), p_nota, nullif(trim(p_comentario), ''))
  on conflict (documento_id) do nothing;
  if not found then
    raise exception 'este atendimento já foi avaliado' using errcode = '23505';
  end if;
end;
$$;

-- Storage: quem pode interagir envia para a pasta central do protocolo aberto.
drop policy "protocolo: requerente envia para o próprio protocolo" on storage.objects;
create policy "protocolo: requerente envia para o próprio protocolo" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'protocolo'
    and (storage.foldername(name))[3] = 'central'
    and exists (
      select 1 from public.documentos d
      where d.orgao_id::text = (storage.foldername(name))[1]
        and d.id::text = (storage.foldername(name))[2]
        and public.pode_interagir_externo(d.id)
        and public.protocolo_aberto(d.id)
    )
  );

-- ---------------------------------------------------------------------------
-- RLS e permissões
-- ---------------------------------------------------------------------------

alter table public.assunto_anexos enable row level security;
alter table public.representacoes enable row level security;

create policy "documentos exigidos são públicos" on public.assunto_anexos
  for select to anon, authenticated
  using (public.orgao_publico(orgao_id));
create policy "administrador gerencia documentos exigidos" on public.assunto_anexos
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));

-- assuntos ficam visíveis ao público (a Central mostra os documentos exigidos de cada um)
create policy "assuntos ativos são públicos" on public.assuntos
  for select to anon, authenticated
  using (ativo and public.orgao_publico(orgao_id));

create policy "representado, representante e equipe veem a representação" on public.representacoes
  for select to authenticated
  using (
    representado_id in (select public.meus_perfis_externos())
    or representante_id in (select public.meus_perfis_externos())
    or public.is_membro(orgao_id)
  );
-- equipe registra a partir de procuração ou termo apresentado (origem atendente)
create policy "equipe registra representação conferida" on public.representacoes
  for insert to authenticated
  with check (public.pode_editar(orgao_id) and origem = 'atendente' and comprovante is not null and length(trim(comprovante)) > 3);
revoke update, delete, truncate on public.representacoes from anon, authenticated;
revoke all on public.representacoes from anon;

do $$
declare t text;
begin
  foreach t in array array['assunto_anexos', 'representacoes'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

revoke execute on function public.registrar_movimentacao(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.conferir_assunto_anexo() from public, anon, authenticated;
revoke execute on function public.aplicar_prazo_automatico() from public, anon, authenticated;
revoke execute on function public.historico_prazo() from public, anon, authenticated;
revoke execute on function public.conferir_troca_assunto() from public, anon, authenticated;
revoke execute on function public.travar_encerramento() from public, anon, authenticated;
revoke execute on function public.conferir_representacao() from public, anon, authenticated;
revoke execute on function public.central_abrir_protocolo(uuid, text, text) from public, anon;
revoke execute on function public.central_registrar_anexos(uuid, bigint, jsonb) from public, anon;
revoke execute on function public.alterar_assunto(uuid, uuid, text) from public, anon;
revoke execute on function public.encerrar_protocolo(uuid, boolean, text) from public, anon;
revoke execute on function public.central_autorizar_representante(uuid, text, text, uuid, text, date) from public, anon;
revoke execute on function public.revogar_representacao(uuid, text) from public, anon;
revoke execute on function public.central_protocolos_representados(uuid) from public, anon;
revoke execute on function public.central_minhas_representacoes(uuid) from public, anon;
revoke execute on function public.representacao_vigente(uuid) from public, anon;
revoke execute on function public.meus_perfis_externos() from public, anon;
