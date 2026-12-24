-- NEXO Gov · Núcleo GED (M1 Bandeirante)
-- Organograma hierárquico, lotação e cargo dos usuários, limite de usuários por órgão,
-- comunicação institucional (memorando, ofício, circular, despacho, parecer), destinatários,
-- responsável e prazo na tramitação, confirmação de leitura, nível de acesso (público,
-- restrito, sigiloso) com lista de autorizados, e modelos de documento.
-- Depende de 20261022000001_base_multitenant.sql e 20261023000001_protocolo.sql.

-- ---------------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------------

create type public.nivel_acesso as enum ('publico', 'restrito', 'sigiloso');
create type public.prioridade_documento as enum ('normal', 'urgente');

-- ---------------------------------------------------------------------------
-- Organograma e usuários
-- ---------------------------------------------------------------------------

alter table public.setores
  add column pai_id uuid references public.setores (id) on delete set null,
  add column responsavel_id uuid references public.usuarios (id) on delete set null,
  add column ramal text,
  add column email text,
  add constraint setores_pai_diferente check (pai_id is null or pai_id <> id);

create index setores_pai_idx on public.setores (pai_id);

alter table public.membros
  add column setor_id uuid references public.setores (id) on delete set null,
  add column cargo text;

-- Contratos por quantidade de usuários internos (ex.: Bandeirante/SC, 60). Nulo = sem limite.
alter table public.orgaos
  add column limite_usuarios int check (limite_usuarios is null or limite_usuarios > 0);

-- ---------------------------------------------------------------------------
-- Documentos: comunicação institucional, responsável, prazo e sigilo
-- ---------------------------------------------------------------------------

alter table public.tipos_documento
  -- circular: vários setores de destino, cada um dá ciência
  add column destinos_multiplos boolean not null default false,
  -- ofício: destinatário fora da plataforma
  add column destinatario_externo boolean not null default false;

alter table public.documentos
  add column nivel_acesso public.nivel_acesso,
  add column prioridade public.prioridade_documento not null default 'normal',
  add column prazo date,
  add column responsavel_id uuid references public.usuarios (id) on delete set null,
  add column destinatario text;

-- Documentos que já existem: público se o tipo é público, senão restrito.
update public.documentos d
set nivel_acesso = case when t.publico then 'publico'::public.nivel_acesso else 'restrito'::public.nivel_acesso end
from public.tipos_documento t
where t.id = d.tipo_id;

alter table public.documentos alter column nivel_acesso set not null;

create index documentos_responsavel_idx on public.documentos (responsavel_id) where arquivado_em is null;
create index documentos_setor_idx on public.documentos (orgao_id, setor_id) where arquivado_em is null;
create index documentos_prazo_idx on public.documentos (orgao_id, prazo) where prazo is not null and arquivado_em is null;

alter table public.tramitacoes
  add column usuario_destino_id uuid references public.usuarios (id) on delete set null,
  add column usuario_destino_nome text,
  add column prazo date;

-- Usuários autorizados a ver um documento sigiloso (além do autor e do responsável atual).
create table public.documento_acessos (
  documento_id uuid not null references public.documentos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  concedido_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now(),
  primary key (documento_id, usuario_id)
);

-- Setores de destino (circular) e ciência de cada um.
create table public.documento_destinos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  setor_id uuid not null references public.setores (id) on delete cascade,
  ciente_em timestamptz,
  ciente_por uuid references public.usuarios (id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (documento_id, setor_id)
);

create index documento_destinos_setor_idx on public.documento_destinos (setor_id) where ciente_em is null;

-- Quem abriu o documento e quando (primeira e última leitura).
create table public.leituras (
  documento_id uuid not null references public.documentos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  primeira_em timestamptz not null default now(),
  ultima_em timestamptz not null default now(),
  primary key (documento_id, usuario_id)
);

