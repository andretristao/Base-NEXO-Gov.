-- NEXO Gov · Documentos administrativos (F2 da POC PREVINA)
-- Encaminhamento simultâneo a vários setores com conclusão individual, movimentações
-- numeradas e tipadas (despacho, resposta, encaminhamento), comunicação privada travada,
-- numeração geral/por tipo/por assunto/manual, setores emissores por tipo, roteamento
-- pelo assunto, código verificador público, circular informativa, respostas abertas ou
-- restritas, arquivamento por setor (manual ou por data) e silenciar avisos.
-- Depende de 20261224000001_plataforma_geral.sql.

-- ---------------------------------------------------------------------------
-- Tipos: numeração e setores emissores
-- ---------------------------------------------------------------------------

alter table public.tipos_documento
  add column numeracao text not null default 'tipo' check (numeracao in ('tipo', 'geral', 'assunto', 'manual')),
  -- nulo = qualquer setor emite; senão só quem atua num destes setores (ou a administração)
  add column setores_emissores uuid[];

comment on column public.tipos_documento.numeracao is
  'tipo: sequência própria do tipo; geral: sequência única do órgão; assunto: sequência por assunto; manual: informada por quem cria';

-- ---------------------------------------------------------------------------
-- Documentos: setor remetente, privado, informativo, arquivamento automático, código verificador
-- ---------------------------------------------------------------------------

alter table public.documentos
  add column setor_origem_id uuid references public.setores (id) on delete set null,
  add column privado boolean not null default false,
  add column informativa boolean not null default false,
  add column arquivar_em date,
  add column codigo_verificador text unique,
  -- sequência que gerou o número (tipo:<id>, geral, assunto:<id>, manual): o mesmo
  -- número pode repetir no tipo quando vem de sequências diferentes (ex.: por assunto)
  add column numeracao_chave text;

-- Preenchimento dos documentos existentes (inclusive publicados e arquivados): a marca de
-- tramitação libera a proteção de edição só durante esta migração.
select set_config('nexo.tramitando', 'sim', true);
update public.documentos set numeracao_chave = 'tipo:' || tipo_id where numeracao_chave is null;
alter table public.documentos drop constraint documentos_tipo_id_ano_numero_key;
create unique index documentos_numero_idx on public.documentos (tipo_id, ano, numero, numeracao_chave);

-- Código de 12 caracteres sem letras ambíguas (ex.: K7QM-3XPA-9TRD).
create function public.gerar_codigo_verificador()
returns text
language plpgsql volatile set search_path = ''
as $$
declare
  v_alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea := uuid_send(gen_random_uuid());
  -- bytes 6 e 8 do UUID v4 têm bits fixos (versão e variante): ficam de fora
  v_pos constant int[] := array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13];
  v_codigo text := '';
begin
  for i in 0..11 loop
    v_codigo := v_codigo || substr(v_alfabeto, (get_byte(v_bytes, v_pos[i + 1]) % length(v_alfabeto)) + 1, 1);
    if i in (3, 7) then v_codigo := v_codigo || '-'; end if;
  end loop;
  return v_codigo;
end;
$$;

update public.documentos set codigo_verificador = public.gerar_codigo_verificador() where codigo_verificador is null;
update public.documentos d set setor_origem_id = m.setor_id
from public.membros m where m.orgao_id = d.orgao_id and m.usuario_id = d.criado_por and d.setor_origem_id is null;
select set_config('nexo.tramitando', '', true);

create or replace function public.preparar_documento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tipo public.tipos_documento;
  v_etapa public.etapas;
  v_assunto public.assuntos;
  v_manual int := new.numero;
