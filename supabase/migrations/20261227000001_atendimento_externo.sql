-- NEXO Gov · F3a Atendimento externo (POC PREVINA)
-- Central de Atendimento com conta do usuário externo, Carta de Serviços (Lei 13.460/2017),
-- protocolo aberto pela Central ou por atendente, comprovante, "meus protocolos",
-- interações entre setor e requerente com anexos, avaliação do atendimento e antiabuso.
--
-- O usuário externo usa a mesma conta de autenticação, mas não é membro do órgão: ele nunca
-- passa pelas políticas internas de documentos. Tudo que ele vê ou faz no protocolo passa por
-- funções security definer que conferem se ele é o requerente (segregação de perfis, req. 010).

-- ---------------------------------------------------------------------------
-- Órgão: setor central de distribuição e limite antiabuso
-- ---------------------------------------------------------------------------

alter table public.orgaos
  add column setor_distribuicao_id uuid references public.setores (id) on delete set null,
  add column central_limite_hora int not null default 10 check (central_limite_hora between 1 and 200);

comment on column public.orgaos.setor_distribuicao_id is
  'Recebe os protocolos externos cujo serviço e assunto não têm setor definido (req. 122).';

create function public.conferir_setor_distribuicao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.setor_distribuicao_id is not null
     and not exists (select 1 from public.setores where id = new.setor_distribuicao_id and orgao_id = new.id) then
    raise exception 'setor de distribuição de outro órgão' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger orgaos_setor_distribuicao before insert or update of setor_distribuicao_id on public.orgaos
  for each row execute function public.conferir_setor_distribuicao();

-- ---------------------------------------------------------------------------
-- Carta de Serviços: categorias, públicos destinatários e serviços
-- ---------------------------------------------------------------------------

create table public.carta_categorias (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  descricao text,
  icone text not null default 'documento',
  ordem int not null default 0,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

create table public.carta_publicos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  ordem int not null default 0,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

create table public.servicos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  categoria_id uuid references public.carta_categorias (id) on delete set null,
  nome text not null check (length(trim(nome)) > 0),
  descricao text not null default '',
  -- protocolo gerado quando o serviço é solicitado pela Central
  tipo_id uuid references public.tipos_documento (id) on delete set null,
  assunto_id uuid references public.assuntos (id) on delete set null,
  setor_id uuid references public.setores (id) on delete set null,
  forma text not null default 'digital' check (forma in ('digital', 'presencial', 'hibrida')),
  publicos uuid[] not null default '{}',
  requisitos text,
  documentos_necessarios text,
  etapas text[] not null default '{}',
  prazo_dias int check (prazo_dias is null or prazo_dias between 1 and 3650),
  prazo_uteis boolean not null default true,
  atendimento_presencial text,
  custo text,
  palavras_chave text,
  ordem int not null default 0,
  situacao text not null default 'ativo' check (situacao in ('ativo', 'suspenso', 'inativo')),
  motivo_suspensao text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

create index servicos_orgao_idx on public.servicos (orgao_id, situacao, ordem);

comment on table public.servicos is 'Carta de Serviços ao Usuário (Lei 13.460/2017, art. 7º).';

create trigger servicos_atualizado before update on public.servicos
  for each row execute function public.tocar_atualizado_em();

create function public.conferir_servico()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.categoria_id is not null and not exists (select 1 from public.carta_categorias where id = new.categoria_id and orgao_id = new.orgao_id))
     or (new.tipo_id is not null and not exists (select 1 from public.tipos_documento where id = new.tipo_id and orgao_id = new.orgao_id))
     or (new.assunto_id is not null and not exists (select 1 from public.assuntos where id = new.assunto_id and orgao_id = new.orgao_id))
     or (new.setor_id is not null and not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id))
     or exists (select 1 from unnest(new.publicos) p where not exists (select 1 from public.carta_publicos where id = p and orgao_id = new.orgao_id)) then
    raise exception 'categoria, tipo, assunto, setor ou público de outro órgão' using errcode = '23514';
  end if;
  if new.forma <> 'presencial' and new.situacao = 'ativo' and new.tipo_id is null then
    raise exception 'serviço com atendimento digital precisa do tipo de documento do protocolo' using errcode = '23514';
  end if;
  if new.situacao = 'suspenso' and length(trim(coalesce(new.motivo_suspensao, ''))) < 3 then
    raise exception 'informe o motivo da suspensão' using errcode = '23514';
  end if;
  if new.situacao <> 'suspenso' then
    new.motivo_suspensao := null;
  end if;
  return new;
