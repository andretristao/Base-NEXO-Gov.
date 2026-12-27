-- Processo com workflow (TR PREVINA, req. 093 a 107).
-- O assunto pode ter fluxo próprio, setor inicial e setores que podem abrir. Cada etapa pode ser
-- obrigatória (não se pula num fluxo sequencial), aceitar retorno só para etapas previstas, ser
-- recebida por vários setores, ser avançada por vários setores, exigir a escolha do setor, trazer
-- modelo de despacho, ter prazo próprio e pedir o resultado (deferido, indeferido etc.).
-- O tipo pode ter máscara de numeração própria (ex.: "{NUMERO:5}/{ANO}-{SIGLA}").

-- ---------------------------------------------------------------------------
-- Configuração
-- ---------------------------------------------------------------------------

alter table public.fluxos add column sequencial boolean not null default false;
comment on column public.fluxos.sequencial is 'Etapas seguem a ordem: não se pula etapa obrigatória e só se volta para etapas previstas.';

alter table public.etapas
  add column obrigatoria boolean not null default false,
  add column retornos uuid[] not null default '{}',
  add column setores_recebem uuid[] not null default '{}',
  add column setores_avancam uuid[] not null default '{}',
  add column escolher_setor boolean not null default false,
  add column modelo_id uuid references public.modelos_documento (id) on delete set null,
  add column prazo_dias int check (prazo_dias is null or prazo_dias between 1 and 3650),
  add column prazo_uteis boolean not null default true,
  add column pede_resultado boolean not null default false;

alter table public.assuntos
  add column fluxo_id uuid references public.fluxos (id) on delete set null,
  add column setores_abertura uuid[];

alter table public.tipos_documento
  add column mascara text check (mascara is null or (length(mascara) <= 80 and mascara like '%{NUMERO%'));

create table public.resultados_processo (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  sentido text not null default 'neutro' check (sentido in ('favoravel', 'desfavoravel', 'neutro')),
  ordem int not null default 0,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);
comment on table public.resultados_processo is 'Situações finais configuráveis: deferido, indeferido, aprovado, reprovado, cancelado...';

alter table public.documentos
  add column fluxo_id uuid references public.fluxos (id) on delete set null,
  add column etapa_desde timestamptz,
  add column etapa_vence date,
  add column resultado_id uuid references public.resultados_processo (id) on delete set null,
  add column resultado_em timestamptz,
  add column identificador text;

alter table public.tramitacoes add column resultado_nome text;

alter table public.documento_destinos drop constraint documento_destinos_origem_check;
alter table public.documento_destinos add constraint documento_destinos_origem_check
  check (origem in ('destino', 'encaminhamento', 'etapa'));

-- documentos existentes: fluxo do tipo e entrada na etapa atual
do $$
begin
  perform set_config('nexo.tramitando', 'sim', true);
  update public.documentos d set fluxo_id = t.fluxo_id from public.tipos_documento t where t.id = d.tipo_id and d.fluxo_id is null;
  update public.documentos d set etapa_desde = coalesce(
    (select max(m.criado_em) from public.tramitacoes m where m.documento_id = d.id and m.etapa_destino_id = d.etapa_id), d.criado_em)
  where d.etapa_desde is null;
  perform set_config('nexo.tramitando', '', true);
end;
$$;

-- Etapas e setores citados nas listas precisam ser do mesmo órgão (e as de retorno, do mesmo fluxo).
create function public.conferir_etapa()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from unnest(new.setores_recebem || new.setores_avancam) s
             where not exists (select 1 from public.setores x where x.id = s and x.orgao_id = new.orgao_id)) then
    raise exception 'setor de outro órgão na etapa' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(new.retornos) r
             where not exists (select 1 from public.etapas x where x.id = r and x.fluxo_id = new.fluxo_id and x.id <> new.id)) then
    raise exception 'retorno para etapa de outro fluxo' using errcode = '23514';
  end if;
  if new.modelo_id is not null and not exists (select 1 from public.modelos_documento m where m.id = new.modelo_id and m.orgao_id = new.orgao_id) then
    raise exception 'modelo de outro órgão' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger etapas_conferir before insert or update on public.etapas
  for each row execute function public.conferir_etapa();

