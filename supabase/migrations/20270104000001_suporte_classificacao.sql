-- NEXO Gov · F6a (POC PREVINA)
-- Suporte técnico dentro da plataforma (req. 157 a 160) e Plano de Classificação de
-- Documentos com regras automáticas e reclassificação (req. 161 a 164).

-- ===========================================================================
-- Suporte técnico
-- ===========================================================================
-- O usuário do órgão abre o chamado; a equipe NEXO (superadmin) atende. Nada é gravado direto
-- nas tabelas: tudo passa pelas funções abaixo, que registram cada passo no histórico.

create table public.chamados (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  numero int not null,
  ano int not null,
  solicitante_id uuid not null references public.usuarios (id) on delete restrict,
  solicitante_nome text not null,
  titulo text not null check (length(trim(titulo)) between 3 and 200),
  categoria text not null default 'duvida'
    check (categoria in ('duvida', 'falha', 'indisponibilidade', 'sugestao', 'outro')),
  prioridade text not null default 'normal' check (prioridade in ('normal', 'alta', 'critica')),
  situacao text not null default 'aberto'
    check (situacao in ('aberto', 'em_atendimento', 'aguardando_usuario', 'encerrado')),
  -- 1 atendimento, 2 suporte especializado, 3 desenvolvimento
  nivel smallint not null default 1 check (nivel between 1 and 3),
  atendente_id uuid references public.usuarios (id) on delete set null,
  atendente_nome text,
  resumo text,
  encerrado_em timestamptz,
  encerrado_por_nome text,
  avaliacao_nota smallint check (avaliacao_nota between 1 and 5),
  avaliacao_comentario text,
  avaliado_em timestamptz,
  reaberturas int not null default 0,
  ultima_mensagem_em timestamptz not null default now(),
  lido_solicitante_em timestamptz not null default now(),
  lido_suporte_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (orgao_id, ano, numero)
);

create index chamados_orgao_idx on public.chamados (orgao_id, situacao, ultima_mensagem_em desc);
create index chamados_solicitante_idx on public.chamados (solicitante_id, ultima_mensagem_em desc);

comment on table public.chamados is 'Chamados de suporte técnico (req. 157-160). Escrita só pelas funções *_chamado.';

create table public.chamado_mensagens (
  id bigint generated always as identity primary key,
  chamado_id uuid not null references public.chamados (id) on delete cascade,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  autor_id uuid references public.usuarios (id) on delete set null,
  autor_nome text not null,
  -- usuario: quem abriu; suporte: equipe NEXO; sistema: evento (assumido, encaminhado, encerrado...)
  papel text not null check (papel in ('usuario', 'suporte', 'sistema')),
  texto text not null check (length(trim(texto)) > 0),
  anexos jsonb not null default '[]'::jsonb check (jsonb_typeof(anexos) = 'array'),
  criado_em timestamptz not null default now()
);

create index chamado_mensagens_idx on public.chamado_mensagens (chamado_id, id);

create trigger chamados_atualizado_em before update on public.chamados
  for each row execute function public.tocar_atualizado_em();

-- Histórico preservado: mensagem não muda nem some.
create function public.chamado_mensagem_imutavel()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'o histórico do chamado não pode ser alterado' using errcode = '42501';
end;
$$;

create trigger chamado_mensagens_imutaveis before update or delete on public.chamado_mensagens
  for each row when (pg_trigger_depth() = 0) execute function public.chamado_mensagem_imutavel();

-- Quem vê: quem abriu, o administrador do órgão e a equipe NEXO.
create function public.pode_ver_chamado(p_chamado uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.chamados c
    where c.id = p_chamado
      and (public.is_superadmin() or c.solicitante_id = auth.uid()
           or public.tem_papel(c.orgao_id, array['administrador']::public.papel_orgao[]))
  );
$$;

alter table public.chamados enable row level security;
alter table public.chamado_mensagens enable row level security;

create policy "autorizados veem chamados" on public.chamados
  for select to authenticated
  using (public.is_superadmin() or solicitante_id = auth.uid()
         or public.tem_papel(orgao_id, array['administrador']::public.papel_orgao[]));
create policy "autorizados veem mensagens de chamados" on public.chamado_mensagens
  for select to authenticated using (public.pode_ver_chamado(chamado_id));

grant select on public.chamados, public.chamado_mensagens to authenticated;

