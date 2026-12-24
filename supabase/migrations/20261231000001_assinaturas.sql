-- Assinatura eletrônica (req. 136-151): solicitações com ordem e função, assinatura avançada
-- (conta com 2FA e confirmação por código) e qualificada (certificado ICP-Brasil em PAdES),
-- versões do PDF preservadas, verificação registrada e assinatura em lote.
--
-- O PDF de cada documento (ou anexo PDF) é congelado na primeira assinatura (versão 1). Cada
-- assinatura qualificada gera uma nova versão por atualização incremental, que contém a
-- anterior byte a byte; a avançada registra o hash da versão assinada. Nada disso é alterado
-- ou apagado depois.

-- ---------------------------------------------------------------------------
-- Versões do PDF
-- ---------------------------------------------------------------------------

create table public.pdf_versoes (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  anexo_id uuid references public.anexos (id) on delete restrict,
  versao int not null check (versao > 0),
  caminho text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tamanho bigint not null check (tamanho > 0),
  origem text not null check (origem in ('base', 'assinatura_qualificada')),
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now()
);

create unique index pdf_versoes_alvo_idx
  on public.pdf_versoes (documento_id, coalesce(anexo_id, '00000000-0000-0000-0000-000000000000'::uuid), versao);
create index pdf_versoes_hash_idx on public.pdf_versoes (sha256);

-- ---------------------------------------------------------------------------
-- Solicitações e assinaturas
-- ---------------------------------------------------------------------------

create table public.solicitacoes_assinatura (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  anexo_id uuid references public.anexos (id) on delete cascade,
  usuario_id uuid not null references public.usuarios (id) on delete cascade,
  funcao text not null default 'Signatário' check (length(trim(funcao)) between 2 and 120),
  ordem int not null default 1 check (ordem between 1 and 50),
  modalidade text not null default 'qualquer' check (modalidade in ('qualquer', 'avancada', 'qualificada')),
  situacao text not null default 'pendente' check (situacao in ('pendente', 'assinada', 'recusada', 'cancelada')),
  motivo text,
  prazo date,
  solicitado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  solicitado_em timestamptz not null default now(),
  concluido_em timestamptz,
  concluido_por uuid references public.usuarios (id) on delete set null
);

create index solicitacoes_assinatura_usuario_idx on public.solicitacoes_assinatura (usuario_id, situacao);
create index solicitacoes_assinatura_documento_idx on public.solicitacoes_assinatura (documento_id);
create unique index solicitacoes_assinatura_unica_idx
  on public.solicitacoes_assinatura (documento_id, coalesce(anexo_id, '00000000-0000-0000-0000-000000000000'::uuid), usuario_id)
  where situacao = 'pendente';

create table public.assinaturas (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  anexo_id uuid references public.anexos (id) on delete restrict,
  solicitacao_id uuid references public.solicitacoes_assinatura (id) on delete set null,
  usuario_id uuid references public.usuarios (id) on delete set null,
  nome text not null,
  cpf text check (cpf is null or cpf ~ '^\d{11}$'),
  funcao text,
  modalidade text not null check (modalidade in ('avancada', 'qualificada')),
  versao_id uuid not null references public.pdf_versoes (id) on delete restrict,
  -- avançada: hash e tamanho da versão assinada; qualificada: hash do trecho coberto pela assinatura
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tamanho bigint not null,
  certificado jsonb,
  ip text,
  agente text,
  criado_em timestamptz not null default now()
);

create index assinaturas_documento_idx on public.assinaturas (documento_id);
create index assinaturas_usuario_idx on public.assinaturas (usuario_id);

-- Preparo temporário da assinatura qualificada (PDF com o espaço reservado), por 15 minutos.
create table public.assinatura_preparos (
  id uuid primary key default gen_random_uuid(),
  solicitacao_id uuid not null references public.solicitacoes_assinatura (id) on delete cascade,
  usuario_id uuid not null default auth.uid() references public.usuarios (id) on delete cascade,
  versao_base_id uuid references public.pdf_versoes (id) on delete cascade,
  pdf text not null,
  inicio int not null,
  fim int not null,
  atributos text not null,
  cadeia text[] not null,
  titular jsonb not null,
  criado_em timestamptz not null default now()
);