create function public.conferir_assunto_fluxo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.fluxo_id is not null and not exists (select 1 from public.fluxos f where f.id = new.fluxo_id and f.orgao_id = new.orgao_id) then
    raise exception 'fluxo de outro órgão' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(coalesce(new.setores_abertura, '{}')) s
             where not exists (select 1 from public.setores x where x.id = s and x.orgao_id = new.orgao_id)) then
    raise exception 'setor de outro órgão' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger assuntos_conferir_fluxo before insert or update of fluxo_id, setores_abertura on public.assuntos
  for each row execute function public.conferir_assunto_fluxo();

-- Número na máscara do tipo: {SIGLA}, {NUMERO}, {NUMERO:5} (com zeros), {ANO}, {SETOR}.
create function public.aplicar_mascara(p_mascara text, p_sigla text, p_numero int, p_ano int, p_setor text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := p_mascara;
  m text[];
begin
  if p_mascara is null or p_numero is null then return null; end if;
  for m in select regexp_matches(p_mascara, '\{NUMERO:(\d)\}', 'g') loop
    v := replace(v, '{NUMERO:' || m[1] || '}', lpad(p_numero::text, m[1]::int, '0'));
  end loop;
  v := replace(v, '{NUMERO}', p_numero::text);
  v := replace(v, '{ANO}', p_ano::text);
  v := replace(v, '{SIGLA}', coalesce(p_sigla, ''));
  v := replace(v, '{SETOR}', coalesce(p_setor, ''));
  return trim(v);
end;
$$;

-- Prazo da etapa a partir de hoje (dias úteis pelo calendário do órgão ou corridos).
create function public.vencimento_etapa(p_orgao uuid, p_etapa public.etapas)
returns date
language sql stable security definer set search_path = ''
as $$
  select case when p_etapa.prazo_dias is null then null
    else public.calcular_prazo(p_orgao, (now() at time zone 'America/Sao_Paulo')::date, p_etapa.prazo_dias, p_etapa.prazo_uteis) end;
$$;

-- ---------------------------------------------------------------------------
-- Abertura: fluxo do assunto, setor inicial, restrição por setor e máscara
-- ---------------------------------------------------------------------------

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
    -- abertura restrita a setores (req. 100); a Central segue a Carta de Serviços
    if not v_central and v_assunto.setores_abertura is not null and cardinality(v_assunto.setores_abertura) > 0
       and auth.uid() is not null and not public.tem_papel(new.orgao_id, array['administrador']::public.papel_orgao[])
       and not exists (select 1 from public.meus_setores(new.orgao_id) s where s = any (v_assunto.setores_abertura)) then
      raise exception 'seu setor não está autorizado a abrir processos de %', v_assunto.nome using errcode = '42501';
    end if;
  end if;

  -- fluxo do assunto (workflow por assunto, req. 093) ou do tipo
  new.fluxo_id := coalesce(v_assunto.fluxo_id, v_tipo.fluxo_id);
  select * into v_etapa from public.etapas
  where fluxo_id = new.fluxo_id
  order by ordem, criado_em
  limit 1;
  if v_etapa.id is null then
    raise exception 'o fluxo deste documento não tem etapas' using errcode = '23514';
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
  new.etapa_desde := now();
  new.etapa_vence := public.vencimento_etapa(new.orgao_id, v_etapa);
  new.resultado_id := null;
  new.resultado_em := null;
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
  -- setor padrão da etapa; sem nenhum, vai ao setor central de distribuição (req. 122).
  -- Assunto com fluxo próprio define o setor inicial também nos documentos internos (req. 094).
  new.setor_id := case when v_perfil.id is not null
    then coalesce(v_servico.setor_id, v_assunto.setor_id,
                  (select o.setor_distribuicao_id from public.orgaos o where o.id = new.orgao_id), v_etapa.setor_id)
    else coalesce(case when v_assunto.fluxo_id is not null then v_assunto.setor_id end,
                  v_etapa.setor_id, v_servico.setor_id, v_assunto.setor_id, new.setor_origem_id)
  end;
  new.identificador := public.aplicar_mascara(v_tipo.mascara, v_tipo.sigla, new.numero, new.ano,
    (select s.sigla from public.setores s where s.id = coalesce(new.setor_origem_id, new.setor_id)));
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

-- Setores que recebem a etapa inicial junto com o setor responsável (req. 103).
create function public.receber_etapa_inicial()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.documento_destinos (orgao_id, documento_id, setor_id, origem)
  select new.orgao_id, new.id, s, 'etapa'
  from public.etapas e, unnest(e.setores_recebem) s
  where e.id = new.etapa_id and s is distinct from new.setor_id
  on conflict (documento_id, setor_id) do nothing;
  return null;
end;
$$;

create trigger documentos_receber_etapa after insert on public.documentos
  for each row execute function public.receber_etapa_inicial();

-- ---------------------------------------------------------------------------
-- Tramitação com as regras do fluxo
-- ---------------------------------------------------------------------------

-- Quem movimenta: a regra geral (setor onde está, responsável, acesso total) ou um dos
-- setores autorizados a avançar a etapa atual (req. 104).
create function public.pode_avancar(p_orgao uuid, p_etapa uuid, p_setor uuid, p_responsavel uuid, p_criado_por uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.pode_movimentar_linha(p_orgao, p_setor, p_responsavel, p_criado_por)
    or exists (select 1 from public.etapas e, public.meus_setores(p_orgao) s where e.id = p_etapa and s = any (e.setores_avancam));
$$;

create or replace function public.conferir_movimentacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('nexo.tramitando', true), '') = 'sim'
     and auth.uid() is not null
     and not public.pode_avancar(old.orgao_id, old.etapa_id, old.setor_id, old.responsavel_id, old.criado_por) then
    raise exception 'você só movimenta documentos dos setores em que atua' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Próximas etapas permitidas a partir da atual (para a tela e para a regra).
create function public.etapas_permitidas(p_documento uuid)
returns table (etapa_id uuid, motivo text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_fluxo public.fluxos;
  v_atual public.etapas;
  e public.etapas;
  v_pulada text;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_ver_documento(v_doc.id) then return; end if;
  select * into v_fluxo from public.fluxos where id = v_doc.fluxo_id;
  select * into v_atual from public.etapas where id = v_doc.etapa_id;
  for e in select * from public.etapas where fluxo_id = v_doc.fluxo_id order by ordem, criado_em loop
    etapa_id := e.id;
    motivo := null;
    if v_fluxo.sequencial and e.id <> v_atual.id then
      if e.ordem < v_atual.ordem and not (e.id = any (v_atual.retornos)) then
        motivo := 'retorno não previsto no fluxo';
      elsif e.ordem > v_atual.ordem then
        select x.nome into v_pulada from public.etapas x
        where x.fluxo_id = v_doc.fluxo_id and x.obrigatoria and x.ordem > v_atual.ordem and x.ordem < e.ordem
          and not exists (select 1 from public.tramitacoes m where m.documento_id = v_doc.id and m.etapa_destino_id = x.id)
        order by x.ordem limit 1;
        if v_pulada is not null then motivo := 'antes passa pela etapa obrigatória ' || v_pulada; end if;
      end if;
    end if;
    return next;
  end loop;
end;
$$;

drop function public.tramitar_documento(uuid, uuid, uuid, text, uuid, date);

create function public.tramitar_documento(
  p_documento uuid,
  p_etapa uuid,
  p_setor uuid default null,
  p_despacho text default null,
  p_usuario uuid default null,
  p_prazo date default null,
  p_resultado uuid default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_etapa public.etapas;
  v_setor public.setores;
  v_usuario public.usuarios;
  v_resultado public.resultados_processo;
  v_bloqueio text;
  -- auth.uid() nulo só acontece com service role (seed); anon não tem execute
  v_sistema boolean := auth.uid() is null;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null
     or not (v_sistema or (public.pode_editar(v_doc.orgao_id) and public.pode_ver_documento(v_doc.id))) then
    raise exception 'sem permissão para tramitar este documento' using errcode = '42501';
  end if;

  select * into v_etapa from public.etapas where id = p_etapa;
  if v_etapa.id is null or v_etapa.fluxo_id is distinct from v_doc.fluxo_id then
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
  -- regras do fluxo sequencial (req. 102)
  if not v_sistema then
    select motivo into v_bloqueio from public.etapas_permitidas(v_doc.id) where etapa_id = v_etapa.id;
    if v_bloqueio is not null then
      raise exception 'não é possível enviar para "%": %', v_etapa.nome, v_bloqueio using errcode = '23514';
    end if;
  end if;
  if v_etapa.escolher_setor and p_setor is null then
    raise exception 'a etapa "%" pede que você escolha o setor de destino', v_etapa.nome using errcode = '23514';
  end if;
  if p_resultado is not null then
    select * into v_resultado from public.resultados_processo where id = p_resultado and orgao_id = v_doc.orgao_id and ativo;
    if v_resultado.id is null then
      raise exception 'resultado inválido' using errcode = '23514';
    end if;
  elsif v_etapa.pede_resultado then
    raise exception 'informe o resultado do processo (deferido, indeferido...) para a etapa "%"', v_etapa.nome using errcode = '23514';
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
      etapa_desde = case when v_etapa.id <> v_doc.etapa_id then now() else etapa_desde end,
      etapa_vence = case when v_etapa.id <> v_doc.etapa_id then coalesce(p_prazo, public.vencimento_etapa(v_doc.orgao_id, v_etapa))
                         else coalesce(p_prazo, etapa_vence) end,
      resultado_id = coalesce(v_resultado.id, resultado_id),
      resultado_em = case when v_resultado.id is not null then now() else resultado_em end,
      publicado_em = case when v_etapa.natureza = 'conclusao' then now() else publicado_em end,
      arquivado_em = case when v_etapa.natureza = 'arquivamento' then now() else arquivado_em end
  where id = v_doc.id;
  perform set_config('nexo.tramitando', '', true);

  -- setores que recebem a etapa junto com o responsável (req. 103)
  if v_etapa.id <> v_doc.etapa_id then
    insert into public.documento_destinos (orgao_id, documento_id, setor_id, origem)
    select v_doc.orgao_id, v_doc.id, s, 'etapa' from unnest(v_etapa.setores_recebem) s
    where s is distinct from v_setor.id and exists (select 1 from public.setores x where x.id = s and x.ativo)
    on conflict (documento_id, setor_id) do update
      set concluido_em = null, concluido_por = null, arquivado_em = null, arquivado_por = null, ciente_em = null, ciente_por = null;
  end if;

  insert into public.tramitacoes
    (orgao_id, documento_id, etapa_origem_id, etapa_destino_id, setor_destino_id, etapa_nome, setor_nome,
     despacho, usuario_id, usuario_destino_id, usuario_destino_nome, prazo, resultado_nome)
  values
    (v_doc.orgao_id, v_doc.id, v_doc.etapa_id, v_etapa.id, v_setor.id, v_etapa.nome, v_setor.nome,
     nullif(trim(p_despacho), ''), auth.uid(), v_usuario.id, nullif(coalesce(v_usuario.nome, v_usuario.email), ''), p_prazo,
     v_resultado.nome);
end;
$$;

-- ---------------------------------------------------------------------------
-- Acesso
-- ---------------------------------------------------------------------------

alter table public.resultados_processo enable row level security;
create policy "membros veem resultados" on public.resultados_processo
  for select to authenticated using (public.is_membro(orgao_id));
create policy "administrador gerencia resultados" on public.resultados_processo
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));
create trigger resultados_processo_auditoria after insert or update or delete on public.resultados_processo
  for each row execute function public.auditar();

grant update (fluxo_id, setores_abertura) on public.assuntos to authenticated;

revoke execute on function public.conferir_etapa() from public, anon, authenticated;
revoke execute on function public.conferir_assunto_fluxo() from public, anon, authenticated;
revoke execute on function public.receber_etapa_inicial() from public, anon, authenticated;
revoke execute on function public.vencimento_etapa(uuid, public.etapas) from public, anon, authenticated;
revoke execute on function public.pode_avancar(uuid, uuid, uuid, uuid, uuid) from public, anon;
revoke execute on function public.etapas_permitidas(uuid) from public, anon;
revoke execute on function public.tramitar_documento(uuid, uuid, uuid, text, uuid, date, uuid) from public, anon;
grant execute on function public.pode_avancar(uuid, uuid, uuid, uuid, uuid) to authenticated;
grant execute on function public.etapas_permitidas(uuid) to authenticated;
grant execute on function public.tramitar_documento(uuid, uuid, uuid, text, uuid, date, uuid) to authenticated, service_role;