-- Modelos de texto por tipo (e opcionalmente por setor).
create table public.modelos_documento (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  tipo_id uuid references public.tipos_documento (id) on delete cascade,
  setor_id uuid references public.setores (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  assunto text,
  texto text not null default '',
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

-- ---------------------------------------------------------------------------
-- Funções de acesso
-- ---------------------------------------------------------------------------

create function public.meu_setor(p_orgao uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.setor_id from public.membros m
  where m.orgao_id = p_orgao and m.usuario_id = auth.uid() and m.ativo;
$$;

-- Membro do órgão vê documentos restritos e públicos; sigiloso só autor, responsável atual
-- e usuários autorizados (nem administrador nem equipe NEXO veem sem autorização).
-- Versão por colunas: usada nas políticas da própria tabela documentos, porque no
-- insert ... returning a linha nova ainda não é visível para uma busca por id.
create function public.pode_ver_linha_documento(
  p_orgao uuid, p_documento uuid, p_nivel public.nivel_acesso, p_criado_por uuid, p_responsavel uuid
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_membro(p_orgao)
    and (
      p_nivel is distinct from 'sigiloso'
      or p_criado_por = auth.uid()
      or p_responsavel = auth.uid()
      or exists (select 1 from public.documento_acessos a where a.documento_id = p_documento and a.usuario_id = auth.uid())
    );
$$;

create function public.pode_ver_documento(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documentos d
    where d.id = p_documento
      and public.pode_ver_linha_documento(d.orgao_id, d.id, d.nivel_acesso, d.criado_por, d.responsavel_id)
  );
$$;

create or replace function public.documento_publico(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.documentos d
    join public.tipos_documento t on t.id = d.tipo_id
    join public.orgaos o on o.id = d.orgao_id
    where d.id = p_documento and d.publicado_em is not null and t.publico
      and d.nivel_acesso = 'publico' and o.ativo
  );
$$;

-- ---------------------------------------------------------------------------
-- Gatilhos
-- ---------------------------------------------------------------------------

-- Numera e posiciona como antes; agora também define nível de acesso, setor do autor
-- (quando a etapa inicial não tem setor) e o autor como responsável.
create or replace function public.preparar_documento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tipo public.tipos_documento;
  v_etapa public.etapas;
begin
  select * into v_tipo from public.tipos_documento where id = new.tipo_id;
  if v_tipo.id is null or v_tipo.orgao_id <> new.orgao_id then
    raise exception 'tipo de documento inválido para este órgão' using errcode = '23514';
  end if;
  if not v_tipo.ativo then
    raise exception 'tipo de documento inativo' using errcode = '23514';
  end if;

  select * into v_etapa from public.etapas
  where fluxo_id = v_tipo.fluxo_id
  order by ordem, criado_em
  limit 1;
  if v_etapa.id is null then
    raise exception 'o fluxo deste tipo não tem etapas' using errcode = '23514';
  end if;

  new.ano := extract(year from now() at time zone 'America/Sao_Paulo')::int;
  new.protocolo := new.ano || '/' || lpad(public.proximo_numero(new.orgao_id, 'protocolo', new.ano)::text, 6, '0');
  new.numero := public.proximo_numero(new.orgao_id, 'tipo:' || v_tipo.id, new.ano);
  new.etapa_id := v_etapa.id;
  new.setor_id := coalesce(v_etapa.setor_id, public.meu_setor(new.orgao_id));
  new.criado_por := auth.uid();
  new.responsavel_id := auth.uid();
  new.nivel_acesso := coalesce(
    new.nivel_acesso,
    case when v_tipo.publico then 'publico'::public.nivel_acesso else 'restrito'::public.nivel_acesso end
  );
  new.publicado_em := null;
  new.arquivado_em := null;
  return new;
end;
$$;

-- Responsável também só muda pela tramitação.
create or replace function public.proteger_documento()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if coalesce(current_setting('nexo.tramitando', true), '') = 'sim' then
    return new;
  end if;
  if new.protocolo is distinct from old.protocolo
     or new.numero is distinct from old.numero
     or new.ano is distinct from old.ano
     or new.tipo_id is distinct from old.tipo_id
     or new.orgao_id is distinct from old.orgao_id
     or new.etapa_id is distinct from old.etapa_id
     or new.setor_id is distinct from old.setor_id
     or new.responsavel_id is distinct from old.responsavel_id
     or new.publicado_em is distinct from old.publicado_em
     or new.arquivado_em is distinct from old.arquivado_em
     or new.criado_por is distinct from old.criado_por then
    raise exception 'use a tramitação para mudar etapa, setor, responsável ou publicação' using errcode = '42501';
  end if;
  if old.publicado_em is not null or old.arquivado_em is not null then
    raise exception 'documento publicado ou arquivado não pode ser editado' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Tramitação com usuário responsável e prazo. Substitui a versão de 4 parâmetros
-- (chamadas antigas continuam valendo: os novos parâmetros são opcionais).
drop function public.tramitar_documento(uuid, uuid, uuid, text);

create function public.tramitar_documento(
  p_documento uuid,
  p_etapa uuid,
  p_setor uuid default null,
  p_despacho text default null,
  p_usuario uuid default null,
  p_prazo date default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_fluxo uuid;
  v_etapa public.etapas;
  v_setor public.setores;
  v_usuario public.usuarios;
  -- auth.uid() nulo só acontece com service role (seed); anon não tem execute
  v_sistema boolean := auth.uid() is null;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null
     or not (v_sistema or (public.pode_editar(v_doc.orgao_id) and public.pode_ver_documento(v_doc.id))) then
    raise exception 'sem permissão para tramitar este documento' using errcode = '42501';
  end if;

  select fluxo_id into v_fluxo from public.tipos_documento where id = v_doc.tipo_id;
  select * into v_etapa from public.etapas where id = p_etapa;
  if v_etapa.id is null or v_etapa.fluxo_id <> v_fluxo then
    raise exception 'etapa não pertence ao fluxo deste documento' using errcode = '23514';
  end if;
  if v_etapa.id = v_doc.etapa_id and p_setor is not distinct from v_doc.setor_id
     and p_usuario is not distinct from v_doc.responsavel_id then
    raise exception 'o documento já está nesta etapa' using errcode = '23514';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado não tramita' using errcode = '23514';
  end if;
  if v_doc.publicado_em is not null and v_etapa.natureza <> 'arquivamento' then
    raise exception 'documento publicado só pode ser arquivado' using errcode = '23514';
  end if;
  if v_etapa.natureza = 'conclusao' and not v_sistema
     and not public.tem_papel(v_doc.orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) then
    raise exception 'somente gestor ou administrador publica documentos' using errcode = '42501';
  end if;

  select * into v_setor from public.setores
  where id = coalesce(p_setor, v_etapa.setor_id) and orgao_id = v_doc.orgao_id;
  if p_setor is not null and v_setor.id is null then
    raise exception 'setor inválido' using errcode = '23514';
  end if;

  if p_usuario is not null then
    select u.* into v_usuario from public.usuarios u
    join public.membros m on m.usuario_id = u.id and m.orgao_id = v_doc.orgao_id and m.ativo
    where u.id = p_usuario;
    if v_usuario.id is null then
      raise exception 'o responsável precisa ser usuário ativo deste órgão' using errcode = '23514';
    end if;
    -- sigiloso: quem recebe passa a ter acesso permanente (registro na lista de autorizados)
    if v_doc.nivel_acesso = 'sigiloso' then
      insert into public.documento_acessos (documento_id, usuario_id, orgao_id)
      values (v_doc.id, v_usuario.id, v_doc.orgao_id)
      on conflict do nothing;
    end if;
  end if;

  perform set_config('nexo.tramitando', 'sim', true);
  update public.documentos
  set etapa_id = v_etapa.id,
      setor_id = v_setor.id,
      responsavel_id = v_usuario.id,
      prazo = coalesce(p_prazo, prazo),
      publicado_em = case when v_etapa.natureza = 'conclusao' then now() else publicado_em end,
      arquivado_em = case when v_etapa.natureza = 'arquivamento' then now() else arquivado_em end
  where id = v_doc.id;
  perform set_config('nexo.tramitando', '', true);

  insert into public.tramitacoes
    (orgao_id, documento_id, etapa_origem_id, etapa_destino_id, setor_destino_id, etapa_nome, setor_nome,
     despacho, usuario_id, usuario_destino_id, usuario_destino_nome, prazo)
  values
    (v_doc.orgao_id, v_doc.id, v_doc.etapa_id, v_etapa.id, v_setor.id, v_etapa.nome, v_setor.nome,
     nullif(trim(p_despacho), ''), auth.uid(), v_usuario.id, nullif(coalesce(v_usuario.nome, v_usuario.email), ''), p_prazo);
end;
$$;

-- Setor pai, responsável e lotação sempre no mesmo órgão; organograma sem ciclos.
create function public.conferir_organograma()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'setores' then
    if new.pai_id is not null then
      if not exists (select 1 from public.setores where id = new.pai_id and orgao_id = new.orgao_id) then
        raise exception 'setor superior de outro órgão' using errcode = '23514';
      end if;
      if exists (
        with recursive acima as (
          select id, pai_id from public.setores where id = new.pai_id
          union all
          select s.id, s.pai_id from public.setores s join acima a on s.id = a.pai_id
        )
        select 1 from acima where id = new.id
      ) then
        raise exception 'o setor não pode ficar subordinado a ele mesmo' using errcode = '23514';
      end if;
    end if;
    if new.responsavel_id is not null
       and not exists (select 1 from public.membros where usuario_id = new.responsavel_id and orgao_id = new.orgao_id) then
      raise exception 'o responsável precisa ser usuário deste órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'membros' then
    if new.setor_id is not null
       and not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id) then
      raise exception 'setor de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name in ('documento_acessos', 'leituras') then
    if not exists (select 1 from public.documentos where id = new.documento_id and orgao_id = new.orgao_id)
       or not exists (select 1 from public.membros where usuario_id = new.usuario_id and orgao_id = new.orgao_id) then
      raise exception 'documento ou usuário de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'documento_destinos' then
    if not exists (select 1 from public.documentos where id = new.documento_id and orgao_id = new.orgao_id)
       or not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id) then
      raise exception 'documento ou setor de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'modelos_documento' then
    if (new.tipo_id is not null and not exists (select 1 from public.tipos_documento where id = new.tipo_id and orgao_id = new.orgao_id))
       or (new.setor_id is not null and not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id)) then
      raise exception 'tipo ou setor de outro órgão' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger setores_organograma before insert or update on public.setores
  for each row execute function public.conferir_organograma();
create trigger membros_lotacao before insert or update on public.membros
  for each row execute function public.conferir_organograma();
create trigger acessos_mesmo_orgao before insert or update on public.documento_acessos
  for each row execute function public.conferir_organograma();
create trigger leituras_mesmo_orgao before insert or update on public.leituras
  for each row execute function public.conferir_organograma();
create trigger destinos_mesmo_orgao before insert or update on public.documento_destinos
  for each row execute function public.conferir_organograma();
create trigger modelos_mesmo_orgao before insert or update on public.modelos_documento
  for each row execute function public.conferir_organograma();

-- Limite contratual de usuários internos ativos.
create function public.conferir_limite_usuarios()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_limite int;
  v_ativos int;
begin
  if not new.ativo or (tg_op = 'UPDATE' and old.ativo) then
    return new;
  end if;
  select limite_usuarios into v_limite from public.orgaos where id = new.orgao_id;
  if v_limite is null then
    return new;
  end if;
  select count(*) into v_ativos from public.membros
  where orgao_id = new.orgao_id and ativo and usuario_id <> new.usuario_id;
  if v_ativos >= v_limite then
    raise exception 'limite de % usuários ativos atingido; desative alguém antes', v_limite using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger membros_limite before insert or update on public.membros
  for each row execute function public.conferir_limite_usuarios();

-- Só a equipe NEXO muda o limite contratual.
create or replace function public.proteger_campos_orgao()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not public.is_superadmin() and auth.uid() is not null and (
       new.slug is distinct from old.slug
    or new.dominio is distinct from old.dominio
    or new.ativo is distinct from old.ativo
    or new.exigir_2fa is distinct from old.exigir_2fa
    or new.tipo is distinct from old.tipo
    or new.limite_usuarios is distinct from old.limite_usuarios
  ) then
    raise exception 'campo reservado à equipe NEXO' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Auditoria sem o conteúdo de documentos sigilosos: registra quem fez o quê, não o texto.
create or replace function public.auditar()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_antes jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_depois jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_linha jsonb := coalesce(v_depois, v_antes);
  v_orgao uuid;
  v_registro text;
  v_sigiloso boolean := false;
begin
  if tg_table_name = 'orgaos' then
    v_orgao := (v_linha ->> 'id')::uuid;
  else
    v_orgao := (v_linha ->> 'orgao_id')::uuid;
  end if;

  if tg_table_name = 'documentos' then
    v_sigiloso := v_linha ->> 'nivel_acesso' = 'sigiloso'
      or coalesce(v_antes ->> 'nivel_acesso', '') = 'sigiloso';
  elsif tg_table_name in ('tramitacoes', 'anexos') then
    v_sigiloso := exists (
      select 1 from public.documentos d
      where d.id = (v_linha ->> 'documento_id')::uuid and d.nivel_acesso = 'sigiloso'
    );
  end if;
  if v_sigiloso then
    v_antes := v_antes - 'assunto' - 'interessado' - 'texto' - 'destinatario' - 'despacho' - 'nome_arquivo';
    v_depois := v_depois - 'assunto' - 'interessado' - 'texto' - 'destinatario' - 'despacho' - 'nome_arquivo';
  end if;

  v_registro := coalesce(
    v_linha ->> 'id',
    concat_ws(':', coalesce(v_linha ->> 'documento_id', v_linha ->> 'orgao_id'), v_linha ->> 'usuario_id')
  );

  insert into public.auditoria
    (orgao_id, usuario_id, acao, tabela, registro_id, dados_antes, dados_depois, detalhes, ip, user_agent)
  values (
    v_orgao,
    auth.uid(),
    lower(tg_op),
    tg_table_schema || '.' || tg_table_name,
    v_registro,
    v_antes,
    v_depois,
    case when v_sigiloso then '{"sigiloso": true}'::jsonb end,
    split_part(coalesce(public.cabecalho_requisicao('x-forwarded-for'), ''), ',', 1),
    public.cabecalho_requisicao('user-agent')
  );

  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['documento_acessos', 'documento_destinos', 'modelos_documento'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

create trigger modelos_atualizado before update on public.modelos_documento
  for each row execute function public.tocar_atualizado_em();

-- ---------------------------------------------------------------------------
-- Ações por RPC
-- ---------------------------------------------------------------------------

-- Registra a leitura ao abrir o documento (primeira e última).
create function public.registrar_leitura(p_documento uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_orgao uuid;
begin
  if auth.uid() is null or not public.pode_ver_documento(p_documento) then
    return;
  end if;
  select orgao_id into v_orgao from public.documentos where id = p_documento;
  if public.is_superadmin() and public.papel_no_orgao(v_orgao) is null then
    return; -- suporte da equipe NEXO não conta como leitura do órgão
  end if;
  insert into public.leituras (documento_id, usuario_id, orgao_id)
  values (p_documento, auth.uid(), v_orgao)
  on conflict (documento_id, usuario_id) do update set ultima_em = now();
end;
$$;

-- Ciência de circular pelo setor do usuário (ou por quem tem papel de gestão).
create function public.dar_ciencia(p_destino uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_dest public.documento_destinos;
begin
  select * into v_dest from public.documento_destinos where id = p_destino for update;
  if v_dest.id is null or not public.pode_ver_documento(v_dest.documento_id)
     or not public.escrita_liberada(v_dest.orgao_id)
     or not (
       public.meu_setor(v_dest.orgao_id) = v_dest.setor_id
       or public.tem_papel(v_dest.orgao_id, array['administrador', 'gestor']::public.papel_orgao[])
     ) then
    raise exception 'só o setor de destino registra a ciência' using errcode = '42501';
  end if;
  if v_dest.ciente_em is not null then
    return;
  end if;
  update public.documento_destinos set ciente_em = now(), ciente_por = auth.uid() where id = v_dest.id;
end;
$$;

-- Prepara comunicação institucional num órgão já configurado (idempotente:
-- não duplica siglas nem o fluxo).
create function public.configurar_comunicacao(p_orgao uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_fluxo uuid;
  v_parecer uuid;
begin
  if auth.uid() is not null and not public.pode_configurar(p_orgao) then
    raise exception 'sem permissão para configurar este órgão' using errcode = '42501';
  end if;

  select id into v_fluxo from public.fluxos where orgao_id = p_orgao and nome = 'Comunicação interna';
  if v_fluxo is null then
    insert into public.fluxos (orgao_id, nome, descricao)
    values (p_orgao, 'Comunicação interna', 'Memorandos, circulares, ofícios e despachos: tramitação livre entre setores')
    returning id into v_fluxo;
    insert into public.etapas (orgao_id, fluxo_id, nome, ordem, natureza, setor_id) values
      (p_orgao, v_fluxo, 'Em elaboração', 1, 'andamento', null),
      (p_orgao, v_fluxo, 'Em tramitação', 2, 'andamento', null),
      (p_orgao, v_fluxo, 'Respondido', 3, 'andamento', null),
      (p_orgao, v_fluxo, 'Concluído e arquivado', 4, 'arquivamento', null);
  end if;

  select id into v_parecer from public.fluxos where orgao_id = p_orgao and nome = 'Parecer';
  if v_parecer is null then
    insert into public.fluxos (orgao_id, nome, descricao)
    values (p_orgao, 'Parecer', 'Pareceres técnicos e jurídicos') returning id into v_parecer;
    insert into public.etapas (orgao_id, fluxo_id, nome, ordem, natureza, setor_id) values
      (p_orgao, v_parecer, 'Em elaboração', 1, 'andamento', null),
      (p_orgao, v_parecer, 'Em revisão', 2, 'andamento', null),
      (p_orgao, v_parecer, 'Emitido', 3, 'conclusao', null),
      (p_orgao, v_parecer, 'Arquivado', 4, 'arquivamento', null);
  end if;

  -- Memorando e ofício criados pelo modelo padrão antigo (fluxo Administrativo) passam
  -- para a comunicação interna enquanto ainda não têm documentos.
  update public.tipos_documento t
  set fluxo_id = v_fluxo, destinatario_externo = (t.sigla = 'OF'), publico = false
  where t.orgao_id = p_orgao and t.sigla in ('MEM', 'OF') and t.fluxo_id <> v_fluxo
    and not exists (select 1 from public.documentos d where d.tipo_id = t.id);

  insert into public.tipos_documento
    (orgao_id, nome, sigla, categoria, fluxo_id, publico, destinos_multiplos, destinatario_externo)
  select p_orgao, v.nome, v.sigla, 'administrativo', case when v.sigla = 'PAR' then v_parecer else v_fluxo end,
         false, v.multiplos, v.externo
  from (values
    ('Memorando', 'MEM', false, false),
    ('Ofício', 'OF', false, true),
    ('Circular', 'CIRC', true, false),
    ('Despacho', 'DESP', false, false),
    ('Parecer', 'PAR', false, false)
  ) as v(nome, sigla, multiplos, externo)
  where not exists (select 1 from public.tipos_documento t where t.orgao_id = p_orgao and t.sigla = v.sigla);

  -- Modelos básicos, só se o órgão ainda não tem nenhum.
  if not exists (select 1 from public.modelos_documento where orgao_id = p_orgao) then
    insert into public.modelos_documento (orgao_id, tipo_id, nome, assunto, texto)
    select p_orgao, t.id, m.nome, m.assunto, m.texto
    from (values
      ('MEM', 'Memorando: solicitação', 'Solicitação de providências',
       E'Prezados(as),\n\nSolicitamos as providências necessárias quanto a {assunto}.\n\nAtenciosamente,\n\n{usuario}\n{cargo}\n{setor}'),
      ('OF', 'Ofício: encaminhamento', 'Encaminhamento de documentos',
       E'{municipio}, {data}.\n\nSenhor(a),\n\nEncaminhamos a Vossa Senhoria, para conhecimento e providências, {assunto}.\n\nColocamo-nos à disposição para esclarecimentos.\n\nAtenciosamente,\n\n{usuario}\n{cargo}'),
      ('CIRC', 'Circular: comunicado geral', 'Comunicado aos setores',
       E'Aos setores da {orgao},\n\nComunicamos que {assunto}.\n\nPedimos a gentileza de registrar a ciência nesta circular.\n\n{usuario}\n{setor}'),
      ('DESP', 'Despacho: encaminhamento', 'Encaminhamento para análise',
       E'Encaminhe-se ao setor competente para análise e manifestação no prazo de 5 (cinco) dias úteis.\n\n{usuario}\n{cargo}'),
      ('PAR', 'Parecer: estrutura padrão', 'Parecer sobre',
       E'I. RELATÓRIO\n\n\nII. FUNDAMENTAÇÃO\n\n\nIII. CONCLUSÃO\n\nÉ o parecer, salvo melhor juízo.\n\n{municipio}, {data}.\n\n{usuario}\n{cargo}')
    ) as m(sigla, nome, assunto, texto)
    join public.tipos_documento t on t.orgao_id = p_orgao and t.sigla = m.sigla;
  end if;
end;
$$;

-- Usuários do órgão com lotação, cargo e último acesso (só gestão do órgão).
create function public.usuarios_do_orgao(p_orgao uuid)
returns table (
  usuario_id uuid, nome text, email text, papel public.papel_orgao, ativo boolean,
  setor_id uuid, cargo text, criado_em timestamptz, ultimo_acesso timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select m.usuario_id, u.nome, u.email, m.papel, m.ativo, m.setor_id, m.cargo, m.criado_em, a.last_sign_in_at
  from public.membros m
  join public.usuarios u on u.id = m.usuario_id
  left join auth.users a on a.id = m.usuario_id
  where m.orgao_id = p_orgao
    and public.is_membro(p_orgao)
  order by u.nome, u.email;
$$;

-- Lista de pessoas para escolher responsável/autorizados (nome, setor e cargo; sem e-mail).
create function public.pessoas_do_orgao(p_orgao uuid)
returns table (usuario_id uuid, nome text, setor_id uuid, cargo text)
language sql stable security definer set search_path = ''
as $$
  select m.usuario_id, coalesce(nullif(u.nome, ''), u.email), m.setor_id, m.cargo
  from public.membros m
  join public.usuarios u on u.id = m.usuario_id
  where m.orgao_id = p_orgao and m.ativo and public.is_membro(p_orgao)
  order by 2;
$$;

-- Consulta pública não revela documentos sigilosos.
create or replace function public.consultar_protocolo(p_orgao uuid, p_protocolo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', case when public.documento_publico(d.id) then d.id end,
    'protocolo', d.protocolo,
    'tipo', t.nome,
    'sigla', t.sigla,
    'numero', d.numero,
    'ano', d.ano,
    'assunto', case when public.documento_publico(d.id) then d.assunto end,
    'etapa', e.nome,
    'setor', s.nome,
    'criado_em', d.criado_em,
    'publicado_em', d.publicado_em,
    'arquivado_em', d.arquivado_em,
    'movimentacoes', (
      select coalesce(jsonb_agg(jsonb_build_object('data', m.criado_em, 'etapa', m.etapa_nome, 'setor', m.setor_nome) order by m.id), '[]')
      from public.tramitacoes m where m.documento_id = d.id
    )
  )
  from public.documentos d
  join public.tipos_documento t on t.id = d.tipo_id
  join public.etapas e on e.id = d.etapa_id
  join public.orgaos o on o.id = d.orgao_id
  left join public.setores s on s.id = d.setor_id
  where d.orgao_id = p_orgao
    and o.ativo
    and d.nivel_acesso <> 'sigiloso'
    and d.protocolo = trim(p_protocolo);
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

-- documentos: sigilo
drop policy "membros e público veem documentos" on public.documentos;
create policy "autorizados e público veem documentos" on public.documentos
  for select to anon, authenticated
  using (
    public.pode_ver_linha_documento(orgao_id, id, nivel_acesso, criado_por, responsavel_id)
    or public.documento_publico(id)
  );

drop policy "editor altera documentos em tramitação" on public.documentos;
create policy "editor altera documentos em tramitação" on public.documentos
  for update to authenticated
  using (public.pode_editar(orgao_id) and public.pode_ver_linha_documento(orgao_id, id, nivel_acesso, criado_por, responsavel_id))
  with check (public.pode_editar(orgao_id));

drop policy "administrador exclui documentos não publicados" on public.documentos;
create policy "administrador exclui documentos não publicados" on public.documentos
  for delete to authenticated
  using (public.pode_configurar(orgao_id) and public.pode_ver_linha_documento(orgao_id, id, nivel_acesso, criado_por, responsavel_id));

grant update (assunto, interessado, texto, destinatario, prazo, prioridade, nivel_acesso) on public.documentos to authenticated;

-- tramitacoes
drop policy "membros veem a tramitação" on public.tramitacoes;
create policy "autorizados veem a tramitação" on public.tramitacoes
  for select to authenticated
  using (public.pode_ver_documento(documento_id));

-- anexos
drop policy "membros e público veem anexos" on public.anexos;
create policy "autorizados e público veem anexos" on public.anexos
  for select to anon, authenticated
  using (public.pode_ver_documento(documento_id) or public.documento_publico(documento_id));

drop policy "editor anexa arquivos" on public.anexos;
create policy "editor anexa arquivos" on public.anexos
  for insert to authenticated
  with check (
    public.pode_editar(orgao_id)
    and public.pode_ver_documento(documento_id)
    and exists (select 1 from public.documentos d where d.id = documento_id and d.publicado_em is null and d.arquivado_em is null)
  );

drop policy "editor remove anexos de documento em tramitação" on public.anexos;
create policy "editor remove anexos de documento em tramitação" on public.anexos
  for delete to authenticated
  using (
    public.pode_editar(orgao_id)
    and public.pode_ver_documento(documento_id)
    and exists (select 1 from public.documentos d where d.id = documento_id and d.publicado_em is null and d.arquivado_em is null)
  );

-- storage
drop policy "protocolo: leitura por membros ou documento público" on storage.objects;
create policy "protocolo: leitura por autorizados ou documento público" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'protocolo'
    and exists (
      select 1 from public.anexos a
      where a.caminho = name
        and (public.pode_ver_documento(a.documento_id) or public.documento_publico(a.documento_id))
    )
  );

drop policy "protocolo: editor envia para documento em tramitação" on storage.objects;
create policy "protocolo: editor envia para documento em tramitação" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'protocolo'
    and exists (
      select 1 from public.documentos d
      where d.orgao_id::text = (storage.foldername(name))[1]
        and d.id::text = (storage.foldername(name))[2]
        and d.publicado_em is null and d.arquivado_em is null
        and public.pode_editar(d.orgao_id)
        and public.pode_ver_documento(d.id)
    )
  );

drop policy "protocolo: editor remove de documento em tramitação" on storage.objects;
create policy "protocolo: editor remove de documento em tramitação" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'protocolo'
    and exists (
      select 1 from public.documentos d
      where d.orgao_id::text = (storage.foldername(name))[1]
        and d.id::text = (storage.foldername(name))[2]
        and d.publicado_em is null and d.arquivado_em is null
        and public.pode_editar(d.orgao_id)
        and public.pode_ver_documento(d.id)
    )
  );

-- novas tabelas
alter table public.documento_acessos enable row level security;
alter table public.documento_destinos enable row level security;
alter table public.leituras enable row level security;
alter table public.modelos_documento enable row level security;

create policy "autorizados veem a lista de acesso" on public.documento_acessos
  for select to authenticated using (public.pode_ver_documento(documento_id));
create policy "autorizados concedem acesso" on public.documento_acessos
  for insert to authenticated
  with check (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id));
create policy "autorizados revogam acesso" on public.documento_acessos
  for delete to authenticated
  using (
    public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id)
    -- o autor nunca perde o acesso e ninguém revoga a si mesmo por engano
    and usuario_id <> auth.uid()
  );
revoke update on public.documento_acessos from anon, authenticated;

create policy "autorizados veem os destinos" on public.documento_destinos
  for select to authenticated using (public.pode_ver_documento(documento_id));
create policy "editor define destinos de documento em tramitação" on public.documento_destinos
  for insert to authenticated
  with check (
    public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id)
    and exists (select 1 from public.documentos d where d.id = documento_id and d.arquivado_em is null)
  );
create policy "editor remove destino ainda sem ciência" on public.documento_destinos
  for delete to authenticated
  using (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id) and ciente_em is null);
