-- F3c (PREVINA): e-SIC (req. 088-092) e requerimento pessoal de servidores (req. 184-189).
--
-- Os dois usam a Central de Atendimento (perfil externo, comprovante, mensagens, anexos
-- exigidos, prazo automático e procuradores), com o que cada um tem de próprio:
--   e-SIC: tipo e fluxo da LAI, prazo de 20 dias corridos com uma prorrogação de 10
--          justificada (art. 11 §§ 1º e 2º) e estatísticas públicas sem dados pessoais;
--   requerimento pessoal: serviços só para servidores do órgão, conteúdo restrito ao setor
--          responsável e registro de recebimento de documentos ou itens físicos.

-- ---------------------------------------------------------------------------
-- Serviços só para servidores
-- ---------------------------------------------------------------------------

alter table public.servicos
  add column publico_alvo text not null default 'todos' check (publico_alvo in ('todos', 'servidores'));

drop policy "serviços ativos e suspensos são públicos" on public.servicos;
create policy "serviços ativos e suspensos são públicos" on public.servicos
  for select to anon, authenticated
  using (
    (situacao <> 'inativo' and publico_alvo = 'todos' and exists (select 1 from public.orgaos o where o.id = orgao_id and o.ativo))
    or public.is_membro(orgao_id)
  );

-- Só servidor (membro do órgão) protocola requerimento pessoal; o setor de destino vem do
-- serviço ou do assunto, e o conteúdo nunca é público.
create function public.conferir_requerimento_pessoal()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_alvo text;
begin
  if new.servico_id is null then
    return new;
  end if;
  select publico_alvo into v_alvo from public.servicos where id = new.servico_id;
  if v_alvo = 'servidores' then
    if auth.uid() is not null and not public.is_membro(new.orgao_id)
       and coalesce(current_setting('nexo.central', true), '') = 'sim' then
      raise exception 'este requerimento é exclusivo para servidores do órgão' using errcode = '42501';
    end if;
    new.nivel_acesso := 'restrito';
  end if;
  return new;
end;
$$;

create trigger documentos_requerimento_pessoal before insert on public.documentos
  for each row execute function public.conferir_requerimento_pessoal();

-- ---------------------------------------------------------------------------
-- e-SIC
-- ---------------------------------------------------------------------------

alter table public.orgaos add column tipo_esic_id uuid references public.tipos_documento (id) on delete set null;

-- Uma prorrogação por pedido, de até 10 dias, com justificativa (LAI art. 11 § 2º).
create table public.esic_prorrogacoes (
  documento_id uuid primary key references public.documentos (id) on delete cascade,
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  dias int not null check (dias between 1 and 10),
  justificativa text not null check (length(trim(justificativa)) >= 10),
  vencimento_anterior date not null,
  novo_vencimento date not null,
  criado_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  criado_em timestamptz not null default now()
);

create function public.e_pedido_esic(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documentos d join public.orgaos o on o.id = d.orgao_id
    where d.id = p_documento and d.tipo_id = o.tipo_esic_id
  );
$$;