create table public.verificacoes_assinatura (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid references public.orgaos (id) on delete cascade,
  documento_id uuid references public.documentos (id) on delete set null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  nome_arquivo text,
  valido boolean not null,
  assinaturas int not null default 0,
  resultado jsonb not null check (pg_column_size(resultado) < 200000),
  verificado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now()
);

create index verificacoes_assinatura_doc_idx on public.verificacoes_assinatura (documento_id, criado_em desc);

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check check (tipo in (
  'tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao', 'recebimento', 'envio_externo', 'assinatura'
));

-- ---------------------------------------------------------------------------
-- Regras
-- ---------------------------------------------------------------------------

create function public.nome_alvo_assinatura(p_documento uuid, p_anexo uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select case when p_anexo is null then 'o documento'
    else 'o anexo ' || coalesce((select nome_arquivo from public.anexos where id = p_anexo), '') end;
$$;

-- Vez do signatário: solicitação pendente dele e nenhuma de ordem menor ainda pendente.
create function public.vez_de_assinar(p_solicitacao uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.solicitacoes_assinatura s
    join public.documentos d on d.id = s.documento_id
    where s.id = p_solicitacao and s.situacao = 'pendente' and s.usuario_id = auth.uid()
      and public.is_membro(s.orgao_id) and public.sessao_aal2() and d.arquivado_em is null
      and not exists (
        select 1 from public.solicitacoes_assinatura o
        where o.documento_id = s.documento_id and o.anexo_id is not distinct from s.anexo_id
          and o.situacao = 'pendente' and o.ordem < s.ordem
      )
  );
$$;

-- Documento com assinatura não muda de conteúdo (req. 146); a mudança exigiria novo documento.
create function public.proteger_documento_assinado()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.texto, new.assunto, new.destinatario, new.interessado, new.tipo_id)
       is distinct from (old.texto, old.assunto, old.destinatario, old.interessado, old.tipo_id)
     and exists (select 1 from public.pdf_versoes v where v.documento_id = old.id and v.anexo_id is null) then
    raise exception 'documento já assinado: o conteúdo não pode mais ser alterado' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger documentos_proteger_assinado before update on public.documentos
  for each row execute function public.proteger_documento_assinado();

create function public.solicitar_assinaturas(p_documento uuid, p_anexo uuid, p_signatarios jsonb, p_prazo date default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_item jsonb;
  v_usuario uuid;
  v_total int := 0;
  v_nomes text[] := '{}';
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id) then
    raise exception 'sem permissão para pedir assinaturas neste documento' using errcode = '42501';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado não recebe assinaturas' using errcode = '23514';
  end if;
  if p_anexo is not null and not exists (
    select 1 from public.anexos a where a.id = p_anexo and a.documento_id = v_doc.id
      and (a.tipo_mime = 'application/pdf' or lower(a.nome_arquivo) like '%.pdf')
  ) then
    raise exception 'só anexos em PDF podem ser assinados' using errcode = '23514';
  end if;
  if jsonb_typeof(p_signatarios) <> 'array' or jsonb_array_length(p_signatarios) = 0 then
    raise exception 'informe ao menos um signatário' using errcode = '23514';
  end if;
  for v_item in select * from jsonb_array_elements(p_signatarios) loop
    v_usuario := (v_item ->> 'usuario_id')::uuid;
    if not exists (select 1 from public.membros m where m.orgao_id = v_doc.orgao_id and m.usuario_id = v_usuario and m.ativo) then
      raise exception 'signatário não é membro ativo do órgão' using errcode = '23514';
    end if;
    insert into public.solicitacoes_assinatura (orgao_id, documento_id, anexo_id, usuario_id, funcao, ordem, modalidade, prazo)
    values (v_doc.orgao_id, v_doc.id, p_anexo, v_usuario, coalesce(nullif(trim(v_item ->> 'funcao'), ''), 'Signatário'),
      coalesce((v_item ->> 'ordem')::int, 1), coalesce(nullif(v_item ->> 'modalidade', ''), 'qualquer'), p_prazo)
    on conflict do nothing;
    if found then
      v_total := v_total + 1;
      v_nomes := v_nomes || (select coalesce(nullif(nome, ''), email) from public.usuarios where id = v_usuario);
      insert into public.documento_acessos (documento_id, usuario_id, orgao_id) values (v_doc.id, v_usuario, v_doc.orgao_id)
      on conflict do nothing;
    end if;
  end loop;
  if v_total > 0 then
    perform public.registrar_movimentacao(v_doc.id, 'assinatura',
      'Assinatura solicitada para ' || public.nome_alvo_assinatura(v_doc.id, p_anexo) || ': ' || array_to_string(v_nomes, ', ') || '.');
  end if;
  return v_total;
