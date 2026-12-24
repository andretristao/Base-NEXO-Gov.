-- NEXO Gov · Plataforma geral (F1 da POC PREVINA)
-- Perfil de auditoria, setores secundários, acesso por árvore de setores (chefia vê as
-- unidades subordinadas), movimentação restrita aos setores autorizados, dados pessoais
-- mascarados por permissão, identidade (nome/CPF) só retificada pela administração,
-- prazos e atividades múltiplos, calendário institucional (feriados e dias úteis),
-- assuntos configuráveis, etiquetas, busca avançada com índice de texto, rascunhos com
-- salvamento automático e trava de edição, anexos em despachos, setor de quem movimentou
-- e sessão na trilha de auditoria.
-- Depende de 20261215000001_ged_nucleo.sql.
--
-- Atenção: o valor 'auditor' entra no enum papel_orgao aqui mesmo. Como o SQL Editor do
-- Supabase roda o arquivo numa transação só, nada abaixo usa 'auditor'::papel_orgao
-- (as comparações são feitas como texto).

alter type public.papel_orgao add value if not exists 'auditor';

-- ---------------------------------------------------------------------------
-- Usuários: identidade, preferências e permissões
-- ---------------------------------------------------------------------------

alter table public.usuarios
  add column cpf text check (cpf is null or cpf ~ '^\d{11}$'),
  add column afastado_de date,
  add column afastado_ate date,
  add column afastamento_motivo text,
  add column notificar_novo_documento boolean not null default true,
  add column notificar_tramitacao boolean not null default true,
  add constraint usuarios_afastamento_ordem check (afastado_ate is null or afastado_de is null or afastado_ate >= afastado_de);

create unique index usuarios_cpf_idx on public.usuarios (cpf) where cpf is not null;

-- Nome e CPF não são mais alterados pelo próprio titular (só por retificar_identidade).
revoke update on public.usuarios from authenticated, anon;
grant update (telefone, afastado_de, afastado_ate, afastamento_motivo, notificar_novo_documento, notificar_tramitacao)
  on public.usuarios to authenticated;

create trigger usuarios_auditoria after insert or update or delete on public.usuarios
  for each row execute function public.auditar();

alter table public.membros
  -- true: vê documentos restritos de todos os setores (comportamento anterior)
  -- false: só dos setores em que atua (principal, secundários e, para chefias, os subordinados)
  add column acesso_total boolean not null default true,
  -- vê CPF/CNPJ completos; sem isso, aparecem mascarados
  add column ver_dados_pessoais boolean not null default false;

-- Setores secundários do usuário.
create table public.membro_setores (
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  setor_id uuid not null references public.setores (id) on delete cascade,
  criado_em timestamptz not null default now(),
  primary key (orgao_id, usuario_id, setor_id)
);

-- ---------------------------------------------------------------------------
-- Funções de acesso por setor
-- ---------------------------------------------------------------------------

-- Setores em que o usuário atua: lotação principal e secundárias. Gestores e responsáveis
-- de setor alcançam também todos os subordinados.
create function public.meus_setores(p_orgao uuid)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with recursive base as (
    select m.setor_id as id, m.papel = 'gestor' as desce
    from public.membros m
    where m.orgao_id = p_orgao and m.usuario_id = auth.uid() and m.ativo and m.setor_id is not null
    union
    select ms.setor_id, m.papel = 'gestor'
    from public.membro_setores ms
    join public.membros m on m.orgao_id = ms.orgao_id and m.usuario_id = ms.usuario_id and m.ativo
    where ms.orgao_id = p_orgao and ms.usuario_id = auth.uid()
    union
    select s.id, true from public.setores s where s.orgao_id = p_orgao and s.responsavel_id = auth.uid()
  ),
  arvore as (
    select id, desce from base
    union
    select s.id, a.desce from public.setores s join arvore a on s.pai_id = a.id where a.desce
  )
  select distinct id from arvore;
$$;