create function public.nome_usuario(p_usuario uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(nullif(trim(u.nome), ''), u.email) from public.usuarios u where u.id = p_usuario;
$$;

-- Confere a lista de anexos de uma mensagem: arquivos já enviados para <orgao>/<chamado>/.
create function public.conferir_anexos_chamado(p_orgao uuid, p_chamado uuid, p_anexos jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  a jsonb;
  v_saida jsonb := '[]'::jsonb;
begin
  if p_anexos is null or p_anexos = 'null'::jsonb then return v_saida; end if;
  if jsonb_typeof(p_anexos) <> 'array' or jsonb_array_length(p_anexos) > 10 then
    raise exception 'envie no máximo 10 arquivos por mensagem' using errcode = '23514';
  end if;
  for a in select * from jsonb_array_elements(p_anexos) loop
    if coalesce(a ->> 'caminho', '') not like p_orgao::text || '/' || p_chamado::text || '/%'
       or coalesce(a ->> 'caminho', '') like '%..%'
       or length(trim(coalesce(a ->> 'nome', ''))) = 0 then
      raise exception 'anexo inválido' using errcode = '23514';
    end if;
    v_saida := v_saida || jsonb_build_array(jsonb_build_object(
      'caminho', a ->> 'caminho', 'nome', left(a ->> 'nome', 200),
      'tamanho', coalesce((a ->> 'tamanho')::bigint, 0), 'tipo', left(coalesce(a ->> 'tipo', ''), 100)));
  end loop;
  return v_saida;
end;
$$;

create function public.registrar_mensagem_chamado(p_chamado uuid, p_papel text, p_texto text, p_anexos jsonb default '[]')
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_orgao uuid;
begin
  select orgao_id into v_orgao from public.chamados where id = p_chamado;
  insert into public.chamado_mensagens (chamado_id, orgao_id, autor_id, autor_nome, papel, texto, anexos)
  values (p_chamado, v_orgao, auth.uid(),
          case when p_papel = 'sistema' then coalesce(public.nome_usuario(auth.uid()), 'Sistema')
               else coalesce(public.nome_usuario(auth.uid()), 'Usuário') end,
          p_papel, trim(p_texto), coalesce(p_anexos, '[]'::jsonb))
  returning id into v_id;
  update public.chamados set ultima_mensagem_em = now() where id = p_chamado;
  return v_id;
end;
$$;

create function public.rotulo_nivel_suporte(p_nivel int)
returns text
language sql immutable set search_path = ''
as $$
  select case p_nivel when 1 then 'nível 1 (atendimento)' when 2 then 'nível 2 (suporte especializado)'
                      else 'nível 3 (desenvolvimento)' end;
$$;

-- Abre o chamado com a primeira mensagem. O id pode vir pronto para que os anexos já
-- tenham sido enviados para a pasta do chamado.
create function public.abrir_chamado(
  p_orgao uuid, p_titulo text, p_categoria text, p_prioridade text, p_texto text,
  p_anexos jsonb default '[]', p_id uuid default null
)
returns public.chamados
language plpgsql security definer set search_path = ''
as $$
declare
  v_ano int := extract(year from now() at time zone 'America/Sao_Paulo')::int;
  v_numero int;
  v_chamado public.chamados;
begin
  if auth.uid() is null or public.papel_no_orgao(p_orgao) is null or not public.escrita_liberada(p_orgao) then
    raise exception 'só usuários do órgão, com a sessão validada, abrem chamados' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_texto, ''))) < 5 then
    raise exception 'descreva a demanda' using errcode = '23514';
  end if;
  perform pg_advisory_xact_lock(hashtext('chamado:' || p_orgao::text));
  select coalesce(max(numero), 0) + 1 into v_numero from public.chamados where orgao_id = p_orgao and ano = v_ano;
  insert into public.chamados (id, orgao_id, numero, ano, solicitante_id, solicitante_nome, titulo, categoria, prioridade)
  values (coalesce(p_id, gen_random_uuid()), p_orgao, v_numero, v_ano, auth.uid(), public.nome_usuario(auth.uid()),
          trim(p_titulo), coalesce(p_categoria, 'duvida'),
          -- sistema fora do ar tem tratamento prioritário (TR 5.6)
          case when p_categoria = 'indisponibilidade' then 'critica' else coalesce(p_prioridade, 'normal') end)
  returning * into v_chamado;
  perform public.registrar_mensagem_chamado(v_chamado.id, 'usuario', p_texto,
    public.conferir_anexos_chamado(p_orgao, v_chamado.id, p_anexos));
  select * into v_chamado from public.chamados where id = v_chamado.id;
  return v_chamado;