end;
$$;

create function public.encerrar_solicitacao_assinatura(p_solicitacao uuid, p_situacao text, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.solicitacoes_assinatura;
  v_nome text;
begin
  select * into v from public.solicitacoes_assinatura where id = p_solicitacao for update;
  if v.id is null or v.situacao <> 'pendente' or not public.sessao_aal2() then
    raise exception 'solicitação não está pendente' using errcode = '42501';
  end if;
  if p_situacao = 'recusada' and v.usuario_id is distinct from auth.uid() then
    raise exception 'só o signatário recusa a assinatura' using errcode = '42501';
  end if;
  if p_situacao = 'cancelada' and not (v.solicitado_por = auth.uid() or public.pode_editar(v.orgao_id)) then
    raise exception 'sem permissão para cancelar' using errcode = '42501';
  end if;
  if p_situacao not in ('recusada', 'cancelada') then
    raise exception 'situação inválida' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'informe o motivo' using errcode = '23514';
  end if;
  update public.solicitacoes_assinatura
  set situacao = p_situacao, motivo = trim(p_motivo), concluido_em = now(), concluido_por = auth.uid()
  where id = v.id;
  select coalesce(nullif(nome, ''), email) into v_nome from public.usuarios where id = v.usuario_id;
  perform public.registrar_movimentacao(v.documento_id, 'assinatura',
    case p_situacao when 'recusada' then v_nome || ' recusou assinar ' else 'Pedido de assinatura de ' || v_nome || ' cancelado para ' end
    || public.nome_alvo_assinatura(v.documento_id, v.anexo_id) || ': ' || trim(p_motivo));
end;
$$;

-- Versão do PDF gravada pelo servidor (a primeira congela o conteúdo; as seguintes vêm de
-- assinaturas qualificadas). Só quem está na vez de assinar ou quem edita o documento.
create function public.registrar_versao_pdf(p_solicitacao uuid, p_caminho text, p_sha256 text, p_tamanho bigint, p_origem text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v public.solicitacoes_assinatura;
  v_id uuid;
  v_versao int;
begin
  select * into v from public.solicitacoes_assinatura where id = p_solicitacao;
  if v.id is null or not public.vez_de_assinar(v.id) then
    raise exception 'não é a sua vez de assinar' using errcode = '42501';
  end if;
  if p_caminho not like v.orgao_id::text || '/' || v.documento_id::text || '/assinados/%' then
    raise exception 'caminho inválido' using errcode = '23514';
  end if;
  select coalesce(max(versao), 0) + 1 into v_versao from public.pdf_versoes
  where documento_id = v.documento_id and anexo_id is not distinct from v.anexo_id;
  if p_origem = 'base' and v_versao > 1 then
    raise exception 'o documento já tem versão assinada' using errcode = '23514';
  end if;
  insert into public.pdf_versoes (orgao_id, documento_id, anexo_id, versao, caminho, sha256, tamanho, origem)
  values (v.orgao_id, v.documento_id, v.anexo_id, v_versao, p_caminho, lower(p_sha256), p_tamanho, p_origem)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.registrar_assinatura(
  p_solicitacao uuid, p_modalidade text, p_versao uuid, p_sha256 text, p_tamanho bigint,
  p_certificado jsonb, p_cpf text, p_ip text, p_agente text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v public.solicitacoes_assinatura;
  v_versao public.pdf_versoes;
  v_usuario public.usuarios;
  v_id uuid;
begin
  select * into v from public.solicitacoes_assinatura where id = p_solicitacao for update;
  if v.id is null or not public.vez_de_assinar(v.id) then
    raise exception 'não é a sua vez de assinar' using errcode = '42501';
  end if;
  if v.modalidade <> 'qualquer' and v.modalidade <> p_modalidade then
    raise exception 'esta assinatura deve ser %', case v.modalidade when 'qualificada' then 'qualificada (certificado ICP-Brasil)' else 'avançada' end
      using errcode = '23514';
  end if;
  select * into v_versao from public.pdf_versoes where id = p_versao;
  if v_versao.id is null or v_versao.documento_id <> v.documento_id or v_versao.anexo_id is distinct from v.anexo_id then
    raise exception 'versão do PDF não confere' using errcode = '23514';
  end if;
  select * into v_usuario from public.usuarios where id = auth.uid();
  if p_modalidade = 'qualificada' and v_usuario.cpf is not null and p_cpf is distinct from v_usuario.cpf then
    raise exception 'o CPF do certificado não é o do seu cadastro' using errcode = '23514';
  end if;
  insert into public.assinaturas (orgao_id, documento_id, anexo_id, solicitacao_id, usuario_id, nome, cpf, funcao, modalidade,
    versao_id, sha256, tamanho, certificado, ip, agente)
  values (v.orgao_id, v.documento_id, v.anexo_id, v.id, auth.uid(), coalesce(nullif(v_usuario.nome, ''), v_usuario.email),
    coalesce(p_cpf, v_usuario.cpf), v.funcao, p_modalidade, p_versao, lower(p_sha256), p_tamanho, p_certificado,
    left(p_ip, 60), left(p_agente, 300))
  returning id into v_id;
  update public.solicitacoes_assinatura set situacao = 'assinada', concluido_em = now(), concluido_por = auth.uid() where id = v.id;
  delete from public.assinatura_preparos where solicitacao_id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'assinatura',
    coalesce(nullif(v_usuario.nome, ''), v_usuario.email) || ' (' || v.funcao || ') assinou ' || public.nome_alvo_assinatura(v.documento_id, v.anexo_id)
    || case p_modalidade when 'qualificada' then ' com certificado ICP-Brasil.' else ' com assinatura eletrônica avançada.' end);
  return v_id;
end;
$$;

-- Conferência pública pelo hash do arquivo: diz se o PDF é uma versão registrada e quem assinou.
create function public.versao_por_hash(p_sha256 text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'versao', v.versao, 'ultima', v.versao = (select max(x.versao) from public.pdf_versoes x where x.documento_id = v.documento_id and x.anexo_id is not distinct from v.anexo_id),
    'orgao', o.nome, 'tipo', t.nome, 'sigla', t.sigla, 'numero', d.numero, 'ano', d.ano, 'protocolo', d.protocolo,
    'codigo_verificador', d.codigo_verificador, 'anexo', a.nome_arquivo, 'registrado_em', v.criado_em,
    'assinaturas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nome', s.nome, 'funcao', s.funcao, 'modalidade', s.modalidade, 'em', s.criado_em,
        'cpf', case when s.cpf is null then null else '***.' || substr(s.cpf, 4, 3) || '.' || substr(s.cpf, 7, 3) || '-**' end,
        'nesta_versao', sv.versao <= v.versao
      ) order by s.criado_em), '[]')
      from public.assinaturas s join public.pdf_versoes sv on sv.id = s.versao_id
      where s.documento_id = v.documento_id and s.anexo_id is not distinct from v.anexo_id
    )
  )
  from public.pdf_versoes v
  join public.documentos d on d.id = v.documento_id
  join public.orgaos o on o.id = v.orgao_id
  join public.tipos_documento t on t.id = d.tipo_id
  left join public.anexos a on a.id = v.anexo_id
  where v.sha256 = lower(p_sha256)
  order by v.criado_em
  limit 1;