-- Vê os documentos não sigilosos de todos os setores: equipe NEXO, administrador,
-- auditor e quem tem acesso_total.
create function public.acesso_total(p_orgao uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_superadmin() or exists (
    select 1 from public.membros m
    where m.orgao_id = p_orgao and m.usuario_id = auth.uid() and m.ativo
      and (m.acesso_total or m.papel = 'administrador' or m.papel::text = 'auditor')
  );
$$;

create function public.eh_auditor(p_orgao uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.papel_no_orgao(p_orgao)::text = 'auditor', false);
$$;

create function public.ver_dados_pessoais(p_orgao uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_superadmin() or exists (
    select 1 from public.membros m
    where m.orgao_id = p_orgao and m.usuario_id = auth.uid() and m.ativo
      and (m.ver_dados_pessoais or m.papel = 'administrador')
  );
$$;

-- Visibilidade de um documento, pelas colunas da linha (ver lição do núcleo GED).
-- Sigiloso: autor, responsável atual e autorizados. Restrito: quem tem acesso total ou
-- atua no setor atual, num setor de destino ou num setor por onde o documento passou.
-- Público: qualquer membro.
create function public.pode_ver_linha_documento(
  p_orgao uuid, p_documento uuid, p_nivel public.nivel_acesso, p_criado_por uuid, p_responsavel uuid, p_setor uuid
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.is_membro(p_orgao)
    and (
      p_criado_por = auth.uid()
      or p_responsavel = auth.uid()
      or exists (select 1 from public.documento_acessos a where a.documento_id = p_documento and a.usuario_id = auth.uid())
      or (p_nivel = 'publico')
      or (
        p_nivel = 'restrito'
        and (
          public.acesso_total(p_orgao)
          or p_setor in (select public.meus_setores(p_orgao))
          or exists (
            select 1 from public.documento_destinos dd
            where dd.documento_id = p_documento and dd.setor_id in (select public.meus_setores(p_orgao))
          )
          or exists (
            select 1 from public.tramitacoes t
            where t.documento_id = p_documento and t.setor_destino_id in (select public.meus_setores(p_orgao))
          )
        )
      )
    ), false);
$$;

create or replace function public.pode_ver_documento(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documentos d
    where d.id = p_documento
      and public.pode_ver_linha_documento(d.orgao_id, d.id, d.nivel_acesso, d.criado_por, d.responsavel_id, d.setor_id)
  );
$$;

-- Movimenta quem tem acesso total ou quem atua no setor onde o documento está
-- (ou é o responsável, ou o autor enquanto o documento não tem setor).
create function public.pode_movimentar_linha(p_orgao uuid, p_setor uuid, p_responsavel uuid, p_criado_por uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    public.acesso_total(p_orgao)
    or p_responsavel = auth.uid()
    or (p_setor is null and p_criado_por = auth.uid())
    or p_setor in (select public.meus_setores(p_orgao)),
    false);
$$;

-- Aplica a regra acima dentro de tramitar_documento() (o gatilho vê o setor de antes).
create function public.conferir_movimentacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('nexo.tramitando', true), '') = 'sim'
     and auth.uid() is not null
     and not public.pode_movimentar_linha(old.orgao_id, old.setor_id, old.responsavel_id, old.criado_por) then
    raise exception 'você só movimenta documentos dos setores em que atua' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger documentos_movimentacao before update on public.documentos
  for each row execute function public.conferir_movimentacao();

-- Políticas da tabela documentos com a nova regra de visibilidade.
drop policy "autorizados e público veem documentos" on public.documentos;
create policy "autorizados e público veem documentos" on public.documentos
  for select to anon, authenticated
  using (
    public.pode_ver_linha_documento(orgao_id, id, nivel_acesso, criado_por, responsavel_id, setor_id)
    or public.documento_publico(id)
  );

drop policy "editor altera documentos em tramitação" on public.documentos;
create policy "editor altera documentos em tramitação" on public.documentos
  for update to authenticated
  using (public.pode_editar(orgao_id) and public.pode_ver_linha_documento(orgao_id, id, nivel_acesso, criado_por, responsavel_id, setor_id))
  with check (public.pode_editar(orgao_id));

drop policy "administrador exclui documentos não publicados" on public.documentos;
create policy "administrador exclui documentos não publicados" on public.documentos
  for delete to authenticated
  using (public.pode_configurar(orgao_id) and public.pode_ver_linha_documento(orgao_id, id, nivel_acesso, criado_por, responsavel_id, setor_id));

drop function public.pode_ver_linha_documento(uuid, uuid, public.nivel_acesso, uuid, uuid);

-- Auditor lê a auditoria do órgão; gestão vê membros e usuários (já existia) e o auditor também.
drop policy "administrador lê a auditoria do órgão" on public.auditoria;
create policy "administrador e auditor leem a auditoria do órgão" on public.auditoria
  for select to authenticated
  using (
    public.is_superadmin()
    or (orgao_id is not null and (
      public.tem_papel(orgao_id, array['administrador']::public.papel_orgao[])
      or public.eh_auditor(orgao_id)
    ))
    or usuario_id = auth.uid()
  );

-- ---------------------------------------------------------------------------
-- Trilha de auditoria: sessão de acesso e setor de quem movimentou
-- ---------------------------------------------------------------------------

alter table public.auditoria add column sessao text;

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
  elsif tg_table_name = 'usuarios' then
    v_orgao := null;
  else
    v_orgao := (v_linha ->> 'orgao_id')::uuid;
  end if;

  if tg_table_name = 'documentos' then
    v_sigiloso := v_linha ->> 'nivel_acesso' = 'sigiloso'
      or coalesce(v_antes ->> 'nivel_acesso', '') = 'sigiloso';
  elsif tg_table_name in ('tramitacoes', 'anexos', 'documento_prazos', 'documento_etiquetas') then
    v_sigiloso := exists (
      select 1 from public.documentos d
      where d.id = (v_linha ->> 'documento_id')::uuid and d.nivel_acesso = 'sigiloso'
    );
  end if;
  if v_sigiloso then
    v_antes := v_antes - 'assunto' - 'interessado' - 'texto' - 'destinatario' - 'despacho' - 'nome_arquivo' - 'descricao';
    v_depois := v_depois - 'assunto' - 'interessado' - 'texto' - 'destinatario' - 'despacho' - 'nome_arquivo' - 'descricao';
  end if;
  -- o índice de busca repete o texto; não vai para a auditoria
  v_antes := v_antes - 'busca';
  v_depois := v_depois - 'busca';

  v_registro := coalesce(
    v_linha ->> 'id',
    concat_ws(':', coalesce(v_linha ->> 'documento_id', v_linha ->> 'orgao_id'), v_linha ->> 'usuario_id')
  );

  insert into public.auditoria
    (orgao_id, usuario_id, acao, tabela, registro_id, dados_antes, dados_depois, detalhes, ip, user_agent, sessao)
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
    public.cabecalho_requisicao('user-agent'),
    auth.jwt() ->> 'session_id'
  );

  return coalesce(new, old);