create function public.prorrogar_esic(p_documento uuid, p_dias int, p_justificativa text)
returns date
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_prazo public.documento_prazos;
begin
  select * into v_doc from public.documentos where id = p_documento for update;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id)
     or not public.pode_movimentar_linha(v_doc.orgao_id, v_doc.setor_id, v_doc.responsavel_id, v_doc.criado_por) then
    raise exception 'só o setor onde o pedido está prorroga o prazo' using errcode = '42501';
  end if;
  if not public.e_pedido_esic(v_doc.id) then
    raise exception 'só pedidos de acesso à informação têm prorrogação da LAI' using errcode = '23514';
  end if;
  if not public.protocolo_aberto(v_doc.id) then
    raise exception 'pedido concluído, encerrado ou arquivado' using errcode = '23514';
  end if;
  if exists (select 1 from public.esic_prorrogacoes where documento_id = v_doc.id) then
    raise exception 'o prazo deste pedido já foi prorrogado; a LAI admite uma prorrogação' using errcode = '23514';
  end if;
  if p_dias is null or p_dias < 1 or p_dias > 10 then
    raise exception 'a prorrogação é de 1 a 10 dias' using errcode = '23514';
  end if;
  if length(trim(coalesce(p_justificativa, ''))) < 10 then
    raise exception 'informe a justificativa da prorrogação, que será comunicada ao requerente' using errcode = '23514';
  end if;
  select * into v_prazo from public.documento_prazos
  where documento_id = v_doc.id and concluido_em is null order by vence_em limit 1 for update;
  if v_prazo.id is null then
    raise exception 'o pedido não tem prazo em aberto' using errcode = '23514';
  end if;
  insert into public.esic_prorrogacoes (documento_id, orgao_id, dias, justificativa, vencimento_anterior, novo_vencimento)
  values (v_doc.id, v_doc.orgao_id, p_dias, trim(p_justificativa), v_prazo.vence_em, v_prazo.vence_em + p_dias);
  update public.documento_prazos
  set vence_em = v_prazo.vence_em + p_dias, justificativa = 'Prorrogação LAI: ' || trim(p_justificativa), atualizado_em = now()
  where id = v_prazo.id;
  -- o requerente é avisado pela Central (LAI art. 11 § 2º: ciência antes do fim do prazo)
  insert into public.documento_interacoes (orgao_id, documento_id, lado, autor_id, autor_nome, setor_nome, texto)
  select v_doc.orgao_id, v_doc.id, 'interno', auth.uid(), coalesce(u.nome, u.email, 'Atendimento'), s.nome,
         'O prazo de resposta foi prorrogado por ' || p_dias || ' dias, até '
         || to_char(v_prazo.vence_em + p_dias, 'DD/MM/YYYY') || '. Justificativa: ' || trim(p_justificativa)
  from public.usuarios u left join public.setores s on s.id = v_doc.setor_id
  where u.id = auth.uid();
  return v_prazo.vence_em + p_dias;
end;
$$;

-- Estatísticas públicas do e-SIC (req. 092): só contagens, sem dados pessoais.
create function public.esic_estatisticas(p_orgao uuid, p_de date default null, p_ate date default null)
returns table (
  mes date, assunto text, setor text, situacao text, total int, respondidos_no_prazo int,
  respondidos_fora_prazo int, prorrogados int, dias_resposta_soma int, dias_resposta_qtd int
)
language sql stable security definer set search_path = ''
as $$
  with pedidos as (
    select d.*, o.tipo_esic_id,
      (select min(pz.vence_em) from public.documento_prazos pz where pz.documento_id = d.id) as vence_em,
      exists (select 1 from public.esic_prorrogacoes p where p.documento_id = d.id) as prorrogado
    from public.documentos d join public.orgaos o on o.id = d.orgao_id
    where d.orgao_id = p_orgao and o.ativo and d.tipo_id = o.tipo_esic_id
      and (p_de is null or (d.criado_em at time zone 'America/Sao_Paulo')::date >= p_de)
      and (p_ate is null or (d.criado_em at time zone 'America/Sao_Paulo')::date <= p_ate)
  )
  select date_trunc('month', p.criado_em at time zone 'America/Sao_Paulo')::date,
    coalesce(a.nome, 'Sem classificação'), coalesce(s.nome, 'Protocolo geral'),
    case
      when p.encerrado_em is not null then 'Encerrado'
      when p.arquivado_em is not null and p.publicado_em is null then 'Arquivado'
      when p.publicado_em is not null then 'Respondido'
      else 'Em andamento'
    end,
    count(*)::int,
    count(*) filter (where p.publicado_em is not null and (p.vence_em is null or (p.publicado_em at time zone 'America/Sao_Paulo')::date <= p.vence_em))::int,
    count(*) filter (where p.publicado_em is not null and p.vence_em is not null and (p.publicado_em at time zone 'America/Sao_Paulo')::date > p.vence_em)::int,
    count(*) filter (where p.prorrogado)::int,
    coalesce(sum(((p.publicado_em at time zone 'America/Sao_Paulo')::date - (p.criado_em at time zone 'America/Sao_Paulo')::date))
      filter (where p.publicado_em is not null), 0)::int,
    count(*) filter (where p.publicado_em is not null)::int
  from pedidos p
  left join public.assuntos a on a.id = p.assunto_id
  left join public.setores s on s.id = p.setor_id
  group by 1, 2, 3, 4
  order by 1 desc, 2, 3, 4;