end;
$$;

create trigger servicos_conferir before insert or update on public.servicos
  for each row execute function public.conferir_servico();

-- ---------------------------------------------------------------------------
-- Perfil do usuário externo (um por órgão)
-- ---------------------------------------------------------------------------

create table public.perfis_externos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  tipo text not null default 'pf' check (tipo in ('pf', 'pj')),
  nome text not null check (length(trim(nome)) > 1),
  documento text not null check (documento ~ '^(\d{11}|\d{14})$'),
  email text not null check (email = lower(email)),
  telefone text,
  publico_id uuid references public.carta_publicos (id) on delete set null,
  cep text check (cep is null or cep ~ '^\d{8}$'),
  logradouro text,
  numero text,
  complemento text,
  bairro text,
  municipio text,
  uf char(2),
  aceite_termos_em timestamptz not null default now(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (orgao_id, usuario_id),
  unique (orgao_id, documento),
  check ((tipo = 'pf' and length(documento) = 11) or (tipo = 'pj' and length(documento) = 14))
);

comment on table public.perfis_externos is 'Cadastro do usuário externo na Central de Atendimento do órgão.';

create trigger perfis_externos_atualizado before update on public.perfis_externos
  for each row execute function public.tocar_atualizado_em();

-- CPF e CNPJ com dígito verificador
create function public.documento_valido(p text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  d int[];
  s int;
  r int;
  i int;
  pesos1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  pesos2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
begin
  if p is null or p !~ '^(\d{11}|\d{14})$' or p ~ '^(\d)\1+$' then
    return false;
  end if;
  d := array(select substr(p, g, 1)::int from generate_series(1, length(p)) g);
  if length(p) = 11 then
    s := 0;
    for i in 1..9 loop s := s + d[i] * (11 - i); end loop;
    r := (s * 10) % 11; if r = 10 then r := 0; end if;
    if r <> d[10] then return false; end if;
    s := 0;
    for i in 1..10 loop s := s + d[i] * (12 - i); end loop;
    r := (s * 10) % 11; if r = 10 then r := 0; end if;
    return r = d[11];
  end if;
  s := 0;
  for i in 1..12 loop s := s + d[i] * pesos1[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  if r <> d[13] then return false; end if;
  s := 0;
  for i in 1..13 loop s := s + d[i] * pesos2[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  return r = d[14];
end;
$$;

create function public.conferir_perfil_externo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.documento_valido(new.documento) then
    raise exception 'CPF ou CNPJ inválido' using errcode = '23514';
  end if;
  if new.publico_id is not null and not exists (select 1 from public.carta_publicos where id = new.publico_id and orgao_id = new.orgao_id) then
    raise exception 'perfil de público de outro órgão' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and (new.usuario_id <> old.usuario_id or new.orgao_id <> old.orgao_id) then
    raise exception 'o cadastro não muda de dono' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger perfis_externos_conferir before insert or update on public.perfis_externos
  for each row execute function public.conferir_perfil_externo();

-- ---------------------------------------------------------------------------
-- Documentos: requerente, serviço e forma de abertura (req. 119)
-- ---------------------------------------------------------------------------

alter table public.documentos
  add column requerente_id uuid references public.usuarios (id) on delete set null,
  add column perfil_externo_id uuid references public.perfis_externos (id) on delete set null,
  add column servico_id uuid references public.servicos (id) on delete set null,
  add column forma_abertura text not null default 'interna' check (forma_abertura in ('interna', 'central', 'atendente'));

create index documentos_requerente_idx on public.documentos (requerente_id, criado_em desc) where requerente_id is not null;

-- É o requerente do protocolo (usuário externo)?
create function public.e_requerente(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.documentos d where d.id = p_documento and d.requerente_id = auth.uid()
  );
$$;

-- preparar_documento: modo Central (aberto pelo próprio requerente) e modo atendente
-- (servidor registra em nome de um usuário externo cadastrado). Roteamento:
-- externo: serviço > assunto > setor de distribuição > etapa; interno: etapa > serviço > assunto > setor de quem cria.
create or replace function public.preparar_documento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tipo public.tipos_documento;
  v_etapa public.etapas;
  v_assunto public.assuntos;
  v_servico public.servicos;
  v_perfil public.perfis_externos;
  v_manual int := new.numero;
  v_central boolean := coalesce(current_setting('nexo.central', true), '') = 'sim';
begin
  select * into v_tipo from public.tipos_documento where id = new.tipo_id;
  if v_tipo.id is null or v_tipo.orgao_id <> new.orgao_id then
    raise exception 'tipo de documento inválido para este órgão' using errcode = '23514';
  end if;
  if not v_tipo.ativo then
    raise exception 'tipo de documento inativo' using errcode = '23514';
  end if;
  if not v_central and v_tipo.setores_emissores is not null and auth.uid() is not null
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

  if new.servico_id is not null then
    select * into v_servico from public.servicos where id = new.servico_id and orgao_id = new.orgao_id;
    if v_servico.id is null then
      raise exception 'serviço inválido para este órgão' using errcode = '23514';
    end if;
    new.assunto_id := coalesce(new.assunto_id, v_servico.assunto_id);
  end if;

  if new.assunto_id is not null then
    select * into v_assunto from public.assuntos where id = new.assunto_id and orgao_id = new.orgao_id;
    if v_assunto.id is null then
      raise exception 'assunto inválido para este órgão' using errcode = '23514';
    end if;
  end if;

  -- requerente externo
  if v_central then
    select * into v_perfil from public.perfis_externos where orgao_id = new.orgao_id and usuario_id = auth.uid();
    if v_perfil.id is null then
      raise exception 'complete seu cadastro na Central de Atendimento' using errcode = '42501';
    end if;
    new.forma_abertura := 'central';
  elsif new.perfil_externo_id is not null then
    select * into v_perfil from public.perfis_externos where id = new.perfil_externo_id and orgao_id = new.orgao_id;
    if v_perfil.id is null then
      raise exception 'requerente de outro órgão' using errcode = '23514';
    end if;
    new.forma_abertura := 'atendente';
  else
    new.forma_abertura := 'interna';
  end if;
  new.perfil_externo_id := v_perfil.id;
  new.requerente_id := v_perfil.usuario_id;
  if v_perfil.id is not null then
    new.interessado := coalesce(nullif(trim(new.interessado), ''), v_perfil.nome);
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
  if v_central then
    -- o requerente não fica ligado ao setor em que trabalha, se for servidor (req. 017)
    new.setor_origem_id := null;
    new.criado_por := null;
    new.responsavel_id := null;
  else
    new.setor_origem_id := public.meu_setor(new.orgao_id);
    new.criado_por := auth.uid();
    new.responsavel_id := auth.uid();
  end if;
  -- protocolo externo: direcionamento automático por serviço ou assunto (req. 121) vale mais que o
  -- setor padrão da etapa; sem nenhum, vai ao setor central de distribuição (req. 122)
  new.setor_id := case when v_perfil.id is not null
    then coalesce(v_servico.setor_id, v_assunto.setor_id,
                  (select o.setor_distribuicao_id from public.orgaos o where o.id = new.orgao_id), v_etapa.setor_id)
    else coalesce(v_etapa.setor_id, v_servico.setor_id, v_assunto.setor_id, new.setor_origem_id)
  end;
  new.nivel_acesso := case
    when new.privado then 'sigiloso'::public.nivel_acesso
    -- protocolo de pessoa nunca é público
    when v_perfil.id is not null then
      case when new.nivel_acesso = 'sigiloso' then 'sigiloso'::public.nivel_acesso else 'restrito'::public.nivel_acesso end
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

-- Requerente, serviço e forma de abertura não mudam depois do protocolo.
create function public.travar_requerente()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.requerente_id is distinct from old.requerente_id
     or new.perfil_externo_id is distinct from old.perfil_externo_id
     or new.forma_abertura is distinct from old.forma_abertura then
    raise exception 'o requerente e a forma de abertura do protocolo não mudam' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger documentos_travar_requerente before update of requerente_id, perfil_externo_id, forma_abertura on public.documentos
  for each row execute function public.travar_requerente();

-- ---------------------------------------------------------------------------
-- Interações entre setor e requerente (req. 061, 124, 132) e avaliação
-- ---------------------------------------------------------------------------

create table public.documento_interacoes (
  id bigint generated always as identity primary key,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  lado text not null check (lado in ('externo', 'interno')),
  autor_id uuid references public.usuarios (id) on delete set null,
  -- nome congelado de quem respondeu pelo órgão (setor) ou do requerente
  autor_nome text not null,
  setor_id uuid references public.setores (id) on delete set null,
  setor_nome text,
  texto text not null check (length(trim(texto)) > 0 and length(texto) <= 20000),
  lida_requerente_em timestamptz,
  criado_em timestamptz not null default now()
);

create index documento_interacoes_doc_idx on public.documento_interacoes (documento_id, id);

alter table public.anexos
  add column interacao_id bigint references public.documento_interacoes (id) on delete set null,
  -- visível ao requerente na Central
  add column externo boolean not null default false;

create table public.documento_avaliacoes (
  documento_id uuid primary key references public.documentos (id) on delete cascade,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  nota int not null check (nota between 1 and 5),
  comentario text check (comentario is null or length(comentario) <= 2000),
  criado_em timestamptz not null default now()
);

-- O protocolo aceita interação do requerente enquanto não for concluído ou arquivado.
create function public.protocolo_aberto(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documentos d
    join public.etapas e on e.id = d.etapa_id
    where d.id = p_documento and d.arquivado_em is null and d.publicado_em is null and e.natureza = 'andamento'
  );
$$;

-- Limite antiabuso por usuário (req. 039): conta protocolos e mensagens da última hora.
create function public.conferir_limite_central(p_orgao uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_limite int;
  v_total int;
begin
  select central_limite_hora into v_limite from public.orgaos where id = p_orgao;
  select
    (select count(*) from public.documentos where orgao_id = p_orgao and requerente_id = auth.uid()
       and forma_abertura = 'central' and criado_em > now() - interval '1 hour')
    + (select count(*) / 3 from public.documento_interacoes where orgao_id = p_orgao and autor_id = auth.uid()
       and lado = 'externo' and criado_em > now() - interval '1 hour')
  into v_total;
  if v_total >= coalesce(v_limite, 10) then
    raise exception 'muitas solicitações em pouco tempo; tente de novo mais tarde' using errcode = '54000';
  end if;
end;
$$;

-- Requerente abre um protocolo pela Central.
create function public.central_abrir_protocolo(p_servico uuid, p_texto text, p_assunto text default null)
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

  if v_servico.prazo_dias is not null then
    insert into public.documento_prazos (orgao_id, documento_id, descricao, vence_em, setor_id, criado_por)
    values (v_doc.orgao_id, v_doc.id, 'Prazo de atendimento: ' || v_servico.nome,
            public.calcular_prazo(v_doc.orgao_id, (now() at time zone 'America/Sao_Paulo')::date, v_servico.prazo_dias, v_servico.prazo_uteis),
            v_doc.setor_id, null);
  end if;

  return public.central_comprovante(v_doc.id);
end;
$$;

-- Dados do comprovante de protocolização (req. 123, 186).
create function public.central_comprovante(p_documento uuid)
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
    and (d.requerente_id = auth.uid() or public.pode_ver_documento(d.id));
$$;

-- Lista "meus protocolos" do requerente no órgão (req. 060b, 186).
create function public.central_meus_protocolos(p_orgao uuid)
returns table (
  id uuid, protocolo text, assunto text, servico text, tipo text, situacao text, setor text,
  criado_em timestamptz, ultima_movimentacao timestamptz, concluido boolean, respostas_novas int, vence_em date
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
    (select min(pz.vence_em) from public.documento_prazos pz where pz.documento_id = d.id and pz.concluido_em is null)
  from public.documentos d
  join public.tipos_documento t on t.id = d.tipo_id
  join public.etapas e on e.id = d.etapa_id
  left join public.servicos sv on sv.id = d.servico_id
  left join public.setores s on s.id = d.setor_id
  where d.orgao_id = p_orgao and d.requerente_id = auth.uid() and auth.uid() is not null
  order by d.criado_em desc;
$$;

-- Detalhe do protocolo para o requerente: situação, setores envolvidos, movimentações (sem
-- despachos internos), interações e anexos liberados a ele (req. 060d, 187).
create function public.central_protocolo(p_documento uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_resultado jsonb;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or v_doc.requerente_id is distinct from auth.uid() or auth.uid() is null then
    return null;
  end if;

  select public.central_comprovante(v_doc.id) || jsonb_build_object(
    'texto', v_doc.texto,
    'situacao', e.nome,
    'aberto', public.protocolo_aberto(v_doc.id),
    'arquivado_em', v_doc.arquivado_em,
    'setores', (
      select coalesce(jsonb_agg(distinct x.nome), '[]')
      from (
        select s.nome from public.setores s where s.id = v_doc.setor_id
        union select m.setor_nome from public.tramitacoes m where m.documento_id = v_doc.id and m.setor_nome is not null
        union select s.nome from public.documento_destinos dd join public.setores s on s.id = dd.setor_id where dd.documento_id = v_doc.id
      ) x
    ),
    'movimentacoes', (
      select coalesce(jsonb_agg(jsonb_build_object('data', m.criado_em, 'etapa', m.etapa_nome, 'setor', m.setor_nome) order by m.id), '[]')
      from public.tramitacoes m where m.documento_id = v_doc.id
    ),
    'interacoes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'lado', i.lado, 'autor', case when i.lado = 'interno' then coalesce(i.setor_nome, 'Atendimento') else i.autor_nome end,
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
    'avaliacao', (
      select jsonb_build_object('nota', av.nota, 'comentario', av.comentario, 'criado_em', av.criado_em)
      from public.documento_avaliacoes av where av.documento_id = v_doc.id
    )
  )
  into v_resultado
  from public.etapas e where e.id = v_doc.etapa_id;

  update public.documento_interacoes set lida_requerente_em = now()
  where documento_id = v_doc.id and lado = 'interno' and lida_requerente_em is null;

  return v_resultado;
end;
$$;

-- Requerente envia mensagem no protocolo.
create function public.central_interagir(p_documento uuid, p_texto text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_perfil public.perfis_externos;
  v_id bigint;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.e_requerente(v_doc.id) then
    raise exception 'protocolo não encontrado' using errcode = '42501';
  end if;
  if not public.protocolo_aberto(v_doc.id) then
    raise exception 'protocolo concluído não recebe novas mensagens' using errcode = '23514';
  end if;
  perform public.conferir_limite_central(v_doc.orgao_id);
  select * into v_perfil from public.perfis_externos where id = v_doc.perfil_externo_id;
  insert into public.documento_interacoes (orgao_id, documento_id, lado, autor_id, autor_nome, texto)
  values (v_doc.orgao_id, v_doc.id, 'externo', auth.uid(), coalesce(v_perfil.nome, 'Requerente'), trim(p_texto))
  returning id into v_id;
  return v_id;
end;
$$;

-- Requerente registra os arquivos que já enviou ao Storage (caminho do próprio protocolo).
create function public.central_registrar_anexos(p_documento uuid, p_interacao bigint, p_anexos jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_item jsonb;
  v_total int := 0;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.e_requerente(v_doc.id) or not public.protocolo_aberto(v_doc.id) then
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
    insert into public.anexos (orgao_id, documento_id, nome_arquivo, caminho, tipo_mime, tamanho, criado_por, interacao_id, externo)
    values (v_doc.orgao_id, v_doc.id, left(v_item ->> 'nome', 255), v_item ->> 'caminho', v_item ->> 'tipo',
            (v_item ->> 'tamanho')::bigint, auth.uid(), p_interacao, true);
    v_total := v_total + 1;
  end loop;
  return v_total;
end;
$$;

-- Setor responde ao requerente (req. 124, 132). Os anexos da resposta entram pela política
-- normal de anexos, com interacao_id e externo = true.
create function public.responder_requerente(p_documento uuid, p_texto text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_setor public.setores;
  v_id bigint;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id) then
    raise exception 'sem permissão para responder este protocolo' using errcode = '42501';
  end if;
  if v_doc.requerente_id is null then
    raise exception 'este documento não tem requerente externo' using errcode = '23514';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_texto, ''))) < 2 then
    raise exception 'escreva a resposta' using errcode = '23514';
  end if;
  select * into v_setor from public.setores
  where id = coalesce(
    (select s from public.meus_setores(v_doc.orgao_id) s where s = v_doc.setor_id limit 1),
    public.meu_setor(v_doc.orgao_id));
  insert into public.documento_interacoes (orgao_id, documento_id, lado, autor_id, autor_nome, setor_id, setor_nome, texto)
  values (v_doc.orgao_id, v_doc.id, 'interno', auth.uid(),
          coalesce((select nullif(u.nome, '') from public.usuarios u where u.id = auth.uid()), 'Servidor'),
          v_setor.id, v_setor.nome, trim(p_texto))
  returning id into v_id;
  return v_id;
end;
$$;

-- Avaliação do atendimento depois da conclusão (req. 061).
create function public.central_avaliar(p_documento uuid, p_nota int, p_comentario text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.e_requerente(v_doc.id) then
    raise exception 'protocolo não encontrado' using errcode = '42501';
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

-- Consulta pública por código verificador ou QR Code (req. 060c): mesma resposta da consulta por número.
create function public.consultar_protocolo_codigo(p_orgao uuid, p_codigo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.consultar_protocolo(p_orgao, d.protocolo)
  from public.documentos d
  where d.orgao_id = p_orgao
    and replace(d.codigo_verificador, '-', '') = upper(replace(trim(coalesce(p_codigo, '')), '-', ''));
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.carta_categorias enable row level security;
alter table public.carta_publicos enable row level security;
alter table public.servicos enable row level security;
alter table public.perfis_externos enable row level security;
alter table public.documento_interacoes enable row level security;
alter table public.documento_avaliacoes enable row level security;

create policy "categorias ativas são públicas" on public.carta_categorias
  for select to anon, authenticated
  using ((ativo and exists (select 1 from public.orgaos o where o.id = orgao_id and o.ativo)) or public.is_membro(orgao_id));
create policy "administrador gerencia categorias" on public.carta_categorias
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));

create policy "públicos ativos são públicos" on public.carta_publicos
  for select to anon, authenticated
  using ((ativo and exists (select 1 from public.orgaos o where o.id = orgao_id and o.ativo)) or public.is_membro(orgao_id));
create policy "administrador gerencia públicos" on public.carta_publicos
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));

-- serviço suspenso continua na Carta (com o aviso); inativo some do público
create policy "serviços ativos e suspensos são públicos" on public.servicos
  for select to anon, authenticated
  using ((situacao <> 'inativo' and exists (select 1 from public.orgaos o where o.id = orgao_id and o.ativo)) or public.is_membro(orgao_id));
create policy "administrador gerencia serviços" on public.servicos
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));

create policy "externo vê o próprio cadastro e a equipe os do órgão" on public.perfis_externos
  for select to authenticated
  using (usuario_id = auth.uid() or public.is_membro(orgao_id));
create policy "usuário externo cria o próprio cadastro" on public.perfis_externos
  for insert to authenticated
  with check (usuario_id = auth.uid() and exists (select 1 from public.orgaos o where o.id = orgao_id and o.ativo));
create policy "usuário externo atualiza o próprio cadastro" on public.perfis_externos
  for update to authenticated
  using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());