end;
$$;

create or replace function public.registrar_evento(p_orgao uuid, p_acao text, p_detalhes jsonb default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'não autenticado' using errcode = '42501';
  end if;
  if p_orgao is not null and not public.is_membro(p_orgao) then
    raise exception 'sem acesso a este órgão' using errcode = '42501';
  end if;

  insert into public.auditoria (orgao_id, usuario_id, acao, detalhes, ip, user_agent, sessao)
  values (
    p_orgao,
    auth.uid(),
    p_acao,
    p_detalhes,
    split_part(coalesce(public.cabecalho_requisicao('x-forwarded-for'), ''), ',', 1),
    public.cabecalho_requisicao('user-agent'),
    auth.jwt() ->> 'session_id'
  );
end;
$$;

-- Setor de quem fez cada movimentação, congelado no histórico.
alter table public.tramitacoes add column setor_usuario_nome text;

create function public.preencher_setor_usuario()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.usuario_id is not null and new.setor_usuario_nome is null then
    select s.nome || ' (' || s.sigla || ')' into new.setor_usuario_nome
    from public.membros m join public.setores s on s.id = m.setor_id
    where m.orgao_id = new.orgao_id and m.usuario_id = new.usuario_id;
  end if;
  return new;
end;
$$;

create trigger tramitacoes_setor_usuario before insert on public.tramitacoes
  for each row execute function public.preencher_setor_usuario();

-- Anexo incluído junto com um despacho.
alter table public.anexos add column tramitacao_id bigint references public.tramitacoes (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Identidade: retificação de nome e CPF pela administração, com justificativa
-- ---------------------------------------------------------------------------

create function public.retificar_identidade(p_orgao uuid, p_usuario uuid, p_nome text, p_cpf text, p_justificativa text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_antes public.usuarios;
  v_cpf text := nullif(regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g'), '');
begin
  if not (public.pode_configurar(p_orgao)) then
    raise exception 'só a administração retifica nome e CPF' using errcode = '42501';
  end if;
  if not exists (select 1 from public.membros where orgao_id = p_orgao and usuario_id = p_usuario) then
    raise exception 'usuário não pertence a este órgão' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_justificativa, ''))) < 5 then
    raise exception 'informe a justificativa da retificação' using errcode = '23514';
  end if;
  if v_cpf is not null and not public.cpf_valido(v_cpf) then
    raise exception 'CPF inválido' using errcode = '23514';
  end if;

  select * into v_antes from public.usuarios where id = p_usuario;
  update public.usuarios set nome = coalesce(nullif(trim(p_nome), ''), nome), cpf = v_cpf where id = p_usuario;

  insert into public.auditoria (orgao_id, usuario_id, acao, tabela, registro_id, dados_antes, dados_depois, detalhes, ip, user_agent, sessao)
  values (
    p_orgao, auth.uid(), 'retificacao_identidade', 'public.usuarios', p_usuario::text,
    jsonb_build_object('nome', v_antes.nome, 'cpf', v_antes.cpf),
    jsonb_build_object('nome', coalesce(nullif(trim(p_nome), ''), v_antes.nome), 'cpf', v_cpf),
    jsonb_build_object('justificativa', trim(p_justificativa)),
    split_part(coalesce(public.cabecalho_requisicao('x-forwarded-for'), ''), ',', 1),
    public.cabecalho_requisicao('user-agent'),
    auth.jwt() ->> 'session_id'
  );
end;
$$;

-- Dígitos verificadores de CPF e CNPJ (usados aqui e pelos formulários).
create function public.cpf_valido(p text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  s int;
  r int;
begin
  if p is null or p !~ '^\d{11}$' or p ~ '^(\d)\1{10}$' then
    return false;
  end if;
  s := 0;
  for i in 1..9 loop s := s + substr(p, i, 1)::int * (11 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  if r <> substr(p, 10, 1)::int then return false; end if;
  s := 0;
  for i in 1..10 loop s := s + substr(p, i, 1)::int * (12 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  return r = substr(p, 11, 1)::int;
end;
$$;

-- ---------------------------------------------------------------------------
-- Calendário institucional
-- ---------------------------------------------------------------------------

create type public.tipo_dia_nao_util as enum ('feriado', 'ponto_facultativo', 'recesso');

alter table public.orgaos
  add column expediente_inicio time not null default '08:00',
  add column expediente_fim time not null default '17:00',
  -- dias da semana com expediente (ISO: 1 = segunda ... 7 = domingo)
  add column dias_expediente int[] not null default '{1,2,3,4,5}',
  add column cor_secundaria text check (cor_secundaria is null or cor_secundaria ~ '^#[0-9a-fA-F]{6}$'),
  add column imagem_fundo_url text;

create table public.feriados (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  data date not null,
  descricao text not null check (length(trim(descricao)) > 0),
  tipo public.tipo_dia_nao_util not null default 'feriado',
  criado_em timestamptz not null default now(),
  unique (orgao_id, data)
);

create function public.eh_dia_util(p_orgao uuid, p_data date)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select extract(isodow from p_data)::int = any (coalesce((select o.dias_expediente from public.orgaos o where o.id = p_orgao), '{1,2,3,4,5}'))
    and not exists (select 1 from public.feriados f where f.orgao_id = p_orgao and f.data = p_data);
$$;

-- Vencimento: conta a partir do dia seguinte ao início; em dias úteis pula fins de semana,
-- feriados, pontos facultativos e recessos; em dias corridos, se cair em dia sem expediente,
-- prorroga para o próximo dia útil.
create function public.calcular_prazo(p_orgao uuid, p_inicio date, p_dias int, p_uteis boolean default true)
returns date
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_data date := p_inicio;
  v_contados int := 0;
begin
  if p_dias is null or p_dias < 0 then
    return null;
  end if;
  if p_uteis then
    while v_contados < p_dias loop
      v_data := v_data + 1;
      if public.eh_dia_util(p_orgao, v_data) then
        v_contados := v_contados + 1;
      end if;
    end loop;
  else
    v_data := p_inicio + p_dias;
    while not public.eh_dia_util(p_orgao, v_data) loop
      v_data := v_data + 1;
    end loop;
  end if;
  return v_data;
end;
$$;

-- Feriados nacionais (fixos e móveis) e pontos facultativos federais de um ano.
create function public.carregar_feriados_nacionais(p_orgao uuid, p_ano int)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  a int := p_ano % 19; b int := p_ano / 100; c int := p_ano % 100;
  d int; e int; f int; g int; h int; i int; k int; l int; m int; mes int; dia int;
  v_pascoa date;
  v_total int;
begin
  if auth.uid() is not null and not public.pode_configurar(p_orgao) then
    raise exception 'sem permissão para configurar este órgão' using errcode = '42501';
  end if;
  -- Páscoa (algoritmo de Meeus/Jones/Butcher)
  d := b / 4; e := b % 4; f := (b + 8) / 25; g := (b - f + 1) / 3;
  h := (19 * a + b - d - g + 15) % 30; i := c / 4; k := c % 4;
  l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  mes := (h + l - 7 * m + 114) / 31; dia := ((h + l - 7 * m + 114) % 31) + 1;
  v_pascoa := make_date(p_ano, mes, dia);

  insert into public.feriados (orgao_id, data, descricao, tipo)
  select p_orgao, x.data, x.descricao, x.tipo::public.tipo_dia_nao_util
  from (values
    (make_date(p_ano, 1, 1), 'Confraternização Universal', 'feriado'),
    (v_pascoa - 48, 'Carnaval', 'ponto_facultativo'),
    (v_pascoa - 47, 'Carnaval', 'ponto_facultativo'),
    (v_pascoa - 46, 'Quarta-feira de Cinzas (até 14h)', 'ponto_facultativo'),
    (v_pascoa - 2, 'Paixão de Cristo', 'feriado'),
    (make_date(p_ano, 4, 21), 'Tiradentes', 'feriado'),
    (make_date(p_ano, 5, 1), 'Dia do Trabalho', 'feriado'),
    (v_pascoa + 60, 'Corpus Christi', 'ponto_facultativo'),
    (make_date(p_ano, 9, 7), 'Independência do Brasil', 'feriado'),
    (make_date(p_ano, 10, 12), 'Nossa Senhora Aparecida', 'feriado'),
    (make_date(p_ano, 10, 28), 'Dia do Servidor Público', 'ponto_facultativo'),
    (make_date(p_ano, 11, 2), 'Finados', 'feriado'),
    (make_date(p_ano, 11, 15), 'Proclamação da República', 'feriado'),
    (make_date(p_ano, 11, 20), 'Dia Nacional de Zumbi e da Consciência Negra', 'feriado'),
    (make_date(p_ano, 12, 24), 'Véspera de Natal (após 14h)', 'ponto_facultativo'),
    (make_date(p_ano, 12, 25), 'Natal', 'feriado'),
    (make_date(p_ano, 12, 31), 'Véspera de Ano Novo (após 14h)', 'ponto_facultativo')
  ) as x(data, descricao, tipo)
  on conflict (orgao_id, data) do nothing;
  get diagnostics v_total = row_count;
  return v_total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Assuntos (lista configurável, com setor de destino padrão)
-- ---------------------------------------------------------------------------

create table public.assuntos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  pai_id uuid references public.assuntos (id) on delete set null,
  nome text not null check (length(trim(nome)) > 0),
  setor_id uuid references public.setores (id) on delete set null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

alter table public.documentos add column assunto_id uuid references public.assuntos (id) on delete set null;
grant update (assunto_id) on public.documentos to authenticated;

-- ---------------------------------------------------------------------------
-- Prazos e atividades múltiplos por documento
-- ---------------------------------------------------------------------------

create table public.documento_prazos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  descricao text not null check (length(trim(descricao)) > 0),
  vence_em date not null,
  setor_id uuid references public.setores (id) on delete set null,
  responsavel_id uuid references public.usuarios (id) on delete set null,
  -- justificativa da última alteração de data
  justificativa text,
  concluido_em timestamptz,
  concluido_por uuid references public.usuarios (id) on delete set null,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index documento_prazos_doc_idx on public.documento_prazos (documento_id);
create index documento_prazos_vence_idx on public.documento_prazos (orgao_id, vence_em) where concluido_em is null;

create function public.concluir_prazo(p_prazo uuid, p_concluido boolean default true)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.documento_prazos;
begin
  select * into v from public.documento_prazos where id = p_prazo for update;
  if v.id is null or not public.pode_editar(v.orgao_id) or not public.pode_ver_documento(v.documento_id) then
    raise exception 'sem permissão para este prazo' using errcode = '42501';
  end if;
  update public.documento_prazos
  set concluido_em = case when p_concluido then now() end,
      concluido_por = case when p_concluido then auth.uid() end
  where id = v.id;
end;
$$;

-- Mudança de data exige justificativa (fica na auditoria e no histórico do documento).
create function public.conferir_prazo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.documentos where id = new.documento_id and orgao_id = new.orgao_id) then
    raise exception 'documento de outro órgão' using errcode = '23514';
  end if;
  if new.setor_id is not null and not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id) then
    raise exception 'setor de outro órgão' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.vence_em is distinct from old.vence_em
     and length(trim(coalesce(new.justificativa, ''))) < 3
     and new.justificativa is not distinct from old.justificativa then
    raise exception 'informe a justificativa da alteração de prazo' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger documento_prazos_conferir before insert or update on public.documento_prazos
  for each row execute function public.conferir_prazo();
create trigger documento_prazos_atualizado before update on public.documento_prazos
  for each row execute function public.tocar_atualizado_em();

-- ---------------------------------------------------------------------------
-- Etiquetas
-- ---------------------------------------------------------------------------

create table public.etiquetas (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  cor text not null default '#1f4e79' check (cor ~ '^#[0-9a-fA-F]{6}$'),
  criado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

create table public.documento_etiquetas (
  documento_id uuid not null references public.documentos (id) on delete cascade,
  etiqueta_id uuid not null references public.etiquetas (id) on delete cascade,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now(),
  primary key (documento_id, etiqueta_id)
);

create index documento_etiquetas_etiqueta_idx on public.documento_etiquetas (etiqueta_id);

-- ---------------------------------------------------------------------------
-- Rascunhos com salvamento automático e trava de edição
-- ---------------------------------------------------------------------------

create table public.rascunhos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  tipo_id uuid references public.tipos_documento (id) on delete set null,
  autor_id uuid not null references public.usuarios (id) on delete cascade default auth.uid(),
  setor_id uuid references public.setores (id) on delete set null,
  -- o setor pode retomar a edição
  compartilhado boolean not null default false,
  titulo text,
  -- campos do formulário (assunto, texto, destinatários, campos personalizados, assinantes...)
  dados jsonb not null default '{}',
  versao int not null default 1,
  editando_por uuid references public.usuarios (id) on delete set null,
  editando_desde timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index rascunhos_autor_idx on public.rascunhos (orgao_id, autor_id);

create function public.pode_ver_rascunho(p_orgao uuid, p_autor uuid, p_compartilhado boolean, p_setor uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.is_membro(p_orgao)
    and (p_autor = auth.uid() or (p_compartilhado and p_setor in (select public.meus_setores(p_orgao)))), false);
$$;

-- Salva com controle de versão: quem tem a versão antiga recebe conflito em vez de
-- sobrescrever. A trava expira em 2 minutos sem salvar.
create function public.salvar_rascunho(
  p_orgao uuid, p_id uuid, p_versao int, p_tipo uuid, p_titulo text, p_dados jsonb, p_compartilhado boolean default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.rascunhos;
begin
  if not public.pode_editar(p_orgao) then
    raise exception 'sem permissão para redigir neste órgão' using errcode = '42501';
  end if;
  if p_tipo is not null and not exists (select 1 from public.tipos_documento where id = p_tipo and orgao_id = p_orgao) then
    raise exception 'tipo de documento inválido' using errcode = '23514';
  end if;

  if p_id is null then
    insert into public.rascunhos (orgao_id, tipo_id, setor_id, titulo, dados, compartilhado, editando_por, editando_desde)
    values (p_orgao, p_tipo, public.meu_setor(p_orgao), nullif(trim(p_titulo), ''), coalesce(p_dados, '{}'),
            coalesce(p_compartilhado, false), auth.uid(), now())
    returning * into v;
    return jsonb_build_object('id', v.id, 'versao', v.versao, 'salvo_em', v.atualizado_em);
  end if;

  select * into v from public.rascunhos where id = p_id and orgao_id = p_orgao for update;
  if v.id is null or not public.pode_ver_rascunho(v.orgao_id, v.autor_id, v.compartilhado, v.setor_id) then
    raise exception 'rascunho não encontrado' using errcode = 'P0002';
  end if;
  if v.editando_por is not null and v.editando_por <> auth.uid() and v.editando_desde > now() - interval '2 minutes' then
    return jsonb_build_object('conflito', 'em_edicao', 'editando_por',
      (select coalesce(nullif(u.nome, ''), u.email) from public.usuarios u where u.id = v.editando_por));
  end if;
  if p_versao is distinct from v.versao then
    return jsonb_build_object('conflito', 'versao', 'versao', v.versao);
  end if;

  update public.rascunhos
  set tipo_id = coalesce(p_tipo, tipo_id),
      titulo = nullif(trim(p_titulo), ''),
      dados = coalesce(p_dados, dados),
      compartilhado = case when v.autor_id = auth.uid() then coalesce(p_compartilhado, compartilhado) else compartilhado end,
      versao = versao + 1,
      editando_por = auth.uid(),
      editando_desde = now(),
      atualizado_em = now()
  where id = v.id
  returning * into v;
  return jsonb_build_object('id', v.id, 'versao', v.versao, 'salvo_em', v.atualizado_em);
end;
$$;

-- Assume a edição (ao abrir o rascunho). Devolve quem está editando, se a trava for de outra pessoa.
create function public.travar_rascunho(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.rascunhos;
begin
  select * into v from public.rascunhos where id = p_id for update;
  if v.id is null or not public.pode_ver_rascunho(v.orgao_id, v.autor_id, v.compartilhado, v.setor_id) then
    raise exception 'rascunho não encontrado' using errcode = 'P0002';
  end if;
  if v.editando_por is not null and v.editando_por <> auth.uid() and v.editando_desde > now() - interval '2 minutes' then
    return jsonb_build_object('livre', false, 'editando_por',
      (select coalesce(nullif(u.nome, ''), u.email) from public.usuarios u where u.id = v.editando_por));
  end if;
  update public.rascunhos set editando_por = auth.uid(), editando_desde = now() where id = v.id;
  return jsonb_build_object('livre', true, 'versao', v.versao);
end;
$$;

-- ---------------------------------------------------------------------------
-- Busca avançada
-- ---------------------------------------------------------------------------

alter table public.documentos add column busca tsvector generated always as (
  to_tsvector('portuguese',
    coalesce(protocolo, '') || ' ' || coalesce(assunto, '') || ' ' || coalesce(interessado, '') || ' '
    || coalesce(destinatario, '') || ' ' || regexp_replace(coalesce(texto, ''), '<[^>]+>', ' ', 'g'))
) stored;

create index documentos_busca_idx on public.documentos using gin (busca);

-- Busca com filtros combináveis. Roda com os direitos de quem chama (RLS vale).
-- p_setor: setor participante (atual, destino ou por onde passou).
-- p_usuario: pessoa envolvida (autor, responsável, quem movimentou ou recebeu).
-- p_situacao: tramitando | concluido | arquivado | vencido.
create function public.buscar_documentos(
  p_orgao uuid,
  p_termo text default null,
  p_de date default null,
  p_ate date default null,
  p_tipo uuid default null,
  p_assunto text default null,
  p_assunto_id uuid default null,
  p_etapa uuid default null,
  p_situacao text default null,
  p_setor uuid default null,
  p_usuario uuid default null,
  p_numero int default null,
  p_ano int default null,
  p_etiqueta uuid default null,
  p_interessado text default null,
  p_limite int default 100
)
returns setof public.documentos
language sql stable security invoker set search_path = ''
as $$
  select d.* from public.documentos d
  where d.orgao_id = p_orgao
    and (p_termo is null or trim(p_termo) = '' or d.busca @@ websearch_to_tsquery('portuguese', p_termo)
         or d.protocolo = trim(p_termo))
    and (p_de is null or d.criado_em >= p_de::timestamp at time zone 'America/Sao_Paulo')
    and (p_ate is null or d.criado_em < (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
    and (p_tipo is null or d.tipo_id = p_tipo)
    and (p_assunto is null or trim(p_assunto) = '' or d.assunto ilike '%' || trim(p_assunto) || '%')
    and (p_assunto_id is null or d.assunto_id = p_assunto_id
         or d.assunto_id in (select a.id from public.assuntos a where a.pai_id = p_assunto_id))
    and (p_etapa is null or d.etapa_id = p_etapa)
    and (p_situacao is null or p_situacao = ''
         or (p_situacao = 'tramitando' and d.publicado_em is null and d.arquivado_em is null)
         or (p_situacao = 'concluido' and d.publicado_em is not null and d.arquivado_em is null)
         or (p_situacao = 'arquivado' and d.arquivado_em is not null)
         or (p_situacao = 'vencido' and d.arquivado_em is null and d.publicado_em is null and d.prazo < current_date))
    and (p_setor is null or d.setor_id = p_setor
         or exists (select 1 from public.tramitacoes t where t.documento_id = d.id and t.setor_destino_id = p_setor)
         or exists (select 1 from public.documento_destinos dd where dd.documento_id = d.id and dd.setor_id = p_setor))
    and (p_usuario is null or d.criado_por = p_usuario or d.responsavel_id = p_usuario
         or exists (select 1 from public.tramitacoes t where t.documento_id = d.id
                    and (t.usuario_id = p_usuario or t.usuario_destino_id = p_usuario)))
    and (p_numero is null or d.numero = p_numero)
    and (p_ano is null or d.ano = p_ano)
    and (p_etiqueta is null or exists (select 1 from public.documento_etiquetas de where de.documento_id = d.id and de.etiqueta_id = p_etiqueta))
    and (p_interessado is null or trim(p_interessado) = '' or d.interessado ilike '%' || trim(p_interessado) || '%')
  order by d.criado_em desc
  limit least(coalesce(p_limite, 100), 500);
$$;

-- ---------------------------------------------------------------------------
-- Listas de usuários com os novos campos
-- ---------------------------------------------------------------------------

drop function public.usuarios_do_orgao(uuid);
create function public.usuarios_do_orgao(p_orgao uuid)
returns table (
  usuario_id uuid, nome text, email text, papel public.papel_orgao, ativo boolean,
  setor_id uuid, cargo text, criado_em timestamptz, ultimo_acesso timestamptz,
  cpf text, acesso_total boolean, ver_dados_pessoais boolean, setores_secundarios uuid[],
  afastado_de date, afastado_ate date
)
language sql stable security definer set search_path = ''
as $$
  select m.usuario_id, u.nome, u.email, m.papel, m.ativo, m.setor_id, m.cargo, m.criado_em, a.last_sign_in_at,
         case when public.ver_dados_pessoais(p_orgao) then u.cpf
              when u.cpf is not null then '***.' || substr(u.cpf, 4, 3) || '.' || substr(u.cpf, 7, 3) || '-**' end,
         m.acesso_total, m.ver_dados_pessoais,
         coalesce((select array_agg(ms.setor_id) from public.membro_setores ms
                   where ms.orgao_id = m.orgao_id and ms.usuario_id = m.usuario_id), '{}'),
         u.afastado_de, u.afastado_ate
  from public.membros m
  join public.usuarios u on u.id = m.usuario_id
  left join auth.users a on a.id = m.usuario_id
  where m.orgao_id = p_orgao
    and public.is_membro(p_orgao)
  order by u.nome, u.email;
$$;

drop function public.pessoas_do_orgao(uuid);
create function public.pessoas_do_orgao(p_orgao uuid)
returns table (usuario_id uuid, nome text, setor_id uuid, cargo text, afastado_ate date)
language sql stable security definer set search_path = ''
as $$
  select m.usuario_id, coalesce(nullif(u.nome, ''), u.email), m.setor_id, m.cargo,
         case when current_date between coalesce(u.afastado_de, current_date) and u.afastado_ate then u.afastado_ate end
  from public.membros m
  join public.usuarios u on u.id = m.usuario_id
  where m.orgao_id = p_orgao and m.ativo and public.is_membro(p_orgao)
  order by 2;
$$;

-- ---------------------------------------------------------------------------
-- Consistência entre órgãos para as novas tabelas
-- ---------------------------------------------------------------------------

create function public.conferir_orgao_f1()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'membro_setores' then
    if not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id)
       or not exists (select 1 from public.membros where usuario_id = new.usuario_id and orgao_id = new.orgao_id) then
      raise exception 'setor ou usuário de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'documento_etiquetas' then
    if not exists (select 1 from public.documentos where id = new.documento_id and orgao_id = new.orgao_id)
       or not exists (select 1 from public.etiquetas where id = new.etiqueta_id and orgao_id = new.orgao_id) then
      raise exception 'documento ou etiqueta de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'assuntos' then
    if (new.pai_id is not null and not exists (select 1 from public.assuntos where id = new.pai_id and orgao_id = new.orgao_id))
       or (new.setor_id is not null and not exists (select 1 from public.setores where id = new.setor_id and orgao_id = new.orgao_id)) then
      raise exception 'assunto superior ou setor de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'documentos' then
    if new.assunto_id is not null and not exists (select 1 from public.assuntos where id = new.assunto_id and orgao_id = new.orgao_id) then
      raise exception 'assunto de outro órgão' using errcode = '23514';
    end if;
  elsif tg_table_name = 'anexos' then
    if new.tramitacao_id is not null and not exists (
      select 1 from public.tramitacoes where id = new.tramitacao_id and documento_id = new.documento_id
    ) then
      raise exception 'despacho de outro documento' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger membro_setores_mesmo_orgao before insert or update on public.membro_setores
  for each row execute function public.conferir_orgao_f1();
create trigger documento_etiquetas_mesmo_orgao before insert or update on public.documento_etiquetas
  for each row execute function public.conferir_orgao_f1();
create trigger assuntos_mesmo_orgao before insert or update on public.assuntos
  for each row execute function public.conferir_orgao_f1();
create trigger documentos_assunto_mesmo_orgao before insert or update of assunto_id on public.documentos
  for each row execute function public.conferir_orgao_f1();
create trigger anexos_despacho_mesmo_documento before insert or update of tramitacao_id on public.anexos
  for each row execute function public.conferir_orgao_f1();

do $$
declare
  t text;
begin
  foreach t in array array['membro_setores', 'feriados', 'assuntos', 'documento_prazos', 'etiquetas', 'documento_etiquetas'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- RLS das novas tabelas
-- ---------------------------------------------------------------------------

alter table public.membro_setores enable row level security;
alter table public.feriados enable row level security;
alter table public.assuntos enable row level security;
alter table public.documento_prazos enable row level security;
alter table public.etiquetas enable row level security;
alter table public.documento_etiquetas enable row level security;
alter table public.rascunhos enable row level security;

create policy "membros veem setores secundários" on public.membro_setores
  for select to authenticated using (public.is_membro(orgao_id));
create policy "administrador define setores secundários" on public.membro_setores
  for insert to authenticated with check (public.pode_configurar(orgao_id));
create policy "administrador remove setores secundários" on public.membro_setores
  for delete to authenticated using (public.pode_configurar(orgao_id));

create policy "calendário é público" on public.feriados
  for select to anon, authenticated using (true);
create policy "administrador inclui feriados" on public.feriados
  for insert to authenticated with check (public.pode_configurar(orgao_id));
create policy "administrador altera feriados" on public.feriados
  for update to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));
create policy "administrador remove feriados" on public.feriados
  for delete to authenticated using (public.pode_configurar(orgao_id));

create policy "membros veem assuntos" on public.assuntos
  for select to authenticated using (public.is_membro(orgao_id));
create policy "administrador inclui assuntos" on public.assuntos
  for insert to authenticated with check (public.pode_configurar(orgao_id));
create policy "administrador altera assuntos" on public.assuntos
  for update to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));
create policy "administrador remove assuntos" on public.assuntos
  for delete to authenticated using (public.pode_configurar(orgao_id));

create policy "autorizados veem os prazos" on public.documento_prazos
  for select to authenticated using (public.pode_ver_documento(documento_id));
create policy "editor cria prazos" on public.documento_prazos
  for insert to authenticated
  with check (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id) and criado_por = auth.uid());
create policy "editor altera prazos" on public.documento_prazos
  for update to authenticated
  using (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id))
  with check (public.pode_editar(orgao_id));
create policy "editor remove prazo aberto" on public.documento_prazos
  for delete to authenticated
  using (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id) and concluido_em is null);
