-- Ofício eletrônico a destinatários externos (req. 081-084) e base de contatos (req. 036).
--
-- O envio gera um link de acesso único por destinatário (token aleatório de 256 bits; só o
-- hash fica no banco). Quem recebe lê o ofício com a mesma numeração interna e responde pela
-- própria página, sem criar conta. Ficam registrados envio, aceite ou falha do provedor de
-- e-mail, acessos e respostas.

-- ---------------------------------------------------------------------------
-- Contatos
-- ---------------------------------------------------------------------------

create table public.contatos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  tipo text not null default 'pj' check (tipo in ('pf', 'pj', 'setor')),
  nome text not null check (length(trim(nome)) > 1),
  documento text check (documento is null or documento ~ '^\d{11}$|^\d{14}$'),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  telefone text,
  organizacao text,
  cargo text,
  cep text check (cep is null or cep ~ '^\d{8}$'),
  logradouro text,
  numero text,
  complemento text,
  bairro text,
  municipio text,
  uf text check (uf is null or uf ~ '^[A-Z]{2}$'),
  extras jsonb not null default '{}' check (jsonb_typeof(extras) = 'object'),
  observacao text,
  ativo boolean not null default true,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index contatos_orgao_idx on public.contatos (orgao_id, nome);
create index contatos_documento_idx on public.contatos (orgao_id, documento) where documento is not null;

-- Campos adicionais configuráveis da base de contatos.
create table public.contato_campos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  chave text not null check (chave ~ '^[a-z][a-z0-9_]{1,39}$'),
  rotulo text not null check (length(trim(rotulo)) > 0),
  tipo text not null default 'texto' check (tipo in ('texto', 'numero', 'data')),
  obrigatorio boolean not null default false,
  ordem int not null default 0,
  unique (orgao_id, chave)
);

create function public.preparar_contato()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.nome := trim(new.nome);
  new.documento := nullif(regexp_replace(coalesce(new.documento, ''), '\D', '', 'g'), '');
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');
  new.cep := nullif(regexp_replace(coalesce(new.cep, ''), '\D', '', 'g'), '');
  new.uf := nullif(upper(trim(coalesce(new.uf, ''))), '');
  if new.documento is not null and new.tipo in ('pf', 'pj') and not public.documento_valido(new.documento) then
    raise exception 'CPF/CNPJ inválido: %', new.documento using errcode = '23514';
  end if;
  new.atualizado_em := now();
  return new;
end;
$$;

create trigger contatos_preparar before insert or update on public.contatos
  for each row execute function public.preparar_contato();

-- Possíveis duplicados: mesmo CPF/CNPJ, mesmo e-mail ou mesmo nome (sem acento e caixa).
create function public.contatos_duplicados(p_orgao uuid)
returns table (criterio text, valor text, ids uuid[], nomes text[])
language sql stable security invoker set search_path = ''
as $$
  with base as (
    select id, nome, documento, email,
      lower(regexp_replace(translate(nome, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
        'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'), '\s+', ' ', 'g')) as nome_norm
    from public.contatos where orgao_id = p_orgao and ativo
  )
  select 'documento', documento, array_agg(id order by nome), array_agg(nome order by nome) from base where documento is not null group by documento having count(*) > 1
  union all
  select 'e-mail', email, array_agg(id order by nome), array_agg(nome order by nome) from base where email is not null group by email having count(*) > 1
  union all
  select 'nome', min(nome), array_agg(id order by nome), array_agg(nome order by nome) from base group by nome_norm having count(*) > 1;
$$;

-- Unifica duplicados: completa o contato mantido com o que faltar e repassa os envios.
create function public.unificar_contatos(p_manter uuid, p_remover uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v public.contatos;
  r public.contatos;
  v_total int := 0;
begin
  select * into v from public.contatos where id = p_manter for update;
  if v.id is null or not public.pode_editar(v.orgao_id) then
    raise exception 'sem permissão para unificar contatos' using errcode = '42501';
  end if;
  for r in select * from public.contatos where id = any (p_remover) and id <> v.id and orgao_id = v.orgao_id for update loop
    update public.contatos set
      documento = coalesce(v.documento, r.documento), email = coalesce(v.email, r.email),
      telefone = coalesce(v.telefone, r.telefone), organizacao = coalesce(v.organizacao, r.organizacao),
      cargo = coalesce(v.cargo, r.cargo), cep = coalesce(v.cep, r.cep), logradouro = coalesce(v.logradouro, r.logradouro),
      numero = coalesce(v.numero, r.numero), complemento = coalesce(v.complemento, r.complemento),
      bairro = coalesce(v.bairro, r.bairro), municipio = coalesce(v.municipio, r.municipio), uf = coalesce(v.uf, r.uf),
      extras = r.extras || v.extras,
      observacao = nullif(concat_ws(E'\n', v.observacao, r.observacao), '')
    where id = v.id
    returning * into v;
    update public.oficio_envios set contato_id = v.id where contato_id = r.id;
    delete from public.contatos where id = r.id;
    v_total := v_total + 1;
  end loop;
  return v_total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ofício eletrônico externo
-- ---------------------------------------------------------------------------

create table public.oficio_envios (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  contato_id uuid references public.contatos (id) on delete set null,
  destinatario_nome text not null check (length(trim(destinatario_nome)) > 1),
  destinatario_email text not null check (destinatario_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  token_hash text not null unique,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'enviado', 'falhou', 'revogado')),
  provedor_id text,
  erro text,
  enviado_em timestamptz,
  expira_em timestamptz not null default now() + interval '180 days',
  primeiro_acesso_em timestamptz,
  ultimo_acesso_em timestamptz,
  acessos int not null default 0,
  respondido_em timestamptz,
  revogado_em timestamptz,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now()
);