revoke delete on public.perfis_externos from anon, authenticated;
revoke all on public.perfis_externos from anon;

create policy "equipe autorizada vê as interações" on public.documento_interacoes
  for select to authenticated
  using (public.pode_ver_documento(documento_id));
revoke insert, update, delete, truncate on public.documento_interacoes from anon, authenticated;

create policy "equipe autorizada vê a avaliação" on public.documento_avaliacoes
  for select to authenticated
  using (public.pode_ver_documento(documento_id) or usuario_id = auth.uid());
revoke insert, update, delete, truncate on public.documento_avaliacoes from anon, authenticated;

-- anexos: o requerente vê os anexos liberados a ele
create policy "requerente vê anexos liberados" on public.anexos
  for select to authenticated
  using (externo and public.e_requerente(documento_id));

-- documentos: requerente, serviço e forma não são alteráveis pelo cliente
-- (a tabela já não tem update geral; as colunas novas não entram no grant de update)

-- Storage: requerente envia para <orgao>/<documento>/central/ do próprio protocolo aberto
create policy "protocolo: requerente envia para o próprio protocolo" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'protocolo'
    and (storage.foldername(name))[3] = 'central'
    and exists (
      select 1 from public.documentos d
      where d.orgao_id::text = (storage.foldername(name))[1]
        and d.id::text = (storage.foldername(name))[2]
        and d.requerente_id = auth.uid()
        and public.protocolo_aberto(d.id)
    )
  );