revoke update on public.documento_prazos from anon, authenticated;
grant update (descricao, vence_em, setor_id, responsavel_id, justificativa) on public.documento_prazos to authenticated;

create policy "membros veem etiquetas" on public.etiquetas
  for select to authenticated using (public.is_membro(orgao_id));
create policy "gestão cria etiquetas" on public.etiquetas
  for insert to authenticated
  with check (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id));
create policy "gestão altera etiquetas" on public.etiquetas
  for update to authenticated
  using (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id))
  with check (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id));
create policy "gestão remove etiquetas" on public.etiquetas
  for delete to authenticated
  using (public.tem_papel(orgao_id, array['administrador', 'gestor']::public.papel_orgao[]) and public.escrita_liberada(orgao_id));

create policy "autorizados veem etiquetas do documento" on public.documento_etiquetas
  for select to authenticated using (public.pode_ver_documento(documento_id));
create policy "editor aplica etiquetas" on public.documento_etiquetas
  for insert to authenticated with check (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id));
create policy "editor retira etiquetas" on public.documento_etiquetas
  for delete to authenticated using (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id));

create policy "autor e setor veem rascunhos" on public.rascunhos
  for select to authenticated using (public.pode_ver_rascunho(orgao_id, autor_id, compartilhado, setor_id));