begin
  select * into v_tipo from public.tipos_documento where id = new.tipo_id;
  if v_tipo.id is null or v_tipo.orgao_id <> new.orgao_id then
    raise exception 'tipo de documento inválido para este órgão' using errcode = '23514';
  end if;
  if not v_tipo.ativo then
    raise exception 'tipo de documento inativo' using errcode = '23514';
  end if;
  if v_tipo.setores_emissores is not null and auth.uid() is not null
     and not public.tem_papel(new.orgao_id, array['administrador']::public.papel_orgao[])
     and not exists (select 1 from public.meus_setores(new.orgao_id) s where s = any (v_tipo.setores_emissores)) then
    raise exception 'seu setor não está autorizado a emitir %', v_tipo.nome using errcode = '42501';
  end if;

  select * into v_etapa from public.etapas
  where fluxo_id = v_tipo.fluxo_id
  order by ordem, criado_em
  limit 1;
  if v_etapa.id is null then
    raise exception 'o fluxo deste tipo não tem etapas' using errcode = '23514';
  end if;

  if new.assunto_id is not null then
    select * into v_assunto from public.assuntos where id = new.assunto_id and orgao_id = new.orgao_id;
    if v_assunto.id is null then
      raise exception 'assunto inválido para este órgão' using errcode = '23514';
    end if;
  end if;

  new.ano := extract(year from now() at time zone 'America/Sao_Paulo')::int;
  new.protocolo := new.ano || '/' || lpad(public.proximo_numero(new.orgao_id, 'protocolo', new.ano)::text, 6, '0');
  new.numeracao_chave := case v_tipo.numeracao
    when 'geral' then 'geral'
    when 'assunto' then 'assunto:' || coalesce(new.assunto_id::text, 'sem')
    when 'manual' then 'manual'
    else 'tipo:' || v_tipo.id
  end;
  new.numero := case v_tipo.numeracao
    when 'geral' then public.proximo_numero(new.orgao_id, 'geral', new.ano)
    when 'assunto' then public.proximo_numero(new.orgao_id, 'assunto:' || coalesce(new.assunto_id::text, 'sem'), new.ano)
    when 'manual' then v_manual
    else public.proximo_numero(new.orgao_id, 'tipo:' || v_tipo.id, new.ano)
  end;
  if v_tipo.numeracao = 'manual' and (new.numero is null or new.numero < 1) then
    raise exception 'informe o número do documento (numeração manual)' using errcode = '23514';
  end if;
  if v_tipo.numeracao = 'manual' and exists (
    select 1 from public.documentos where tipo_id = v_tipo.id and ano = new.ano and numero = new.numero
  ) then
    raise exception 'já existe % nº %/%', v_tipo.nome, new.numero, new.ano using errcode = '23505';
  end if;

  new.etapa_id := v_etapa.id;
  new.setor_origem_id := public.meu_setor(new.orgao_id);
  -- roteamento: setor da etapa; se a etapa não define, o setor do assunto; senão o de quem cria
  new.setor_id := coalesce(v_etapa.setor_id, v_assunto.setor_id, new.setor_origem_id);
  new.criado_por := auth.uid();
  new.responsavel_id := auth.uid();
  new.nivel_acesso := case
    when new.privado then 'sigiloso'::public.nivel_acesso
    else coalesce(new.nivel_acesso,
      case when v_tipo.publico then 'publico'::public.nivel_acesso else 'restrito'::public.nivel_acesso end)
  end;
  new.informativa := coalesce(new.informativa, false) and v_tipo.destinos_multiplos;
  new.codigo_verificador := public.gerar_codigo_verificador();
  new.publicado_em := null;
  new.arquivado_em := null;
  return new;
end;
$$;

-- Privado: nível e privacidade não mudam; informativa e código também não.
create function public.travar_privacidade()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.privado is distinct from old.privado
     or (old.privado and new.nivel_acesso is distinct from old.nivel_acesso)
     or new.codigo_verificador is distinct from old.codigo_verificador
     or new.setor_origem_id is distinct from old.setor_origem_id
     or new.informativa is distinct from old.informativa
     or new.numeracao_chave is distinct from old.numeracao_chave then
    raise exception 'comunicação privada, circular informativa e código verificador não podem ser alterados'
      using errcode = '42501';
  end if;
  -- não arquiva nem conclui enquanto algum setor envolvido tiver providência pendente
  if (new.arquivado_em is not null and old.arquivado_em is null)
     and exists (
       select 1 from public.documento_destinos dd
       where dd.documento_id = new.id and dd.concluido_em is null and dd.arquivado_em is null
         and not new.informativa
     ) then
    raise exception 'há setores envolvidos com providência pendente; conclua ou retire antes de arquivar'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger documentos_travar_privacidade before update on public.documentos
  for each row execute function public.travar_privacidade();

grant update (arquivar_em) on public.documentos to authenticated;
create index documentos_codigo_idx on public.documentos (replace(codigo_verificador, '-', ''));