end;
$$;

-- Mensagem do usuário ou do suporte. O suporte pode deixar o chamado aguardando o usuário.
create function public.responder_chamado(p_chamado uuid, p_texto text, p_anexos jsonb default '[]', p_aguardar boolean default false)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.chamados;
  v_suporte boolean := public.is_superadmin();
  v_id bigint;
begin
  select * into v_c from public.chamados where id = p_chamado for update;
  if v_c.id is null or not (v_suporte or v_c.solicitante_id = auth.uid())
     or not public.escrita_liberada(v_c.orgao_id) then
    raise exception 'sem permissão para responder este chamado' using errcode = '42501';
  end if;
  if v_c.situacao = 'encerrado' then
    raise exception 'chamado encerrado: reabra para continuar' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_texto, ''))) = 0 then
    raise exception 'escreva a mensagem' using errcode = '23514';
  end if;
  v_id := public.registrar_mensagem_chamado(v_c.id, case when v_suporte then 'suporte' else 'usuario' end, p_texto,
    public.conferir_anexos_chamado(v_c.orgao_id, v_c.id, p_anexos));
  if v_suporte then
    if v_c.atendente_id is null then
      update public.chamados set atendente_id = auth.uid(), atendente_nome = public.nome_usuario(auth.uid()) where id = v_c.id;
      perform public.registrar_mensagem_chamado(v_c.id, 'sistema',
        'Atendimento assumido por ' || public.nome_usuario(auth.uid()) || ', ' || public.rotulo_nivel_suporte(v_c.nivel) || '.');
    end if;
    update public.chamados set situacao = case when p_aguardar then 'aguardando_usuario' else 'em_atendimento' end,
      lido_suporte_em = now() where id = v_c.id;
  else
    update public.chamados set situacao = case when atendente_id is null then 'aberto' else 'em_atendimento' end,
      lido_solicitante_em = now() where id = v_c.id;
  end if;
  return v_id;
end;
$$;