$$;

create function public.registrar_verificacao(p_sha256 text, p_nome text, p_valido boolean, p_assinaturas int, p_resultado jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc uuid;
  v_orgao uuid;
  v_id uuid;
begin
  select documento_id, orgao_id into v_doc, v_orgao from public.pdf_versoes where sha256 = lower(p_sha256) limit 1;
  insert into public.verificacoes_assinatura (orgao_id, documento_id, sha256, nome_arquivo, valido, assinaturas, resultado, verificado_por)
  values (v_orgao, v_doc, lower(p_sha256), left(p_nome, 200), p_valido, greatest(p_assinaturas, 0), p_resultado, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;


-- Assinaturas do documento na verificação pelo código impresso (sem expor o conteúdo).
create function public.assinaturas_por_codigo(p_codigo text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'nome', s.nome, 'funcao', s.funcao, 'modalidade', s.modalidade, 'em', s.criado_em, 'anexo', a.nome_arquivo,
    'cpf', case when s.cpf is null then null else '***.' || substr(s.cpf, 4, 3) || '.' || substr(s.cpf, 7, 3) || '-**' end,
    'sha256', v.sha256
  ) order by s.criado_em), '[]')
  from public.documentos d
  join public.orgaos o on o.id = d.orgao_id and o.ativo
  join public.assinaturas s on s.documento_id = d.id
  join public.pdf_versoes v on v.id = s.versao_id
  left join public.anexos a on a.id = s.anexo_id
  where replace(d.codigo_verificador, '-', '') = upper(regexp_replace(trim(p_codigo), '[^A-Za-z0-9]', '', 'g'));
