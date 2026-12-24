-- Formulários eletrônicos configuráveis (TR PREVINA, req. 165 a 174).
-- O administrador monta o formulário (campos, seções, textos de ajuda, obrigatório, bloqueado,
-- visibilidade, regras condicionais) e o liga a assuntos, serviços da Carta ou tipos de
-- documento. As respostas ficam no documento com uma cópia da estrutura usada no preenchimento.
-- A conferência abaixo repete a do navegador (src/lib/formularios.ts): é ela que vale.

-- ---------------------------------------------------------------------------
-- CNPJ numérico e alfanumérico (IN RFB 2.229/2024)
-- ---------------------------------------------------------------------------

create function public.cnpj_valido(p text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  s int;
  r int;
begin
  if p is null or p !~ '^[0-9A-Z]{12}[0-9]{2}$' or p ~ '^(\d)\1{13}$' then
    return false;
  end if;
  s := 0;
  for i in 1..12 loop s := s + (ascii(substr(p, i, 1)) - 48) * ((12 - i) % 8 + 2); end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  if r <> substr(p, 13, 1)::int then return false; end if;
  s := 0;
  for i in 1..13 loop s := s + (ascii(substr(p, i, 1)) - 48) * ((13 - i) % 8 + 2); end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  return r = substr(p, 14, 1)::int;
end;
$$;

-- ---------------------------------------------------------------------------
-- Formulários
-- ---------------------------------------------------------------------------

create table public.formularios (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  nome text not null check (length(trim(nome)) > 0),
  descricao text,
  campos jsonb not null default '[]' check (jsonb_typeof(campos) = 'array' and jsonb_array_length(campos) <= 150),
  versao int not null default 1,
  ativo boolean not null default true,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (orgao_id, nome)
);

comment on table public.formularios is 'Formulários eletrônicos configuráveis ligados a assuntos, serviços e tipos de documento.';

create function public.conferir_formulario()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  c jsonb;
  ids text[] := '{}';
begin
  for c in select * from jsonb_array_elements(new.campos) loop
    if jsonb_typeof(c) <> 'object' or coalesce(c->>'id', '') !~ '^[a-z][a-z0-9_]{0,39}$' then
      raise exception 'campo do formulário sem identificador válido' using errcode = '23514';
    end if;
    if (c->>'id') = any (ids) then
      raise exception 'identificador repetido no formulário: %', c->>'id' using errcode = '23514';
    end if;
    if coalesce(c->>'tipo', '') not in ('titulo', 'informativo', 'texto_curto', 'texto_longo', 'selecao_unica', 'selecao_multipla',
        'inteiro', 'decimal', 'cpf', 'cnpj', 'cpf_cnpj', 'data', 'hora', 'data_hora', 'telefone', 'email', 'endereco') then
      raise exception 'tipo de campo desconhecido: %', c->>'tipo' using errcode = '23514';
    end if;
    ids := ids || (c->>'id');
  end loop;
  if tg_op = 'UPDATE' and new.campos is distinct from old.campos then
    new.versao := old.versao + 1;
  end if;
  return new;
end;
$$;

create trigger formularios_conferir before insert or update on public.formularios
  for each row execute function public.conferir_formulario();
create trigger formularios_atualizado before update on public.formularios
  for each row execute function public.tocar_atualizado_em();

alter table public.assuntos add column formulario_id uuid references public.formularios (id) on delete set null;
alter table public.servicos add column formulario_id uuid references public.formularios (id) on delete set null;
alter table public.tipos_documento add column formulario_id uuid references public.formularios (id) on delete set null;

-- Respostas: uma linha por formulário preenchido no documento.
create table public.documento_formularios (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  formulario_id uuid references public.formularios (id) on delete set null,
  nome text not null,
  versao int not null,
  -- cópia da estrutura usada no preenchimento: editar o formulário depois não muda o que foi respondido
  campos jsonb not null,
  respostas jsonb not null default '{}' check (jsonb_typeof(respostas) = 'object' and length(respostas::text) <= 200000),
  origem text not null check (origem in ('interno', 'externo')),
  preenchido_por uuid references public.usuarios (id) on delete set null,
  preenchido_em timestamptz not null default now(),
  atualizado_por uuid references public.usuarios (id) on delete set null,
  atualizado_em timestamptz not null default now(),
  unique (documento_id, formulario_id)
);

create index documento_formularios_doc_idx on public.documento_formularios (documento_id);

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check check (tipo in (
  'tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao', 'recebimento', 'envio_externo', 'assinatura',
  'formulario'
));

-- ---------------------------------------------------------------------------
-- Conferência do preenchimento
-- ---------------------------------------------------------------------------

create function public.formulario_vazio(v jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select v is null or jsonb_typeof(v) = 'null'
    or (jsonb_typeof(v) = 'string' and trim(v #>> '{}') = '')
    or (jsonb_typeof(v) = 'array' and jsonb_array_length(v) = 0)
    or (jsonb_typeof(v) = 'object' and coalesce(trim(v->>'cep'), '') = '' and coalesce(trim(v->>'logradouro'), '') = '');
$$;

-- "1234.5" ou "1.234,5" -> numeric; null se não for número
create function public.formulario_numero(p text)
returns numeric
language plpgsql immutable set search_path = ''
as $$
declare
  t text := trim(coalesce(p, ''));
begin
  if t like '%,%' then t := replace(replace(t, '.', ''), ',', '.'); end if;
  if t !~ '^-?\d+(\.\d+)?$' then return null; end if;
  return t::numeric;
end;
$$;

create function public.formulario_data_valida(p text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  d date;
begin
  if p is null or p !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
  d := p::date;
  return to_char(d, 'YYYY-MM-DD') = p and extract(year from d) between 1900 and 2200;
exception when others then
  return false;
end;
$$;

-- Texto(s) de uma resposta, em minúsculas, para comparar nas regras.
create function public.formulario_textos(v jsonb)
returns text[]
language sql immutable set search_path = ''
as $$
  select case
    when v is null or jsonb_typeof(v) = 'null' then array['']
    when jsonb_typeof(v) = 'array' then coalesce((select array_agg(lower(trim(x))) from jsonb_array_elements_text(v) x), array[]::text[])
    when jsonb_typeof(v) = 'object' then array[lower(concat_ws(', ', v->>'logradouro', v->>'numero', v->>'bairro', v->>'cidade', v->>'cep'))]
    else array[lower(trim(v #>> '{}'))]
  end;
$$;

create function public.formulario_regra(p_regra jsonb, p_respostas jsonb)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  c jsonb;
  v jsonb;
  alvo text;
  lista text[];
  ok boolean;
  algum boolean := false;
  todas boolean := true;
begin
  for c in select * from jsonb_array_elements(coalesce(p_regra->'condicoes', '[]')) loop
    v := p_respostas -> (c->>'campo');
    alvo := lower(trim(coalesce(c->>'valor', '')));
    lista := public.formulario_textos(v);
    ok := case c->>'operador'
      when 'preenchido' then not public.formulario_vazio(v)
      when 'vazio' then public.formulario_vazio(v)
      when 'igual' then alvo = any (lista)
      when 'diferente' then not (alvo = any (lista))
      when 'contem' then exists (select 1 from unnest(lista) x where strpos(x, alvo) > 0)
      when 'maior' then not public.formulario_vazio(v) and public.formulario_numero(lista[1]) > public.formulario_numero(alvo)
      when 'menor' then not public.formulario_vazio(v) and public.formulario_numero(lista[1]) < public.formulario_numero(alvo)
      else false
    end;
    ok := coalesce(ok, false);
    algum := algum or ok;
    todas := todas and ok;
  end loop;
  return case when p_regra->>'combinar' = 'qualquer' then algum else todas end;
end;
$$;

-- Valor que o campo recebe por padrão ou do solicitante (nome, CPF/CNPJ, e-mail, data de hoje).
create function public.formulario_valor_inicial(c jsonb, p_contexto jsonb)
returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  v text;
begin
  v := case when c->>'preencher' = 'hoje' then to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD')
            when c ? 'preencher' then p_contexto->>(c->>'preencher') end;
  v := coalesce(v, c->>'padrao', '');
  if c->>'tipo' = 'selecao_multipla' then
    return coalesce((select jsonb_agg(trim(x)) from unnest(string_to_array(v, ';')) x where trim(x) <> ''), '[]');
  end if;
  if c->>'tipo' = 'endereco' then
    return null;
  end if;
  return to_jsonb(v);
end;
$$;

-- Erro de um campo, ou null. v já sabidamente não vazio.
create function public.formulario_erro(c jsonb, v jsonb)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  t text;
  n numeric;
  d text;
  opcoes text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(c->'opcoes', '[]')) x), '{}');
begin
  case c->>'tipo'
    when 'endereco' then
      if jsonb_typeof(v) <> 'object' then return 'endereço inválido'; end if;
      if regexp_replace(coalesce(v->>'cep', ''), '\D', '', 'g') !~ '^\d{8}$' then return 'CEP deve ter 8 dígitos'; end if;
      if coalesce(trim(v->>'logradouro'), '') = '' or coalesce(trim(v->>'cidade'), '') = '' or upper(coalesce(v->>'uf', '')) !~ '^[A-Z]{2}$' then
        return 'complete logradouro, cidade e UF';
      end if;
      return null;
    when 'selecao_multipla' then
      if jsonb_typeof(v) <> 'array' then return 'escolha as opções'; end if;
      if exists (select 1 from jsonb_array_elements_text(v) x where not (x = any (opcoes))) then return 'opção inválida'; end if;
      return null;
    else
      if jsonb_typeof(v) <> 'string' then return 'valor inválido'; end if;
  end case;
  t := trim(v #>> '{}');
  case c->>'tipo'
    when 'selecao_unica' then
      return case when t = any (opcoes) then null else 'escolha uma das opções' end;
    when 'texto_curto', 'texto_longo' then
      if length(t) > coalesce((c->>'tamanho')::int, case when c->>'tipo' = 'texto_curto' then 500 else 20000 end) then
        return 'texto longo demais';
      end if;
    when 'inteiro', 'decimal' then
      n := public.formulario_numero(t);
      if n is null then return 'informe um número'; end if;
      if c->>'tipo' = 'inteiro' and n <> trunc(n) then return 'informe um número inteiro'; end if;
      if c->>'tipo' = 'decimal' and c ? 'casas' and scale(n) > (c->>'casas')::int then return 'casas decimais demais'; end if;
      if c ? 'min' and n < (c->>'min')::numeric then return 'abaixo do mínimo (' || (c->>'min') || ')'; end if;
      if c ? 'max' and n > (c->>'max')::numeric then return 'acima do máximo (' || (c->>'max') || ')'; end if;
    when 'cpf' then
      if not public.cpf_valido(regexp_replace(t, '\D', '', 'g')) then return 'CPF inválido'; end if;
    when 'cnpj' then
      if not public.cnpj_valido(regexp_replace(upper(t), '[^0-9A-Z]', '', 'g')) then return 'CNPJ inválido'; end if;
    when 'cpf_cnpj' then
      d := regexp_replace(upper(t), '[^0-9A-Z]', '', 'g');
      if not (public.cpf_valido(d) or public.cnpj_valido(d)) then return 'CPF ou CNPJ inválido'; end if;
    when 'data' then
      if not public.formulario_data_valida(t) then return 'data inválida'; end if;
    when 'hora' then
      if t !~ '^([01]\d|2[0-3]):[0-5]\d$' then return 'horário inválido'; end if;
    when 'data_hora' then
      if not public.formulario_data_valida(split_part(t, 'T', 1)) or substr(split_part(t, 'T', 2), 1, 5) !~ '^([01]\d|2[0-3]):[0-5]\d$' then
        return 'data e horário inválidos';
      end if;
    when 'email' then
      if t !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then return 'e-mail inválido'; end if;
    when 'telefone' then
      if length(regexp_replace(t, '\D', '', 'g')) not between 10 and 13 then return 'telefone deve ter DDD e número'; end if;
    else
      null;
  end case;
  return null;
end;
$$;

create function public.formulario_normalizar(c jsonb, v jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select case
    when c->>'tipo' = 'endereco' then jsonb_build_object(
      'cep', regexp_replace(coalesce(v->>'cep', ''), '\D', '', 'g'), 'logradouro', trim(v->>'logradouro'),
      'numero', trim(coalesce(v->>'numero', '')), 'complemento', trim(coalesce(v->>'complemento', '')),
      'bairro', trim(coalesce(v->>'bairro', '')), 'cidade', trim(v->>'cidade'), 'uf', upper(v->>'uf'))
    when jsonb_typeof(v) = 'array' then v
    when c->>'tipo' in ('cpf', 'cnpj', 'cpf_cnpj') then to_jsonb(regexp_replace(upper(v #>> '{}'), '[^0-9A-Z]', '', 'g'))
    when c->>'tipo' = 'telefone' then to_jsonb(regexp_replace(v #>> '{}', '\D', '', 'g'))
    when c->>'tipo' in ('inteiro', 'decimal') then to_jsonb(public.formulario_numero(v #>> '{}')::text)
    else to_jsonb(trim(v #>> '{}'))
  end;
$$;

-- Confere as respostas contra a estrutura e devolve só o que vale gravar: campos visíveis
-- para quem preenche (p_publico 'interno', 'externo' ou 'todos'), com as regras condicionais
-- aplicadas e os campos bloqueados com o valor predefinido. Com p_contexto nulo os campos
-- bloqueados mantêm o valor recebido (quem chama já os fixou).
create function public.validar_formulario(p_campos jsonb, p_respostas jsonb, p_publico text, p_contexto jsonb default '{}')
returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  c jsonb;
  id text;
  vis text;
  visivel boolean;
  obrig boolean;
  atende boolean;
  v jsonb;
  erro text;
  resp jsonb := coalesce(p_respostas, '{}');
  visiveis jsonb := '{}';
  limpas jsonb := '{}';
  erros text[] := '{}';
begin
  if jsonb_typeof(p_campos) is distinct from 'array' or jsonb_typeof(resp) <> 'object' then
    raise exception 'formulário inválido' using errcode = '23514';
  end if;
  if length(resp::text) > 200000 then
    raise exception 'respostas do formulário grandes demais' using errcode = '23514';
  end if;
  for c in select * from jsonb_array_elements(p_campos) loop
    if c->>'tipo' in ('titulo', 'informativo') then continue; end if;
    id := c->>'id';
    if coalesce((c->>'bloqueado')::boolean, false) and p_contexto is not null then
      resp := jsonb_set(resp, array[id], coalesce(public.formulario_valor_inicial(c, p_contexto), 'null'));
    end if;
    vis := coalesce(c->>'visibilidade', 'todos');
    visivel := p_publico = 'todos' or vis = 'todos' or vis = p_publico;
    obrig := coalesce((c->>'obrigatorio')::boolean, false);
    if visivel and jsonb_typeof(c->'regra') = 'object' then
      atende := public.formulario_regra(c->'regra', visiveis);
      if c->'regra'->>'efeito' = 'mostrar' then visivel := atende;
      elsif c->'regra'->>'efeito' = 'ocultar' then visivel := not atende;
      elsif atende then obrig := true;
      end if;
    end if;
    if not visivel then continue; end if;
    v := resp -> id;
    visiveis := visiveis || jsonb_build_object(id, coalesce(v, 'null'));
    if public.formulario_vazio(v) then
      if obrig then erros := erros || ((c->>'rotulo') || ': preencha este campo'); end if;
      continue;
    end if;
    erro := public.formulario_erro(c, v);
    if erro is null and c->>'tipo' = 'endereco' and obrig and coalesce(trim(v->>'numero'), '') = '' then
      erro := 'informe o número (ou s/n)';
    end if;
    if erro is not null then
      erros := erros || ((c->>'rotulo') || ': ' || erro);
    else
      limpas := limpas || jsonb_build_object(id, public.formulario_normalizar(c, v));
    end if;
  end loop;
  if array_length(erros, 1) > 0 then
    raise exception 'Confira o formulário. %', array_to_string(erros[1:5], '; ') using errcode = '23514';
  end if;
  return limpas;
end;
$$;

-- Formulário que vale para um serviço/assunto/tipo: o do serviço, senão o do assunto, senão o do tipo.
create function public.formulario_para(p_servico uuid, p_assunto uuid, p_tipo uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select f.id
  from (
    select (select formulario_id from public.servicos where id = p_servico) as id, 1 as ordem
    union all select (select formulario_id from public.assuntos
                      where id = coalesce(p_assunto, (select assunto_id from public.servicos where id = p_servico))), 2
    union all select (select formulario_id from public.tipos_documento where id = p_tipo), 3
  ) x
  join public.formularios f on f.id = x.id and f.ativo
  order by x.ordem
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Gravação
-- ---------------------------------------------------------------------------

-- Pela equipe: preencher o formulário de um documento interno ou completar os campos de
-- uso interno de um protocolo aberto pelo cidadão (respostas do cidadão não mudam).
create function public.salvar_formulario_documento(p_documento uuid, p_formulario uuid, p_respostas jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_form public.formularios;
  v_linha public.documento_formularios;
  v_campos jsonb;
  v_origem text;
  v_ctx jsonb;
  v_merge jsonb := '{}';
  v_limpas jsonb;
  c jsonb;
  vis text;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id)
     or not public.pode_movimentar_linha(v_doc.orgao_id, v_doc.setor_id, v_doc.responsavel_id, v_doc.criado_por) then
    raise exception 'só o setor onde o documento está preenche o formulário' using errcode = '42501';
  end if;
  if v_doc.encerrado_em is not null or v_doc.arquivado_em is not null then
    raise exception 'documento encerrado ou arquivado: reabra para alterar o formulário' using errcode = '23514';
  end if;
  if exists (select 1 from public.pdf_versoes pv where pv.documento_id = v_doc.id and pv.anexo_id is null) then
    raise exception 'o documento já foi assinado: o formulário não pode mais mudar' using errcode = '23514';
  end if;
  select * into v_linha from public.documento_formularios where documento_id = v_doc.id and formulario_id = p_formulario;
  if v_linha.id is null then
    select * into v_form from public.formularios where id = p_formulario and orgao_id = v_doc.orgao_id;
    if v_form.id is null then
      raise exception 'formulário inválido' using errcode = '23514';
    end if;
    v_campos := v_form.campos;
    v_origem := 'interno';
  else
    v_campos := v_linha.campos;
    v_origem := v_linha.origem;
  end if;
  select jsonb_build_object('nome', u.nome, 'email', u.email, 'documento', u.cpf) into v_ctx from public.usuarios u where u.id = auth.uid();

  -- monta as respostas finais: bloqueados ficam com o valor já gravado (ou recebem agora o
  -- predefinido); num protocolo externo só os campos de uso interno são editáveis
  for c in select * from jsonb_array_elements(v_campos) loop
    if c->>'tipo' in ('titulo', 'informativo') then continue; end if;
    vis := coalesce(c->>'visibilidade', 'todos');
    if v_origem = 'externo' and vis <> 'interno' then
      if v_linha.respostas ? (c->>'id') then v_merge := v_merge || jsonb_build_object(c->>'id', v_linha.respostas -> (c->>'id')); end if;
    elsif coalesce((c->>'bloqueado')::boolean, false) then
      v_merge := v_merge || jsonb_build_object(c->>'id', coalesce(v_linha.respostas -> (c->>'id'), public.formulario_valor_inicial(c, v_ctx), 'null'));
    elsif p_respostas ? (c->>'id') then
      v_merge := v_merge || jsonb_build_object(c->>'id', p_respostas -> (c->>'id'));
    end if;
  end loop;
  v_limpas := public.validar_formulario(v_campos, v_merge, case when v_origem = 'externo' then 'todos' else 'interno' end, null);

  if v_linha.id is null then
    insert into public.documento_formularios (orgao_id, documento_id, formulario_id, nome, versao, campos, respostas, origem, preenchido_por, atualizado_por)
    values (v_doc.orgao_id, v_doc.id, v_form.id, v_form.nome, v_form.versao, v_form.campos, v_limpas, 'interno', auth.uid(), auth.uid())
    returning * into v_linha;
    perform public.registrar_movimentacao(v_doc.id, 'formulario', 'Formulário preenchido: ' || v_form.nome || '.');
  elsif v_limpas is distinct from v_linha.respostas then
    update public.documento_formularios set respostas = v_limpas, atualizado_por = auth.uid(), atualizado_em = now()
    where id = v_linha.id returning * into v_linha;
    perform public.registrar_movimentacao(v_doc.id, 'formulario', 'Formulário atualizado: ' || v_linha.nome || '.');
  end if;
  return v_linha.respostas;
end;
$$;

-- Central: o protocolo do cidadão leva as respostas do formulário do serviço.
drop function public.central_abrir_protocolo(uuid, text, text);
create function public.central_abrir_protocolo(p_servico uuid, p_texto text, p_assunto text default null, p_formulario jsonb default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_servico public.servicos;
  v_doc public.documentos;
  v_texto text := trim(coalesce(p_texto, ''));
  v_form public.formularios;
  v_perfil public.perfis_externos;
  v_limpas jsonb;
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

  select * into v_form from public.formularios where id = public.formulario_para(v_servico.id, null, v_servico.tipo_id);
  if v_form.id is not null then
    select * into v_perfil from public.perfis_externos where orgao_id = v_servico.orgao_id and usuario_id = auth.uid();
    v_limpas := public.validar_formulario(v_form.campos, coalesce(p_formulario, '{}'), 'externo',
      jsonb_build_object('nome', v_perfil.nome, 'documento', v_perfil.documento, 'email', v_perfil.email));
  end if;

  perform set_config('nexo.central', 'sim', true);
  insert into public.documentos (orgao_id, tipo_id, servico_id, assunto, texto)
  values (v_servico.orgao_id, v_servico.tipo_id, v_servico.id,
          coalesce(nullif(trim(p_assunto), ''), v_servico.nome), p_texto)
  returning * into v_doc;
  perform set_config('nexo.central', '', true);

  if v_form.id is not null then
    insert into public.documento_formularios (orgao_id, documento_id, formulario_id, nome, versao, campos, respostas, origem, preenchido_por, atualizado_por)
    values (v_doc.orgao_id, v_doc.id, v_form.id, v_form.nome, v_form.versao, v_form.campos, v_limpas, 'externo', auth.uid(), auth.uid());
  end if;

  return public.central_comprovante(v_doc.id);
end;
$$;

-- Central: o que o cidadão vê das respostas (campos de uso interno ficam de fora).
create function public.central_formularios(p_documento uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'nome', df.nome,
      'campos', (select coalesce(jsonb_agg(c), '[]') from jsonb_array_elements(df.campos) c where coalesce(c->>'visibilidade', 'todos') <> 'interno'),
      'respostas', df.respostas - coalesce((select array_agg(c->>'id') from jsonb_array_elements(df.campos) c where c->>'visibilidade' = 'interno'), '{}')
    ) order by df.preenchido_em), '[]')
  from public.documento_formularios df
  where df.documento_id = p_documento and public.e_requerente(p_documento);
$$;

-- ---------------------------------------------------------------------------
-- Acesso
-- ---------------------------------------------------------------------------

alter table public.formularios enable row level security;
alter table public.documento_formularios enable row level security;

-- a estrutura não é sigilosa: a Central precisa dela para montar a tela do cidadão
create policy "formulários ativos são públicos" on public.formularios
  for select to anon, authenticated
  using ((ativo and exists (select 1 from public.orgaos o where o.id = orgao_id and o.ativo)) or public.is_membro(orgao_id));
create policy "administrador gerencia formulários" on public.formularios
  for all to authenticated using (public.pode_configurar(orgao_id)) with check (public.pode_configurar(orgao_id));

create policy "quem vê o documento vê o formulário" on public.documento_formularios
  for select to authenticated using (public.pode_ver_documento(documento_id));

revoke insert, update, delete on public.documento_formularios from anon, authenticated;
grant update (formulario_id) on public.assuntos to authenticated;
grant update (formulario_id) on public.servicos to authenticated;
grant update (formulario_id) on public.tipos_documento to authenticated;

create trigger formularios_auditoria after insert or update or delete on public.formularios
  for each row execute function public.auditar();
create trigger documento_formularios_auditoria after insert or update or delete on public.documento_formularios
  for each row execute function public.auditar();

revoke execute on function public.conferir_formulario() from public, anon, authenticated;
revoke execute on function public.salvar_formulario_documento(uuid, uuid, jsonb) from public, anon;
revoke execute on function public.central_abrir_protocolo(uuid, text, text, jsonb) from public, anon;
revoke execute on function public.central_formularios(uuid) from public, anon;
revoke execute on function public.formulario_para(uuid, uuid, uuid) from public, anon;
grant execute on function public.salvar_formulario_documento(uuid, uuid, jsonb) to authenticated;
grant execute on function public.central_abrir_protocolo(uuid, text, text, jsonb) to authenticated;
grant execute on function public.central_formularios(uuid) to authenticated;
grant execute on function public.formulario_para(uuid, uuid, uuid) to authenticated;
grant execute on function public.validar_formulario(jsonb, jsonb, text, jsonb) to anon, authenticated;
grant execute on function public.cnpj_valido(text) to anon, authenticated;