create function public.assumir_chamado(p_chamado uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.chamados;
begin
  select * into v_c from public.chamados where id = p_chamado for update;
  if v_c.id is null or not public.is_superadmin() or not public.sessao_aal2() then
    raise exception 'só a equipe de suporte assume chamados' using errcode = '42501';
  end if;
  if v_c.situacao = 'encerrado' then raise exception 'chamado encerrado' using errcode = '23514'; end if;
  if v_c.atendente_id = auth.uid() then return; end if;
  update public.chamados set atendente_id = auth.uid(), atendente_nome = public.nome_usuario(auth.uid()),
    situacao = 'em_atendimento', lido_suporte_em = now() where id = v_c.id;
  perform public.registrar_mensagem_chamado(v_c.id, 'sistema',
    'Atendimento assumido por ' || public.nome_usuario(auth.uid()) || ', ' || public.rotulo_nivel_suporte(v_c.nivel) || '.');
end;
$$;

-- Encaminhamento a outro nível (req. 158): registrado e informado ao usuário no histórico.
create function public.encaminhar_chamado(p_chamado uuid, p_nivel int, p_atendente uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.chamados;
  v_nome text;
begin
  select * into v_c from public.chamados where id = p_chamado for update;
  if v_c.id is null or not public.is_superadmin() or not public.sessao_aal2() then
    raise exception 'só a equipe de suporte encaminha chamados' using errcode = '42501';
  end if;
  if v_c.situacao = 'encerrado' then raise exception 'chamado encerrado' using errcode = '23514'; end if;
  if p_nivel is null or p_nivel not between 1 and 3 then raise exception 'nível inválido' using errcode = '23514'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'informe o motivo do encaminhamento' using errcode = '23514';
  end if;
  if p_atendente is not null and not exists (select 1 from public.usuarios where id = p_atendente and superadmin) then
    raise exception 'o atendente precisa ser da equipe de suporte' using errcode = '23514';
  end if;
  v_nome := public.nome_usuario(p_atendente);
  update public.chamados set nivel = p_nivel, atendente_id = p_atendente, atendente_nome = v_nome,
    situacao = case when p_atendente is null then 'aberto' else 'em_atendimento' end where id = v_c.id;
  perform public.registrar_mensagem_chamado(v_c.id, 'sistema',
    'Chamado encaminhado do ' || public.rotulo_nivel_suporte(v_c.nivel) || ' para o ' || public.rotulo_nivel_suporte(p_nivel)
    || coalesce(', aos cuidados de ' || v_nome, '') || '. Motivo: ' || trim(p_motivo));
end;
$$;

-- Encerramento com resumo (req. 160). O solicitante também pode encerrar, se resolveu.
create function public.encerrar_chamado(p_chamado uuid, p_resumo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.chamados;
begin
  select * into v_c from public.chamados where id = p_chamado for update;
  if v_c.id is null or not (public.is_superadmin() or v_c.solicitante_id = auth.uid())
     or not public.escrita_liberada(v_c.orgao_id) then
    raise exception 'sem permissão para encerrar este chamado' using errcode = '42501';
  end if;
  if v_c.situacao = 'encerrado' then raise exception 'o chamado já está encerrado' using errcode = '23514'; end if;
  if length(trim(coalesce(p_resumo, ''))) < 5 then
    raise exception 'escreva o resumo do atendimento' using errcode = '23514';
  end if;
  update public.chamados set situacao = 'encerrado', encerrado_em = now(), resumo = trim(p_resumo),
    encerrado_por_nome = public.nome_usuario(auth.uid()) where id = v_c.id;
  perform public.registrar_mensagem_chamado(v_c.id, 'sistema',
    'Chamado encerrado por ' || public.nome_usuario(auth.uid()) || '. Resumo: ' || trim(p_resumo));
end;
$$;

create function public.avaliar_chamado(p_chamado uuid, p_nota int, p_comentario text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.chamados;
begin
  select * into v_c from public.chamados where id = p_chamado for update;
  if v_c.id is null or v_c.solicitante_id is distinct from auth.uid() or not public.escrita_liberada(v_c.orgao_id) then
    raise exception 'só quem abriu o chamado o avalia' using errcode = '42501';
  end if;
  if v_c.situacao <> 'encerrado' then raise exception 'avalie depois do encerramento' using errcode = '23514'; end if;
  if v_c.avaliado_em is not null and v_c.avaliado_em >= v_c.encerrado_em then
    raise exception 'este atendimento já foi avaliado' using errcode = '23514';
  end if;
  if p_nota is null or p_nota not between 1 and 5 then raise exception 'nota de 1 a 5' using errcode = '23514'; end if;
  update public.chamados set avaliacao_nota = p_nota, avaliacao_comentario = nullif(trim(coalesce(p_comentario, '')), ''),
    avaliado_em = now() where id = v_c.id;
  perform public.registrar_mensagem_chamado(v_c.id, 'sistema',
    'Atendimento avaliado com nota ' || p_nota || ' de 5' || coalesce('. Comentário: ' || nullif(trim(coalesce(p_comentario, '')), ''), '') || '.');
end;
$$;

-- Reabertura quando a demanda não foi resolvida; o histórico anterior continua.
create function public.reabrir_chamado(p_chamado uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.chamados;
begin
  select * into v_c from public.chamados where id = p_chamado for update;
  if v_c.id is null or not (public.is_superadmin() or v_c.solicitante_id = auth.uid())
     or not public.escrita_liberada(v_c.orgao_id) then
    raise exception 'sem permissão para reabrir este chamado' using errcode = '42501';
  end if;
  if v_c.situacao <> 'encerrado' then raise exception 'o chamado não está encerrado' using errcode = '23514'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'conte o que ainda não foi resolvido' using errcode = '23514';
  end if;
  update public.chamados set situacao = case when atendente_id is null then 'aberto' else 'em_atendimento' end,
    reaberturas = reaberturas + 1, encerrado_em = null, encerrado_por_nome = null where id = v_c.id;
  perform public.registrar_mensagem_chamado(v_c.id, 'sistema',
    'Chamado reaberto por ' || public.nome_usuario(auth.uid()) || '. Motivo: ' || trim(p_motivo));
end;
$$;

create function public.marcar_chamado_lido(p_chamado uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_superadmin() then
    update public.chamados set lido_suporte_em = now() where id = p_chamado;
  else
    update public.chamados set lido_solicitante_em = now() where id = p_chamado and solicitante_id = auth.uid();
  end if;
end;
$$;

-- Anexos dos chamados: bucket privado "suporte", pasta <orgao>/<chamado>/.
insert into storage.buckets (id, name, public, file_size_limit)
values ('suporte', 'suporte', false, 4194304)
on conflict (id) do nothing;

create policy "suporte: envia para o próprio chamado" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'suporte'
    and (storage.foldername(name))[1] is not null
    and (
      public.is_superadmin()
      or (
        exists (select 1 from public.membros m where m.orgao_id::text = (storage.foldername(name))[1]
                and m.usuario_id = auth.uid() and m.ativo)
        and (
          -- chamado novo (o id ainda não existe) ou chamado próprio em aberto
          not exists (select 1 from public.chamados c where c.id::text = (storage.foldername(name))[2])
          or exists (select 1 from public.chamados c where c.id::text = (storage.foldername(name))[2]
                     and c.solicitante_id = auth.uid() and c.situacao <> 'encerrado')
        )
      )
    )
  );

create policy "suporte: lê anexos de chamados visíveis" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'suporte'
    and exists (select 1 from public.chamados c where c.id::text = (storage.foldername(name))[2]
                and c.orgao_id::text = (storage.foldername(name))[1] and public.pode_ver_chamado(c.id))
  );

-- ===========================================================================
-- Plano de Classificação de Documentos
-- ===========================================================================

create table public.classificacoes (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  pai_id uuid references public.classificacoes (id) on delete restrict,
  codigo text not null check (codigo ~ '^[0-9A-Za-z][0-9A-Za-z.\-/]{0,29}$'),
  descricao text not null check (length(trim(descricao)) >= 2),
  observacao text,
  ativo boolean not null default true,
  desativado_em timestamptz,
  desativado_motivo text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create unique index classificacoes_codigo_idx on public.classificacoes (orgao_id, upper(codigo));
create index classificacoes_pai_idx on public.classificacoes (pai_id);

comment on table public.classificacoes is 'Plano de Classificação de Documentos (req. 161-162): códigos únicos em níveis hierárquicos.';

create trigger classificacoes_atualizado_em before update on public.classificacoes
  for each row execute function public.tocar_atualizado_em();

-- Mesmo órgão do nível superior, sem ciclo, código fixo depois de usado, desativação datada.
create function public.conferir_classificacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_pai uuid := new.pai_id;
  v_passos int := 0;
begin
  if new.pai_id is not null then
    if not exists (select 1 from public.classificacoes where id = new.pai_id and orgao_id = new.orgao_id) then
      raise exception 'nível superior de outro órgão' using errcode = '23514';
    end if;
    while v_pai is not null loop
      if v_pai = new.id then
        raise exception 'uma classificação não pode ficar dentro dela mesma' using errcode = '23514';
      end if;
      v_passos := v_passos + 1;
      if v_passos > 10 then raise exception 'use no máximo 10 níveis' using errcode = '23514'; end if;
      select pai_id into v_pai from public.classificacoes where id = v_pai;
    end loop;
  end if;
  if tg_op = 'UPDATE' then
    if upper(new.codigo) is distinct from upper(old.codigo)
       and exists (select 1 from public.documentos d where d.classificacao_id = old.id) then
      raise exception 'o código % já classifica documentos e não pode mudar; desative-o e crie outro', old.codigo
        using errcode = '23514';
    end if;
    if new.orgao_id is distinct from old.orgao_id then
      raise exception 'a classificação não muda de órgão' using errcode = '42501';
    end if;
  end if;
  if not new.ativo and (tg_op = 'INSERT' or old.ativo) then
    new.desativado_em := now();
  elsif new.ativo then
    new.desativado_em := null;
    new.desativado_motivo := null;
  end if;
  return new;
end;
$$;

create trigger classificacoes_conferir before insert or update on public.classificacoes
  for each row execute function public.conferir_classificacao();

-- Regras de classificação automática (req. 163): assunto, tipo de documento e/ou serviço da
-- Carta. Todos os critérios preenchidos precisam bater; vence a menor prioridade e, no empate,
-- a regra mais específica.
create table public.classificacao_regras (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  classificacao_id uuid not null references public.classificacoes (id) on delete cascade,
  assunto_id uuid references public.assuntos (id) on delete cascade,
  tipo_id uuid references public.tipos_documento (id) on delete cascade,
  servico_id uuid references public.servicos (id) on delete cascade,
  prioridade int not null default 100 check (prioridade between 0 and 9999),
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (num_nonnulls(assunto_id, tipo_id, servico_id) >= 1)
);

create index classificacao_regras_orgao_idx on public.classificacao_regras (orgao_id, prioridade);

create trigger classificacao_regras_atualizado_em before update on public.classificacao_regras
  for each row execute function public.tocar_atualizado_em();

create function public.conferir_regra_classificacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.classificacoes where id = new.classificacao_id and orgao_id = new.orgao_id)
     or (new.assunto_id is not null and not exists (select 1 from public.assuntos where id = new.assunto_id and orgao_id = new.orgao_id))
     or (new.tipo_id is not null and not exists (select 1 from public.tipos_documento where id = new.tipo_id and orgao_id = new.orgao_id))
     or (new.servico_id is not null and not exists (select 1 from public.servicos where id = new.servico_id and orgao_id = new.orgao_id)) then
    raise exception 'a regra só usa itens do próprio órgão' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger classificacao_regras_conferir before insert or update on public.classificacao_regras
  for each row execute function public.conferir_regra_classificacao();

alter table public.documentos
  add column classificacao_id uuid references public.classificacoes (id) on delete restrict,
  add column classificacao_origem text check (classificacao_origem in ('manual', 'regra', 'reclassificacao', 'lote'));

create index documentos_classificacao_idx on public.documentos (classificacao_id) where classificacao_id is not null;

-- Histórico estruturado das (re)classificações (req. 163d e 164).
create table public.classificacao_historico (
  id bigint generated always as identity primary key,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  anterior_id uuid references public.classificacoes (id) on delete restrict,
  nova_id uuid references public.classificacoes (id) on delete restrict,
  anterior_rotulo text,
  nova_rotulo text,
  origem text not null check (origem in ('reclassificacao', 'lote')),
  justificativa text not null,
  usuario_id uuid references public.usuarios (id) on delete set null,
  usuario_nome text,
  criado_em timestamptz not null default now()
);

create index classificacao_historico_doc_idx on public.classificacao_historico (documento_id, id);

create function public.rotulo_classificacao(p_classificacao uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select c.codigo || ' – ' || c.descricao from public.classificacoes c where c.id = p_classificacao;
$$;

create function public.classificacao_por_regra(p_orgao uuid, p_assunto uuid, p_tipo uuid, p_servico uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select r.classificacao_id
  from public.classificacao_regras r
  join public.classificacoes c on c.id = r.classificacao_id and c.ativo
  where r.orgao_id = p_orgao and r.ativo
    and (r.assunto_id is null or r.assunto_id = p_assunto)
    and (r.tipo_id is null or r.tipo_id = p_tipo)
    and (r.servico_id is null or r.servico_id = p_servico)
  order by r.prioridade, num_nonnulls(r.assunto_id, r.tipo_id, r.servico_id) desc, r.criado_em
  limit 1;
$$;

-- Ao registrar: a escolhida precisa estar ativa; sem escolha, aplica a regra.
create function public.classificar_documento_novo()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.classificacao_id is not null then
    if not exists (select 1 from public.classificacoes c where c.id = new.classificacao_id and c.orgao_id = new.orgao_id and c.ativo) then
      raise exception 'classificação documental inválida ou desativada' using errcode = '23514';
    end if;
    new.classificacao_origem := 'manual';
  else
    new.classificacao_id := public.classificacao_por_regra(new.orgao_id, new.assunto_id, new.tipo_id, new.servico_id);
    new.classificacao_origem := case when new.classificacao_id is not null then 'regra' end;
  end if;
  return new;
end;
$$;

create trigger documentos_classificar before insert on public.documentos
  for each row execute function public.classificar_documento_novo();

-- Fora das funções de reclassificação a classificação não muda.
create function public.conferir_reclassificacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.classificacao_id, new.classificacao_origem) is distinct from (old.classificacao_id, old.classificacao_origem)
     and coalesce(current_setting('nexo.classificando', true), '') <> 'sim' then
    raise exception 'use "Reclassificar" e informe a justificativa' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger documentos_reclassificacao before update of classificacao_id, classificacao_origem on public.documentos
  for each row execute function public.conferir_reclassificacao();

-- A reclassificação alcança também documentos arquivados ou publicados, desde que só a
-- classificação mude (busca é coluna gerada: no gatilho BEFORE ela ainda vem nula).
create or replace function public.proteger_documento()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if coalesce(current_setting('nexo.tramitando', true), '') = 'sim' then
    return new;
  end if;
  if coalesce(current_setting('nexo.classificando', true), '') = 'sim'
     and (to_jsonb(new) - array['classificacao_id', 'classificacao_origem', 'atualizado_em', 'busca'])
         = (to_jsonb(old) - array['classificacao_id', 'classificacao_origem', 'atualizado_em', 'busca']) then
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

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check check (tipo in (
  'tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao', 'recebimento', 'envio_externo', 'assinatura',
  'formulario', 'vinculo', 'avaliacao_anexo', 'nota', 'classificacao'
));

-- Quem reclassifica: administrador ou gestor do órgão, ou o setor onde o documento está.
create function public.pode_reclassificar(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documentos d
    where d.id = p_documento and public.pode_editar(d.orgao_id) and public.pode_ver_documento(d.id)
      and (public.tem_papel(d.orgao_id, array['administrador', 'gestor']::public.papel_orgao[])
           or public.pode_movimentar_linha(d.orgao_id, d.setor_id, d.responsavel_id, d.criado_por))
  );
$$;

create function public.aplicar_classificacao(p_documento uuid, p_nova uuid, p_origem text, p_justificativa text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_antes text;
  v_depois text;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  v_antes := public.rotulo_classificacao(v_doc.classificacao_id);
  v_depois := public.rotulo_classificacao(p_nova);
  perform set_config('nexo.classificando', 'sim', true);
  update public.documentos set classificacao_id = p_nova, classificacao_origem = p_origem where id = v_doc.id;
  perform set_config('nexo.classificando', '', true);
  insert into public.classificacao_historico
    (orgao_id, documento_id, anterior_id, nova_id, anterior_rotulo, nova_rotulo, origem, justificativa, usuario_id, usuario_nome)
  values (v_doc.orgao_id, v_doc.id, v_doc.classificacao_id, p_nova, v_antes, v_depois, p_origem, trim(p_justificativa),
          auth.uid(), public.nome_usuario(auth.uid()));
  perform public.registrar_movimentacao(v_doc.id, 'classificacao',
    case when p_origem = 'lote' then 'Classificação aplicada pelas regras do plano' else 'Reclassificação' end
    || ': de "' || coalesce(v_antes, 'sem classificação') || '" para "' || coalesce(v_depois, 'sem classificação')
    || '". Justificativa: ' || trim(p_justificativa));
end;
$$;

create function public.reclassificar_documento(p_documento uuid, p_classificacao uuid, p_justificativa text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_reclassificar(v_doc.id) then
    raise exception 'só a administração, a gestão ou o setor do documento reclassificam' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_justificativa, ''))) < 5 then
    raise exception 'informe a justificativa da reclassificação' using errcode = '23514';
  end if;
  if p_classificacao is null
     or not exists (select 1 from public.classificacoes where id = p_classificacao and orgao_id = v_doc.orgao_id and ativo) then
    raise exception 'escolha uma classificação ativa do plano' using errcode = '23514';
  end if;
  if p_classificacao is not distinct from v_doc.classificacao_id then
    raise exception 'a classificação escolhida é a mesma de agora' using errcode = '23514';
  end if;
  perform public.aplicar_classificacao(v_doc.id, p_classificacao, 'reclassificacao', p_justificativa);
end;
$$;

-- Documentos registrados antes do plano (req. 163d): quantos as regras alcançam e aplicação
-- em lote pelo administrador, com justificativa no histórico de cada documento.
create function public.previa_classificacao_lote(p_orgao uuid)
returns table (classificacao_id uuid, rotulo text, documentos bigint)
language sql stable security definer set search_path = ''
as $$
  select x.cid, public.rotulo_classificacao(x.cid), count(*)
  from (
    select public.classificacao_por_regra(d.orgao_id, d.assunto_id, d.tipo_id, d.servico_id) as cid
    from public.documentos d
    where d.orgao_id = p_orgao and d.classificacao_id is null
      and public.tem_papel(p_orgao, array['administrador']::public.papel_orgao[])
  ) x
  where x.cid is not null
  group by x.cid
  order by 2;
$$;

create function public.classificar_documentos_anteriores(p_orgao uuid, p_justificativa text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_total int := 0;
begin
  if not public.pode_configurar(p_orgao) then
    raise exception 'só a administração aplica o plano aos documentos anteriores' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_justificativa, ''))) < 5 then
    raise exception 'informe a justificativa do procedimento' using errcode = '23514';
  end if;
  for r in
    select d.id, public.classificacao_por_regra(d.orgao_id, d.assunto_id, d.tipo_id, d.servico_id) as cid
    from public.documentos d
    where d.orgao_id = p_orgao and d.classificacao_id is null
    order by d.criado_em
    for update
  loop
    if r.cid is not null then
      perform public.aplicar_classificacao(r.id, r.cid, 'lote', p_justificativa);
      v_total := v_total + 1;
    end if;
  end loop;
  perform public.registrar_evento(p_orgao, 'classificacao_lote',
    jsonb_build_object('documentos', v_total, 'justificativa', trim(p_justificativa)));
  return v_total;
end;
$$;

alter table public.classificacoes enable row level security;
alter table public.classificacao_regras enable row level security;
alter table public.classificacao_historico enable row level security;

create policy "membros veem o plano de classificação" on public.classificacoes
  for select to authenticated using (public.is_membro(orgao_id));
create policy "administrador inclui classificações" on public.classificacoes
  for insert to authenticated with check (public.pode_configurar(orgao_id));
create policy "administrador altera classificações" on public.classificacoes
  for update to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));