create policy "protocolo: requerente lê anexos liberados" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'protocolo'
    and exists (select 1 from public.anexos a where a.caminho = name and a.externo and public.e_requerente(a.documento_id))
  );

-- ---------------------------------------------------------------------------
-- Auditoria e permissões de execução
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['carta_categorias', 'carta_publicos', 'servicos', 'perfis_externos', 'documento_interacoes', 'documento_avaliacoes'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

revoke execute on function public.conferir_setor_distribuicao() from public, anon, authenticated;
revoke execute on function public.conferir_servico() from public, anon, authenticated;
revoke execute on function public.conferir_perfil_externo() from public, anon, authenticated;
revoke execute on function public.travar_requerente() from public, anon, authenticated;
revoke execute on function public.conferir_limite_central(uuid) from public, anon, authenticated;
revoke execute on function public.central_abrir_protocolo(uuid, text, text) from public, anon;
revoke execute on function public.central_comprovante(uuid) from public, anon;
revoke execute on function public.central_meus_protocolos(uuid) from public, anon;
revoke execute on function public.central_protocolo(uuid) from public, anon;
revoke execute on function public.central_interagir(uuid, text) from public, anon;
revoke execute on function public.central_registrar_anexos(uuid, bigint, jsonb) from public, anon;
revoke execute on function public.responder_requerente(uuid, text) from public, anon;
revoke execute on function public.central_avaliar(uuid, int, text) from public, anon;
grant execute on function public.consultar_protocolo_codigo(uuid, text) to anon, authenticated;
grant execute on function public.documento_valido(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Carta de Serviços inicial (categorias e públicos de um RPPS; serviços ficam no SQL do órgão)
-- ---------------------------------------------------------------------------

create function public.configurar_carta_padrao(p_orgao uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_fluxo uuid;
begin
  if auth.uid() is not null and not public.pode_configurar(p_orgao) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  -- fluxo e tipo dos pedidos que chegam pela Central
  select id into v_fluxo from public.fluxos where orgao_id = p_orgao and nome = 'Atendimento ao público';
  if v_fluxo is null then
    insert into public.fluxos (orgao_id, nome, descricao)
    values (p_orgao, 'Atendimento ao público', 'Pedidos da Central de Atendimento e do balcão') returning id into v_fluxo;
    insert into public.etapas (orgao_id, fluxo_id, nome, ordem, natureza) values
      (p_orgao, v_fluxo, 'Recebido', 1, 'andamento'),
      (p_orgao, v_fluxo, 'Em análise', 2, 'andamento'),
      (p_orgao, v_fluxo, 'Aguardando o requerente', 3, 'andamento'),
      (p_orgao, v_fluxo, 'Atendido', 4, 'conclusao'),
      (p_orgao, v_fluxo, 'Arquivado', 5, 'arquivamento');
  end if;
  if not exists (select 1 from public.tipos_documento where orgao_id = p_orgao and sigla = 'REQX') then
    insert into public.tipos_documento (orgao_id, nome, sigla, categoria, fluxo_id, publico)
    values (p_orgao, 'Requerimento externo', 'REQX', 'administrativo', v_fluxo, false);
  end if;
  insert into public.carta_publicos (orgao_id, nome, ordem) values
    (p_orgao, 'Servidores ativos', 1), (p_orgao, 'Aposentados', 2), (p_orgao, 'Pensionistas', 3),
    (p_orgao, 'Dependentes e herdeiros', 4), (p_orgao, 'Empresas e fornecedores', 5), (p_orgao, 'Cidadão em geral', 6)
  on conflict (orgao_id, nome) do nothing;
  insert into public.carta_categorias (orgao_id, nome, icone, ordem) values
    (p_orgao, 'Aposentadoria', 'relogio', 1), (p_orgao, 'Pensão', 'usuarios', 2),
    (p_orgao, 'Benefícios e revisões', 'documento', 3), (p_orgao, 'Certidões e declarações', 'protocolo', 4),
    (p_orgao, 'Cadastro e recadastramento', 'usuarios', 5), (p_orgao, 'Acesso à informação e ouvidoria', 'informacao', 6)
  on conflict (orgao_id, nome) do nothing;
end;
$$;

revoke execute on function public.configurar_carta_padrao(uuid) from public, anon;