$$;

-- Fluxo, tipo, assunto e serviço do e-SIC na Carta de Serviços.
create function public.configurar_esic_padrao(p_orgao uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_fluxo uuid;
  v_tipo uuid;
  v_categoria uuid;
  v_assunto uuid;
  v_publicos uuid[];
begin
  if auth.uid() is not null and not public.pode_configurar(p_orgao) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform public.configurar_carta_padrao(p_orgao);
  select id into v_fluxo from public.fluxos where orgao_id = p_orgao and nome = 'Acesso à informação (LAI)';
  if v_fluxo is null then
    insert into public.fluxos (orgao_id, nome, descricao)
    values (p_orgao, 'Acesso à informação (LAI)', 'Pedidos do e-SIC, Lei nº 12.527/2011') returning id into v_fluxo;
    insert into public.etapas (orgao_id, fluxo_id, nome, ordem, natureza) values
      (p_orgao, v_fluxo, 'Recebido', 1, 'andamento'),
      (p_orgao, v_fluxo, 'Em análise no setor', 2, 'andamento'),
      (p_orgao, v_fluxo, 'Respondido', 3, 'conclusao'),
      (p_orgao, v_fluxo, 'Arquivado', 4, 'arquivamento');
  end if;
  select id into v_tipo from public.tipos_documento where orgao_id = p_orgao and sigla = 'ESIC';
  if v_tipo is null then
    insert into public.tipos_documento (orgao_id, nome, sigla, categoria, fluxo_id, publico)
    values (p_orgao, 'Pedido de acesso à informação', 'ESIC', 'administrativo', v_fluxo, false) returning id into v_tipo;
  end if;
  update public.orgaos set tipo_esic_id = v_tipo where id = p_orgao;

  select id into v_assunto from public.assuntos where orgao_id = p_orgao and nome = 'Acesso à informação' and pai_id is null;
  if v_assunto is null then
    insert into public.assuntos (orgao_id, nome, prazo_dias, prazo_uteis, descricao)
    values (p_orgao, 'Acesso à informação', 20, false, 'Pedidos com base na Lei de Acesso à Informação') returning id into v_assunto;
  end if;
  select id into v_categoria from public.carta_categorias where orgao_id = p_orgao and nome = 'Acesso à informação e ouvidoria';
  select array_agg(id) into v_publicos from public.carta_publicos where orgao_id = p_orgao;
  if not exists (select 1 from public.servicos where orgao_id = p_orgao and tipo_id = v_tipo) then
    insert into public.servicos (orgao_id, categoria_id, nome, descricao, tipo_id, assunto_id, forma, publicos,
      requisitos, documentos_necessarios, etapas, prazo_dias, prazo_uteis, atendimento_presencial, palavras_chave)
    values (p_orgao, v_categoria, 'Pedido de acesso à informação (e-SIC)',
      'Solicite informações públicas produzidas ou guardadas pelo órgão, com base na Lei nº 12.527/2011 (Lei de Acesso à Informação). Não é preciso dizer o motivo do pedido.',
      v_tipo, v_assunto, 'hibrida', coalesce(v_publicos, '{}'),
      E'Identificação do requerente\nDescrição clara da informação pedida',
      null,
      array['Recebimento e registro', 'Encaminhamento ao setor que detém a informação', 'Resposta ao requerente pela Central'],
      20, false, 'Também pode ser feito no atendimento presencial, por telefone ou por carta.',
      'lai, transparência, informação, esic, sic');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Recebimento de documentos e itens físicos (req. 189)
-- ---------------------------------------------------------------------------

create table public.recebimentos_fisicos (
  id uuid primary key default gen_random_uuid(),
  orgao_id uuid not null references public.orgaos (id) on delete cascade,
  documento_id uuid not null references public.documentos (id) on delete cascade,
  numero int not null,
  descricao text not null check (length(trim(descricao)) > 2),
  quantidade int not null default 1 check (quantidade > 0),
  entregue_por text not null check (length(trim(entregue_por)) > 2),
  entregue_por_documento text,
  observacao text,
  recebido_por uuid references public.usuarios (id) on delete set null default auth.uid(),
  recebido_por_nome text,
  setor_nome text,
  recebido_em timestamptz not null default now(),
  unique (documento_id, numero)
);

create function public.preparar_recebimento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
begin
  select * into v_doc from public.documentos where id = new.documento_id;
  if v_doc.id is null or v_doc.orgao_id <> new.orgao_id then
    raise exception 'documento de outro órgão' using errcode = '23514';
  end if;
  new.numero := coalesce((select max(numero) from public.recebimentos_fisicos where documento_id = new.documento_id), 0) + 1;
  new.recebido_por := auth.uid();
  new.recebido_em := now();
  select coalesce(nome, email) into new.recebido_por_nome from public.usuarios where id = auth.uid();
  select s.nome into new.setor_nome from public.setores s where s.id = public.meu_setor(new.orgao_id);
  new.entregue_por_documento := nullif(regexp_replace(coalesce(new.entregue_por_documento, ''), '\D', '', 'g'), '');
  return new;
end;
$$;

create trigger recebimentos_preparar before insert on public.recebimentos_fisicos
  for each row execute function public.preparar_recebimento();

create function public.historico_recebimento()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.registrar_movimentacao(new.documento_id, 'recebimento',
    'Recebimento nº ' || new.numero || ': ' || new.quantidade || ' × ' || new.descricao || ', entregue por ' || new.entregue_por || '.');
  return new;
end;
$$;

create trigger recebimentos_historico after insert on public.recebimentos_fisicos
  for each row execute function public.historico_recebimento();

alter table public.tramitacoes drop constraint tramitacoes_tipo_check;
alter table public.tramitacoes add constraint tramitacoes_tipo_check check (tipo in (
  'tramitacao', 'despacho', 'resposta', 'encaminhamento', 'conclusao_setor', 'reabertura_setor',
  'encerramento', 'reabertura', 'troca_assunto', 'prazo', 'representacao', 'recebimento'
));

alter table public.recebimentos_fisicos enable row level security;
alter table public.esic_prorrogacoes enable row level security;

create policy "equipe e requerente veem os recebimentos" on public.recebimentos_fisicos
  for select to authenticated
  using (public.pode_ver_documento(documento_id) or public.e_requerente(documento_id));
create policy "equipe registra recebimento" on public.recebimentos_fisicos
  for insert to authenticated
  with check (public.pode_editar(orgao_id) and public.pode_ver_documento(documento_id));
create policy "equipe e requerente veem a prorrogação" on public.esic_prorrogacoes
  for select to authenticated
  using (public.pode_ver_documento(documento_id) or public.e_requerente(documento_id));

revoke update, delete, truncate on public.recebimentos_fisicos from anon, authenticated;
revoke all on public.recebimentos_fisicos from anon;
revoke insert, update, delete, truncate on public.esic_prorrogacoes from anon, authenticated;
revoke all on public.esic_prorrogacoes from anon;

do $$
declare t text;
begin
  foreach t in array array['recebimentos_fisicos', 'esic_prorrogacoes'] loop
    execute format('create trigger %1$s_auditoria after insert or update or delete on public.%1$s for each row execute function public.auditar()', t);
  end loop;
end $$;

revoke execute on function public.conferir_requerimento_pessoal() from public, anon, authenticated;
revoke execute on function public.preparar_recebimento() from public, anon, authenticated;
revoke execute on function public.historico_recebimento() from public, anon, authenticated;
revoke execute on function public.prorrogar_esic(uuid, int, text) from public, anon;
revoke execute on function public.configurar_esic_padrao(uuid) from public, anon;
revoke execute on function public.e_pedido_esic(uuid) from public, anon;
grant execute on function public.esic_estatisticas(uuid, date, date) to anon, authenticated;