create policy "administrador remove classificações" on public.classificacoes
  for delete to authenticated using (public.pode_configurar(orgao_id));

create policy "membros veem regras de classificação" on public.classificacao_regras
  for select to authenticated using (public.is_membro(orgao_id));
create policy "administrador inclui regras de classificação" on public.classificacao_regras
  for insert to authenticated with check (public.pode_configurar(orgao_id));
create policy "administrador altera regras de classificação" on public.classificacao_regras
  for update to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));
create policy "administrador remove regras de classificação" on public.classificacao_regras
  for delete to authenticated using (public.pode_configurar(orgao_id));

create policy "quem vê o documento vê o histórico de classificação" on public.classificacao_historico
  for select to authenticated using (public.pode_ver_documento(documento_id));

grant select, insert, update, delete on public.classificacoes, public.classificacao_regras to authenticated;
grant select on public.classificacao_historico to authenticated;

-- Busca avançada por classificação, incluindo os níveis abaixo (req. 164).
drop function public.buscar_documentos(uuid, text, date, date, uuid, text, uuid, uuid, text, uuid, uuid, int, int, uuid, text, int);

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
  p_limite int default 100,
  p_classificacao uuid default null
)
returns setof public.documentos
language sql stable security invoker set search_path = ''
as $$
  with recursive ramo as (
    select c.id from public.classificacoes c where c.id = p_classificacao
    union all
    select c.id from public.classificacoes c join ramo r on c.pai_id = r.id
  )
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
    and (p_classificacao is null or d.classificacao_id in (select id from ramo))
  order by d.criado_em desc
  limit least(coalesce(p_limite, 100), 500);