-- ciência só por dar_ciencia()
revoke update on public.documento_destinos from anon, authenticated;

create policy "autorizados veem quem leu" on public.leituras
  for select to authenticated using (public.pode_ver_documento(documento_id));
-- leitura só por registrar_leitura()
revoke insert, update, delete, truncate on public.leituras from anon, authenticated;

create policy "membros veem os modelos" on public.modelos_documento
  for select to authenticated using (public.is_membro(orgao_id));
create policy "gestão inclui modelos" on public.modelos_documento
  for insert to authenticated
  with check (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id));
create policy "gestão altera modelos" on public.modelos_documento
  for update to authenticated
  using (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id))
  with check (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id));
create policy "gestão remove modelos" on public.modelos_documento
  for delete to authenticated
  using (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id));

-- ---------------------------------------------------------------------------
-- Permissões de funções
-- ---------------------------------------------------------------------------

revoke execute on function public.conferir_organograma() from public, anon, authenticated;
revoke execute on function public.conferir_limite_usuarios() from public, anon, authenticated;
revoke execute on function public.tramitar_documento(uuid, uuid, uuid, text, uuid, date) from public, anon;
revoke execute on function public.registrar_leitura(uuid) from public, anon;
revoke execute on function public.dar_ciencia(uuid) from public, anon;
revoke execute on function public.configurar_comunicacao(uuid) from public, anon;
revoke execute on function public.usuarios_do_orgao(uuid) from public, anon;
revoke execute on function public.pessoas_do_orgao(uuid) from public, anon;
grant execute on function public.tramitar_documento(uuid, uuid, uuid, text, uuid, date) to authenticated, service_role;
grant execute on function public.registrar_leitura(uuid) to authenticated;
grant execute on function public.dar_ciencia(uuid) to authenticated;
grant execute on function public.configurar_comunicacao(uuid) to authenticated, service_role;
grant execute on function public.usuarios_do_orgao(uuid) to authenticated;
grant execute on function public.pessoas_do_orgao(uuid) to authenticated;