-- Privado: só quem criou e o destinatário escolhido na criação. Ninguém mais entra.
create function public.conferir_acesso_privado()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = new.documento_id;
  if v_doc.privado
     and new.usuario_id is distinct from v_doc.criado_por
     and exists (select 1 from public.documento_acessos a where a.documento_id = v_doc.id and a.usuario_id <> v_doc.criado_por)
     and not exists (select 1 from public.documento_acessos a where a.documento_id = v_doc.id and a.usuario_id = new.usuario_id) then
    raise exception 'comunicação privada: só remetente e destinatário têm acesso' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger documento_acessos_privado before insert on public.documento_acessos
  for each row execute function public.conferir_acesso_privado();

-- ---------------------------------------------------------------------------
-- Setores envolvidos: situação individual, arquivamento e silenciar
-- ---------------------------------------------------------------------------

alter table public.documento_destinos
  add column origem text not null default 'destino' check (origem in ('destino', 'encaminhamento')),
  add column concluido_em timestamptz,
  add column concluido_por uuid references public.usuarios (id) on delete set null,
  add column arquivado_em timestamptz,
  add column arquivado_por uuid references public.usuarios (id) on delete set null;

create table public.documento_silenciados (
  documento_id uuid not null references public.documentos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade default auth.uid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  criado_em timestamptz not null default now(),
  primary key (documento_id, usuario_id)
);

-- ---------------------------------------------------------------------------
-- Movimentações numeradas e tipadas
-- ---------------------------------------------------------------------------

alter table public.tramitacoes
  add column numero int,
  add column tipo text not null default 'tramitacao'
    check (tipo in ('tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor')),
  add column setor_origem_id uuid references public.setores (id) on delete set null;

-- Numera o histórico existente; a trava de imutabilidade sai só durante este preenchimento.
alter table public.tramitacoes disable trigger tramitacoes_sem_alteracao;
update public.tramitacoes t set numero = n.rn
from (select id, row_number() over (partition by documento_id order by id) as rn from public.tramitacoes) n
where n.id = t.id;
alter table public.tramitacoes enable trigger tramitacoes_sem_alteracao;

create function public.numerar_movimentacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('mov:' || new.documento_id::text));
  select coalesce(max(numero), 0) + 1 into new.numero from public.tramitacoes where documento_id = new.documento_id;
  if new.setor_origem_id is null then
    select setor_id into new.setor_origem_id from public.documentos where id = new.documento_id;
  end if;
  return new;
end;
$$;

create trigger tramitacoes_numerar before insert on public.tramitacoes
  for each row execute function public.numerar_movimentacao();

alter table public.tramitacoes alter column numero set not null;
create unique index tramitacoes_numero_idx on public.tramitacoes (documento_id, numero);

-- Setores em que o usuário pode agir neste documento: o setor atual ou um setor envolvido.
create function public.pode_agir_no_setor(p_orgao uuid, p_setor uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.escrita_liberada(p_orgao) and public.pode_editar(p_orgao)
    and (p_setor in (select public.meus_setores(p_orgao)) or public.acesso_total(p_orgao)), false);
$$;