$$;

-- ---------------------------------------------------------------------------
-- Auditoria e permissões de execução
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['chamados', 'classificacoes', 'classificacao_regras'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end;
$$;

revoke execute on function public.chamado_mensagem_imutavel() from public, anon, authenticated;
revoke execute on function public.registrar_mensagem_chamado(uuid, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.conferir_classificacao() from public, anon, authenticated;
revoke execute on function public.conferir_regra_classificacao() from public, anon, authenticated;
revoke execute on function public.classificar_documento_novo() from public, anon, authenticated;
revoke execute on function public.conferir_reclassificacao() from public, anon, authenticated;
revoke execute on function public.aplicar_classificacao(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.abrir_chamado(uuid, text, text, text, text, jsonb, uuid) from public, anon;
revoke execute on function public.responder_chamado(uuid, text, jsonb, boolean) from public, anon;
revoke execute on function public.assumir_chamado(uuid) from public, anon;
revoke execute on function public.encaminhar_chamado(uuid, int, uuid, text) from public, anon;
revoke execute on function public.encerrar_chamado(uuid, text) from public, anon;
revoke execute on function public.avaliar_chamado(uuid, int, text) from public, anon;
revoke execute on function public.reabrir_chamado(uuid, text) from public, anon;
revoke execute on function public.marcar_chamado_lido(uuid) from public, anon;
revoke execute on function public.reclassificar_documento(uuid, uuid, text) from public, anon;
revoke execute on function public.previa_classificacao_lote(uuid) from public, anon;
revoke execute on function public.classificar_documentos_anteriores(uuid, text) from public, anon;
revoke execute on function public.pode_reclassificar(uuid) from public, anon;
revoke execute on function public.pode_ver_chamado(uuid) from public, anon;
revoke execute on function public.nome_usuario(uuid) from public, anon;