create index oficio_envios_documento_idx on public.oficio_envios (documento_id);

create table public.oficio_respostas (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  envio_id uuid not null references public.oficio_envios (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  autor_nome text not null,
  texto text not null check (length(trim(texto)) between 2 and 20000),
  criado_em timestamptz not null default now()
);

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check check (tipo in (
  'tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao', 'recebimento', 'envio_externo'
));

create function public.hash_token(p_token text)
returns text
language sql immutable set search_path = ''
as $$ select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') $$;

-- Cria o envio e devolve o token uma única vez (o banco guarda só o hash).
create function public.criar_envio_oficio(p_documento uuid, p_nome text, p_email text, p_contato uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_tipo public.tipos_documento;
  v_token text := encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'hex');
  v_id uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id)
     or not public.escrita_liberada(v_doc.orgao_id) then
    raise exception 'sem permissão para enviar este documento' using errcode = '42501';
  end if;
  select * into v_tipo from public.tipos_documento where id = v_doc.tipo_id;
  if not v_tipo.destinatario_externo then
    raise exception '% não é enviado a destinatário externo; use um ofício', v_tipo.nome using errcode = '23514';
  end if;
  if v_doc.arquivado_em is not null then
    raise exception 'documento arquivado não é enviado' using errcode = '23514';
  end if;
  if v_doc.nivel_acesso = 'sigiloso' or v_doc.privado then
    raise exception 'documento sigiloso não é enviado por link' using errcode = '23514';
  end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'e-mail do destinatário inválido' using errcode = '23514';
  end if;
  if p_contato is not null and not exists (select 1 from public.contatos where id = p_contato and orgao_id = v_doc.orgao_id) then
    raise exception 'contato de outro órgão' using errcode = '23514';
  end if;
  insert into public.oficio_envios (orgao_id, documento_id, contato_id, destinatario_nome, destinatario_email, token_hash)
  values (v_doc.orgao_id, v_doc.id, p_contato, trim(p_nome), v_email, public.hash_token(v_token))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'token', v_token);
end;
$$;

-- Resultado do provedor de e-mail (aceite com o id da mensagem, ou a falha).
create function public.registrar_envio_oficio(p_envio uuid, p_ok boolean, p_provedor_id text, p_erro text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.oficio_envios;
begin
  select * into v from public.oficio_envios where id = p_envio for update;
  if v.id is null or v.criado_por is distinct from auth.uid() or v.situacao <> 'pendente' then
    raise exception 'envio não encontrado' using errcode = '42501';
  end if;
  update public.oficio_envios
  set situacao = case when p_ok then 'enviado' else 'falhou' end,
      enviado_em = case when p_ok then now() end,
      provedor_id = left(p_provedor_id, 200), erro = left(p_erro, 500)
  where id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'envio_externo',
    case when p_ok
      then 'Enviado por e-mail a ' || v.destinatario_nome || ' <' || v.destinatario_email || '>.'
      else 'Falha no envio por e-mail a ' || v.destinatario_nome || ' <' || v.destinatario_email || '>: ' || coalesce(left(p_erro, 200), 'erro do provedor') || '.'
    end);
end;
$$;

create function public.revogar_envio_oficio(p_envio uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.oficio_envios;
begin
  select * into v from public.oficio_envios where id = p_envio for update;
  if v.id is null or not public.pode_editar(v.orgao_id) or not public.pode_ver_documento(v.documento_id) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  update public.oficio_envios set situacao = 'revogado', revogado_em = now() where id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'envio_externo', 'Link de acesso de ' || v.destinatario_nome || ' revogado.');
end;
$$;

create function public.envio_por_token(p_token text)
returns public.oficio_envios
language sql stable security definer set search_path = ''
as $$
  select e.* from public.oficio_envios e
  join public.orgaos o on o.id = e.orgao_id and o.ativo
  where e.token_hash = public.hash_token(p_token)
    and e.situacao in ('enviado', 'pendente') and e.revogado_em is null and e.expira_em > now();
$$;