-- Encaminha o documento, sem tirá-lo do setor atual, a um ou mais setores.
create function public.encaminhar_setores(p_documento uuid, p_setores uuid[], p_despacho text default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_setor public.setores;
  v_novos int := 0;
  v_mov bigint;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null or not public.pode_ver_documento(v_doc.id) or not public.escrita_liberada(v_doc.orgao_id)
     or not public.pode_editar(v_doc.orgao_id) then
    raise exception 'sem permissão para encaminhar este documento' using errcode = '42501';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado não é encaminhado' using errcode = '23514';
  end if;
  if v_doc.informativa then
    raise exception 'circular meramente informativa não admite encaminhamento' using errcode = '23514';
  end if;
  if v_doc.privado then
    raise exception 'comunicação privada não é encaminhada a outros setores' using errcode = '23514';
  end if;
  if coalesce(array_length(p_setores, 1), 0) = 0 then
    raise exception 'escolha ao menos um setor' using errcode = '23514';
  end if;

  for v_setor in select * from public.setores where id = any (p_setores) and orgao_id = v_doc.orgao_id and ativo loop
    insert into public.documento_destinos (orgao_id, documento_id, setor_id, origem)
    values (v_doc.orgao_id, v_doc.id, v_setor.id, 'encaminhamento')
    on conflict (documento_id, setor_id) do update
      set concluido_em = null, concluido_por = null, arquivado_em = null, arquivado_por = null, ciente_em = null, ciente_por = null;
    insert into public.tramitacoes
      (orgao_id, documento_id, etapa_origem_id, etapa_destino_id, setor_destino_id, etapa_nome, setor_nome,
       despacho, usuario_id, tipo)
    select v_doc.orgao_id, v_doc.id, v_doc.etapa_id, v_doc.etapa_id, v_setor.id, e.nome, v_setor.nome,
           nullif(trim(p_despacho), ''), auth.uid(), 'encaminhamento'
    from public.etapas e where e.id = v_doc.etapa_id
    returning id into v_mov;
    v_novos := v_novos + 1;
  end loop;
  if v_novos = 0 then
    raise exception 'nenhum setor válido escolhido' using errcode = '23514';
  end if;
  return v_novos;
end;
$$;

-- Despacho, resposta ou conclusão de um setor envolvido, sem mexer no documento.
create function public.movimentar_no_setor(
  p_documento uuid, p_setor uuid, p_tipo text, p_texto text default null, p_concluir boolean default false
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_dest public.documento_destinos;
  v_setor public.setores;
  v_mov bigint;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null or not public.pode_ver_documento(v_doc.id) then
    raise exception 'documento não encontrado' using errcode = 'P0002';
  end if;
  if not public.pode_agir_no_setor(v_doc.orgao_id, p_setor) then
    raise exception 'você só movimenta documentos dos setores em que atua' using errcode = '42501';
  end if;
  if p_tipo not in ('despacho', 'resposta', 'reabertura_setor') then
    raise exception 'tipo de movimentação inválido' using errcode = '23514';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado não recebe despachos' using errcode = '23514';
  end if;
  if v_doc.informativa and p_tipo = 'resposta' then
    raise exception 'circular meramente informativa não admite respostas' using errcode = '23514';
  end if;
  select * into v_setor from public.setores where id = p_setor and orgao_id = v_doc.orgao_id;
  select * into v_dest from public.documento_destinos where documento_id = v_doc.id and setor_id = p_setor for update;
  if v_setor.id is null or (v_dest.id is null and v_doc.setor_id is distinct from p_setor) then
    raise exception 'este setor não está envolvido no documento' using errcode = '23514';
  end if;
  if nullif(trim(p_texto), '') is null and not p_concluir and p_tipo <> 'reabertura_setor' then
    raise exception 'escreva o despacho' using errcode = '23514';
  end if;

  insert into public.tramitacoes
    (orgao_id, documento_id, etapa_origem_id, etapa_destino_id, setor_destino_id, etapa_nome, setor_nome,
     despacho, usuario_id, tipo, setor_origem_id)
  select v_doc.orgao_id, v_doc.id, v_doc.etapa_id, v_doc.etapa_id, v_setor.id, e.nome, v_setor.nome,
         nullif(trim(p_texto), ''), auth.uid(),
         case when p_concluir then 'conclusao_setor' else p_tipo end, v_setor.id
  from public.etapas e where e.id = v_doc.etapa_id
  returning id into v_mov;

  if v_dest.id is not null and p_concluir then
    update public.documento_destinos set concluido_em = now(), concluido_por = auth.uid(),
      ciente_em = coalesce(ciente_em, now()), ciente_por = coalesce(ciente_por, auth.uid())
    where id = v_dest.id;
  elsif v_dest.id is not null and p_tipo = 'reabertura_setor' then
    update public.documento_destinos set concluido_em = null, concluido_por = null where id = v_dest.id;
  end if;
  return v_mov;
end;
$$;

-- Ciência numa circular informativa conclui a parte do setor.
create or replace function public.dar_ciencia(p_destino uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_dest public.documento_destinos;
  v_info boolean;
begin
  select * into v_dest from public.documento_destinos where id = p_destino for update;
  if v_dest.id is null or not public.pode_ver_documento(v_dest.documento_id)
     or not public.pode_agir_no_setor(v_dest.orgao_id, v_dest.setor_id) then
    raise exception 'só o setor de destino registra a ciência' using errcode = '42501';
  end if;
  if v_dest.ciente_em is not null then
    return;
  end if;
  select informativa into v_info from public.documentos where id = v_dest.documento_id;
  update public.documento_destinos
  set ciente_em = now(), ciente_por = auth.uid(),
      concluido_em = case when v_info then now() else concluido_em end,
      concluido_por = case when v_info then auth.uid() else concluido_por end
  where id = v_dest.id;
end;
$$;

-- Arquivar (ou desarquivar) a circular/documento recebido só na caixa do setor.
create function public.arquivar_no_setor(p_destino uuid, p_arquivar boolean default true)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_dest public.documento_destinos;
begin
  select * into v_dest from public.documento_destinos where id = p_destino for update;
  if v_dest.id is null or not public.pode_ver_documento(v_dest.documento_id)
     or not public.pode_agir_no_setor(v_dest.orgao_id, v_dest.setor_id) then
    raise exception 'só o setor de destino arquiva na própria caixa' using errcode = '42501';
  end if;
  update public.documento_destinos
  set arquivado_em = case when p_arquivar then now() end,
      arquivado_por = case when p_arquivar then auth.uid() end
  where id = v_dest.id;
end;
$$;

-- Setores envolvidos e situação de cada um (origem, atual, destinos e por onde passou).
create function public.setores_envolvidos(p_documento uuid)
returns table (
  setor_id uuid, nome text, sigla text, papel text, situacao text,
  ciente_em timestamptz, concluido_em timestamptz, arquivado_em timestamptz, destino_id uuid
)
language sql stable security definer set search_path = ''
as $$
  with d as (
    select * from public.documentos where id = p_documento and public.pode_ver_documento(p_documento)
  ), todos as (
    select d.setor_origem_id as setor_id, 1 as ordem from d where d.setor_origem_id is not null
    union select d.setor_id, 2 from d where d.setor_id is not null
    union select dd.setor_id, 3 from public.documento_destinos dd join d on dd.documento_id = d.id
    union select t.setor_destino_id, 4 from public.tramitacoes t join d on t.documento_id = d.id
      where t.setor_destino_id is not null
  ), unicos as (
    select setor_id, min(ordem) as ordem from todos group by setor_id
  )
  select s.id, s.nome, s.sigla,
    case
      when s.id = (select setor_id from d) then 'atual'
      when dd.id is not null then 'destino'
      when s.id = (select setor_origem_id from d) then 'remetente'
      else 'tramitou'
    end,
    case
      when (select arquivado_em from d) is not null then 'arquivado'
      when dd.arquivado_em is not null
        or ((select arquivar_em from d) is not null and (select arquivar_em from d) <= (now() at time zone 'America/Sao_Paulo')::date)
        then 'arquivado no setor'
      when dd.concluido_em is not null then 'concluído'
      when dd.id is not null then 'pendente'
      when s.id = (select setor_id from d) then 'em andamento'
      else 'tramitou'
    end,
    dd.ciente_em, dd.concluido_em, dd.arquivado_em, dd.id
  from unicos u
  join public.setores s on s.id = u.setor_id
  left join public.documento_destinos dd on dd.documento_id = p_documento and dd.setor_id = s.id
  order by u.ordem, s.nome;
$$;

-- ---------------------------------------------------------------------------
-- Respostas de circular: abertas (todos os envolvidos) ou restritas (autor + setor remetente)
-- ---------------------------------------------------------------------------

create table public.documento_respostas (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  setor_id uuid references public.setores (id) on delete set null,
  setor_nome text,
  autor_id uuid references public.usuarios (id) on delete set null default auth.uid(),
  autor_nome text,
  texto text not null check (length(trim(texto)) > 0),
  restrita boolean not null default false,
  criado_em timestamptz not null default now()
);

create index documento_respostas_doc_idx on public.documento_respostas (documento_id, criado_em);

create function public.preparar_resposta()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = new.documento_id;
  if v_doc.id is null or v_doc.orgao_id <> new.orgao_id then
    raise exception 'documento inválido' using errcode = '23514';
  end if;
  if v_doc.informativa then
    raise exception 'circular meramente informativa não admite respostas' using errcode = '23514';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado não recebe respostas' using errcode = '23514';
  end if;
  new.autor_id := auth.uid();
  new.criado_em := now();
  select coalesce(nullif(u.nome, ''), u.email) into new.autor_nome from public.usuarios u where u.id = auth.uid();
  if new.setor_id is null then
    new.setor_id := public.meu_setor(new.orgao_id);
  end if;
  if new.setor_id is not null and not (new.setor_id in (select public.meus_setores(new.orgao_id)) or public.acesso_total(new.orgao_id)) then
    raise exception 'responda por um setor em que você atua' using errcode = '42501';
  end if;
  select s.nome || ' (' || s.sigla || ')' into new.setor_nome from public.setores s where s.id = new.setor_id;
  return new;
end;
$$;

create trigger documento_respostas_preparar before insert on public.documento_respostas
  for each row execute function public.preparar_resposta();

create function public.pode_ver_resposta(p_orgao uuid, p_documento uuid, p_autor uuid, p_restrita boolean)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.pode_ver_documento(p_documento) and (
    not p_restrita
    or p_autor = auth.uid()
    or exists (
      select 1 from public.documentos d
      where d.id = p_documento
        and (d.criado_por = auth.uid() or d.setor_origem_id in (select public.meus_setores(p_orgao)))
    )
    or public.eh_auditor(p_orgao)
    or public.is_superadmin()
  ), false);
$$;

-- ---------------------------------------------------------------------------
-- Autenticidade pública pelo código verificador (respeita sigilo e LGPD)
-- ---------------------------------------------------------------------------

create function public.verificar_autenticidade(p_codigo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'orgao', o.nome,
    'orgao_slug', o.slug,
    'tipo', t.nome,
    'numero', d.numero,
    'ano', d.ano,
    'protocolo', d.protocolo,
    'emitido_em', d.criado_em,
    'situacao', case when d.arquivado_em is not null then 'arquivado'
                     when d.publicado_em is not null then 'publicado' else 'em tramitação' end,
    'nivel_acesso', d.nivel_acesso,
    -- assunto e link só para documento público; restrito e sigiloso mostram apenas a existência
    'assunto', case when d.nivel_acesso = 'publico' then d.assunto end,
    'documento_id', case when d.nivel_acesso = 'publico' and d.publicado_em is not null then d.id end
  )
  from public.documentos d
  join public.orgaos o on o.id = d.orgao_id and o.ativo
  join public.tipos_documento t on t.id = d.tipo_id
  where replace(d.codigo_verificador, '-', '') = upper(regexp_replace(trim(p_codigo), '[^A-Za-z0-9]', '', 'g'))
  limit 1;
$$;

grant execute on function public.verificar_autenticidade(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS, grants e auditoria
-- ---------------------------------------------------------------------------

alter table public.documento_silenciados enable row level security;
alter table public.documento_respostas enable row level security;

create policy "cada um vê o que silenciou" on public.documento_silenciados
  for select to authenticated using (usuario_id = auth.uid());
create policy "cada um silencia o que vê" on public.documento_silenciados
  for insert to authenticated
  with check (usuario_id = auth.uid() and public.pode_ver_documento(documento_id)
    and orgao_id = (select d.orgao_id from public.documentos d where d.id = documento_id));
create policy "cada um volta a receber avisos" on public.documento_silenciados
  for delete to authenticated using (usuario_id = auth.uid());

create policy "autorizados veem as respostas" on public.documento_respostas
  for select to authenticated using (public.pode_ver_resposta(orgao_id, documento_id, autor_id, restrita));
create policy "envolvidos respondem" on public.documento_respostas
  for insert to authenticated
  with check (public.escrita_liberada(orgao_id) and public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id));
revoke update, delete on public.documento_respostas from anon, authenticated;

grant update (numeracao, setores_emissores) on public.tipos_documento to authenticated;

revoke execute on function public.encaminhar_setores(uuid, uuid[], text) from public, anon;
revoke execute on function public.movimentar_no_setor(uuid, uuid, text, text, boolean) from public, anon;
revoke execute on function public.arquivar_no_setor(uuid, boolean) from public, anon;
revoke execute on function public.setores_envolvidos(uuid) from public, anon;
revoke execute on function public.pode_agir_no_setor(uuid, uuid) from public, anon;
revoke execute on function public.pode_ver_resposta(uuid, uuid, uuid, boolean) from public, anon;
revoke execute on function public.gerar_codigo_verificador() from public, anon, authenticated;
grant execute on function public.encaminhar_setores(uuid, uuid[], text) to authenticated;
grant execute on function public.movimentar_no_setor(uuid, uuid, text, text, boolean) to authenticated;
grant execute on function public.arquivar_no_setor(uuid, boolean) to authenticated;
grant execute on function public.setores_envolvidos(uuid) to authenticated;

create trigger auditar_documento_respostas after insert or update or delete on public.documento_respostas
  for each row execute function public.auditar();