$$;

-- ---------------------------------------------------------------------------
-- Acesso
-- ---------------------------------------------------------------------------

alter table public.pdf_versoes enable row level security;
alter table public.solicitacoes_assinatura enable row level security;
alter table public.assinaturas enable row level security;
alter table public.assinatura_preparos enable row level security;
alter table public.verificacoes_assinatura enable row level security;

create policy "quem vê o documento vê as versões" on public.pdf_versoes
  for select to authenticated using (public.pode_ver_documento(documento_id));
create policy "quem vê o documento vê as solicitações" on public.solicitacoes_assinatura
  for select to authenticated using (public.pode_ver_documento(documento_id) or usuario_id = auth.uid());
create policy "quem vê o documento vê as assinaturas" on public.assinaturas
  for select to authenticated using (public.pode_ver_documento(documento_id) or usuario_id = auth.uid());
create policy "signatário mantém o próprio preparo" on public.assinatura_preparos
  for all to authenticated
  using (usuario_id = auth.uid())
  with check (usuario_id = auth.uid() and public.vez_de_assinar(solicitacao_id));
create policy "equipe vê as verificações dos seus documentos" on public.verificacoes_assinatura
  for select to authenticated using (orgao_id is not null and public.is_membro(orgao_id));

revoke all on public.pdf_versoes, public.solicitacoes_assinatura, public.assinaturas, public.assinatura_preparos, public.verificacoes_assinatura from anon;
revoke insert, update, delete, truncate on public.pdf_versoes, public.solicitacoes_assinatura, public.assinaturas, public.verificacoes_assinatura from authenticated;
revoke update, truncate on public.assinatura_preparos from authenticated;

-- Arquivos assinados: gravados por quem está na vez de assinar; nunca removidos.
create policy "protocolo: signatário grava a versão assinada" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'protocolo'
    and (storage.foldername(name))[3] = 'assinados'
    and exists (
      select 1 from public.solicitacoes_assinatura s
      where s.orgao_id::text = (storage.foldername(name))[1]
        and s.documento_id::text = (storage.foldername(name))[2]
        and public.vez_de_assinar(s.id)
    )
  );
create policy "protocolo: quem vê o documento lê as versões assinadas" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'protocolo'
    and exists (select 1 from public.pdf_versoes v where v.caminho = name and public.pode_ver_documento(v.documento_id))
  );

do $$
declare t text;
begin
  foreach t in array array['pdf_versoes', 'solicitacoes_assinatura', 'assinaturas', 'verificacoes_assinatura'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

revoke execute on function public.proteger_documento_assinado() from public, anon, authenticated;
revoke execute on function public.nome_alvo_assinatura(uuid, uuid) from public, anon;
revoke execute on function public.vez_de_assinar(uuid) from public, anon;
revoke execute on function public.solicitar_assinaturas(uuid, uuid, jsonb, date) from public, anon;
revoke execute on function public.encerrar_solicitacao_assinatura(uuid, text, text) from public, anon;
revoke execute on function public.registrar_versao_pdf(uuid, text, text, bigint, text) from public, anon;
revoke execute on function public.registrar_assinatura(uuid, text, uuid, text, bigint, jsonb, text, text, text) from public, anon;
grant execute on function public.versao_por_hash(text) to anon, authenticated;
grant execute on function public.assinaturas_por_codigo(text) to anon, authenticated;
grant execute on function public.registrar_verificacao(text, text, boolean, int, jsonb) to anon, authenticated;