create policy "autor remove rascunho" on public.rascunhos
  for delete to authenticated using (autor_id = auth.uid() and public.is_membro(orgao_id));
-- inclusão e alteração só por salvar_rascunho() / travar_rascunho()
revoke insert, update on public.rascunhos from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Permissões de funções
-- ---------------------------------------------------------------------------

revoke execute on function public.conferir_movimentacao() from public, anon, authenticated;
revoke execute on function public.preencher_setor_usuario() from public, anon, authenticated;
revoke execute on function public.conferir_prazo() from public, anon, authenticated;
revoke execute on function public.conferir_orgao_f1() from public, anon, authenticated;
revoke execute on function public.retificar_identidade(uuid, uuid, text, text, text) from public, anon;
revoke execute on function public.carregar_feriados_nacionais(uuid, int) from public, anon;
revoke execute on function public.concluir_prazo(uuid, boolean) from public, anon;
revoke execute on function public.salvar_rascunho(uuid, uuid, int, uuid, text, jsonb, boolean) from public, anon;
revoke execute on function public.travar_rascunho(uuid) from public, anon;
revoke execute on function public.buscar_documentos(uuid, text, date, date, uuid, text, uuid, uuid, text, uuid, uuid, int, int, uuid, text, int) from public, anon;
revoke execute on function public.usuarios_do_orgao(uuid) from public, anon;
revoke execute on function public.pessoas_do_orgao(uuid) from public, anon;
grant execute on function public.retificar_identidade(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.carregar_feriados_nacionais(uuid, int) to authenticated, service_role;
grant execute on function public.concluir_prazo(uuid, boolean) to authenticated;
grant execute on function public.salvar_rascunho(uuid, uuid, int, uuid, text, jsonb, boolean) to authenticated;
grant execute on function public.travar_rascunho(uuid) to authenticated;
grant execute on function public.buscar_documentos(uuid, text, date, date, uuid, text, uuid, uuid, text, uuid, uuid, int, int, uuid, text, int) to authenticated;
grant execute on function public.usuarios_do_orgao(uuid) to authenticated;
grant execute on function public.pessoas_do_orgao(uuid) to authenticated;