-- Página pública do destinatário: registra o acesso e devolve o ofício com a numeração
-- interna, o texto e as respostas já enviadas por ele (req. 083, 084).
create function public.oficio_acessar(p_token text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v public.oficio_envios := public.envio_por_token(p_token);
  v_doc public.documentos;
  v_tipo public.tipos_documento;
begin
  if v.id is null then
    return null;
  end if;
  update public.oficio_envios
  set acessos = acessos + 1, ultimo_acesso_em = now(), primeiro_acesso_em = coalesce(primeiro_acesso_em, now())
  where id = v.id;
  if v.primeiro_acesso_em is null then
    perform public.registrar_movimentacao(v.documento_id, 'envio_externo', v.destinatario_nome || ' abriu o ofício pelo link.');
  end if;
  select * into v_doc from public.documentos where id = v.documento_id;
  select * into v_tipo from public.tipos_documento where id = v_doc.tipo_id;
  return jsonb_build_object(
    'envio', v.id, 'destinatario', v.destinatario_nome,
    'tipo', v_tipo.nome, 'sigla', v_tipo.sigla, 'numero', v_doc.numero, 'ano', v_doc.ano, 'protocolo', v_doc.protocolo,
    'assunto', v_doc.assunto, 'texto', v_doc.texto, 'destinatario_documento', v_doc.destinatario,
    'criado_em', v_doc.criado_em, 'codigo_verificador', v_doc.codigo_verificador,
    'pode_responder', v_doc.arquivado_em is null and v_doc.encerrado_em is null,
    'respostas', (
      select coalesce(jsonb_agg(jsonb_build_object('texto', r.texto, 'criado_em', r.criado_em) order by r.criado_em), '[]')
      from public.oficio_respostas r where r.envio_id = v.id
    )
  );
end;
$$;

-- Resposta do destinatário sem conta, pelo link (req. 082, 083).
create function public.oficio_responder(p_token text, p_texto text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.oficio_envios := public.envio_por_token(p_token);
  v_doc public.documentos;
begin
  if v.id is null then
    raise exception 'link inválido, expirado ou revogado' using errcode = '42501';
  end if;
  select * into v_doc from public.documentos where id = v.documento_id;
  if v_doc.arquivado_em is not null or v_doc.encerrado_em is not null then
    raise exception 'este ofício não recebe mais respostas' using errcode = '23514';
  end if;
  if (select count(*) from public.oficio_respostas where envio_id = v.id and criado_em > now() - interval '1 hour') >= 10 then
    raise exception 'muitas respostas em pouco tempo; tente mais tarde' using errcode = '54000';
  end if;
  insert into public.oficio_respostas (orgao_id, envio_id, documento_id, autor_nome, texto)
  values (v.orgao_id, v.id, v.documento_id, v.destinatario_nome, trim(p_texto));
  update public.oficio_envios set respondido_em = now() where id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'envio_externo', v.destinatario_nome || ' respondeu ao ofício pelo link.');
end;
$$;

-- ---------------------------------------------------------------------------
-- Acesso
-- ---------------------------------------------------------------------------

alter table public.contatos enable row level security;
alter table public.contato_campos enable row level security;
alter table public.oficio_envios enable row level security;
alter table public.oficio_respostas enable row level security;

create policy "equipe vê os contatos" on public.contatos
  for select to authenticated using (public.is_membro(orgao_id));
create policy "equipe cadastra contatos" on public.contatos
  for insert to authenticated with check (public.pode_editar(orgao_id));
create policy "equipe altera contatos" on public.contatos
  for update to authenticated using (public.pode_editar(orgao_id)) with check (public.pode_editar(orgao_id));
create policy "equipe exclui contatos" on public.contatos
  for delete to authenticated using (public.pode_editar(orgao_id));

create policy "equipe vê os campos de contato" on public.contato_campos
  for select to authenticated using (public.is_membro(orgao_id));
create policy "administrador configura campos de contato" on public.contato_campos
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));

create policy "quem vê o documento vê os envios" on public.oficio_envios
  for select to authenticated using (public.pode_ver_documento(documento_id));
create policy "quem vê o documento vê as respostas" on public.oficio_respostas
  for select to authenticated using (public.pode_ver_documento(documento_id));

revoke all on public.contatos, public.contato_campos, public.oficio_envios, public.oficio_respostas from anon;
revoke insert, update, delete, truncate on public.oficio_envios, public.oficio_respostas from authenticated;

do $$
declare t text;
begin
  foreach t in array array['contatos', 'contato_campos', 'oficio_envios', 'oficio_respostas'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

revoke execute on function public.preparar_contato() from public, anon, authenticated;
revoke execute on function public.envio_por_token(text) from public, anon, authenticated;
revoke execute on function public.unificar_contatos(uuid, uuid[]) from public, anon;
revoke execute on function public.contatos_duplicados(uuid) from public, anon;
revoke execute on function public.criar_envio_oficio(uuid, text, text, uuid) from public, anon;
revoke execute on function public.registrar_envio_oficio(uuid, boolean, text, text) from public, anon;
revoke execute on function public.revogar_envio_oficio(uuid) from public, anon;
grant execute on function public.oficio_acessar(text) to anon, authenticated;
grant execute on function public.oficio_responder(text, text) to anon, authenticated;
