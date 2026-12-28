-- Signatário externo (req. 062a e 139): pessoas com cadastro na Central de Atendimento
-- (requerente, procurador ou outro usuário externo do órgão) assinam documentos e anexos pela
-- Central, em sequência ou ao mesmo tempo que os servidores, com assinatura avançada (conta
-- com 2FA e código do autenticador) ou qualificada ICP-Brasil (certificado A1 no navegador).
--
-- O signatário externo não enxerga o documento pela área restrita: ele recebe só a versão em
-- PDF congelada no momento do pedido (por quem pediu) e as versões assinadas seguintes.

alter table public.solicitacoes_assinatura
  add column externo boolean not null default false;

-- Pedido externo pendente ou concluído do usuário atual no documento.
create function public.signatario_externo(p_documento uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.solicitacoes_assinatura s
    where s.documento_id = p_documento and s.usuario_id = auth.uid() and s.externo
      and s.situacao in ('pendente', 'assinada')
  );
$$;

-- Vez do signatário: interno (membro) ou externo (pedido marcado como externo), sempre com 2FA.
create or replace function public.vez_de_assinar(p_solicitacao uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.solicitacoes_assinatura s
    join public.documentos d on d.id = s.documento_id
    where s.id = p_solicitacao and s.situacao = 'pendente' and s.usuario_id = auth.uid()
      and (public.is_membro(s.orgao_id) or (s.externo and exists (
            select 1 from public.perfis_externos p where p.orgao_id = s.orgao_id and p.usuario_id = auth.uid())))
      and public.sessao_aal2() and d.arquivado_em is null
      and not exists (
        select 1 from public.solicitacoes_assinatura o
        where o.documento_id = s.documento_id and o.anexo_id is not distinct from s.anexo_id
          and o.situacao = 'pendente' and o.ordem < s.ordem
      )
  );
$$;

-- Pedidos: cada item é {usuario_id, funcao, ordem, modalidade, externo}. Externo precisa ter
-- cadastro na Central deste órgão; interno precisa ser membro ativo.
create or replace function public.solicitar_assinaturas(p_documento uuid, p_anexo uuid, p_signatarios jsonb, p_prazo date default null)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_item jsonb;
  v_usuario uuid;
  v_externo boolean;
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
    v_externo := coalesce((v_item ->> 'externo')::boolean, false);
    if v_externo then
      if not exists (select 1 from public.perfis_externos p where p.orgao_id = v_doc.orgao_id and p.usuario_id = v_usuario) then
        raise exception 'signatário externo precisa ter cadastro na Central de Atendimento do órgão' using errcode = '23514';
      end if;
    elsif not exists (select 1 from public.membros m where m.orgao_id = v_doc.orgao_id and m.usuario_id = v_usuario and m.ativo) then
      raise exception 'signatário não é membro ativo do órgão' using errcode = '23514';
    end if;
    insert into public.solicitacoes_assinatura (orgao_id, documento_id, anexo_id, usuario_id, funcao, ordem, modalidade, prazo, externo)
    values (v_doc.orgao_id, v_doc.id, p_anexo, v_usuario, coalesce(nullif(trim(v_item ->> 'funcao'), ''), 'Signatário'),
      coalesce((v_item ->> 'ordem')::int, 1), coalesce(nullif(v_item ->> 'modalidade', ''), 'qualquer'), p_prazo, v_externo)
    on conflict do nothing;
    if found then
      v_total := v_total + 1;
      v_nomes := v_nomes || coalesce(
        case when v_externo then (select p.nome || ' (externo)' from public.perfis_externos p where p.orgao_id = v_doc.orgao_id and p.usuario_id = v_usuario) end,
        (select coalesce(nullif(nome, ''), email) from public.usuarios where id = v_usuario));
      if not v_externo then
        insert into public.documento_acessos (documento_id, usuario_id, orgao_id) values (v_doc.id, v_usuario, v_doc.orgao_id)
        on conflict do nothing;
      end if;
    end if;
  end loop;
  if v_total > 0 then
    perform public.registrar_movimentacao(v_doc.id, 'assinatura',
      'Assinatura solicitada para ' || public.nome_alvo_assinatura(v_doc.id, p_anexo) || ': ' || array_to_string(v_nomes, ', ') || '.');
  end if;
  return v_total;
end;
$$;

-- Nome e CPF de quem assina: cadastro interno ou, para o externo, o cadastro da Central.
create function public.identificacao_signatario(p_orgao uuid, p_externo boolean)
returns table (nome text, cpf text)
language sql stable security definer set search_path = ''
as $$
  select
    coalesce(case when p_externo then (select p.nome from public.perfis_externos p where p.orgao_id = p_orgao and p.usuario_id = auth.uid()) end,
             nullif(u.nome, ''), u.email),
    coalesce(u.cpf, case when p_externo then (select p.documento from public.perfis_externos p
                                              where p.orgao_id = p_orgao and p.usuario_id = auth.uid() and length(p.documento) = 11) end)
  from public.usuarios u where u.id = auth.uid();
$$;

create or replace function public.registrar_assinatura(
  p_solicitacao uuid, p_modalidade text, p_versao uuid, p_sha256 text, p_tamanho bigint,
  p_certificado jsonb, p_cpf text, p_ip text, p_agente text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v public.solicitacoes_assinatura;
  v_versao public.pdf_versoes;
  v_nome text;
  v_cpf text;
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
  select i.nome, i.cpf into v_nome, v_cpf from public.identificacao_signatario(v.orgao_id, v.externo) i;
  if p_modalidade = 'qualificada' and v_cpf is not null and p_cpf is distinct from v_cpf then
    raise exception 'o CPF do certificado não é o do seu cadastro' using errcode = '23514';
  end if;
  insert into public.assinaturas (orgao_id, documento_id, anexo_id, solicitacao_id, usuario_id, nome, cpf, funcao, modalidade,
    versao_id, sha256, tamanho, certificado, ip, agente)
  values (v.orgao_id, v.documento_id, v.anexo_id, v.id, auth.uid(), v_nome,
    coalesce(p_cpf, v_cpf), v.funcao, p_modalidade, p_versao, lower(p_sha256), p_tamanho, p_certificado,
    left(p_ip, 60), left(p_agente, 300))
  returning id into v_id;
  update public.solicitacoes_assinatura set situacao = 'assinada', concluido_em = now(), concluido_por = auth.uid() where id = v.id;
  delete from public.assinatura_preparos where solicitacao_id = v.id;
  perform public.registrar_movimentacao(v.documento_id, 'assinatura',
    v_nome || case when v.externo then ', signatário externo,' else '' end || ' (' || v.funcao || ') assinou '
    || public.nome_alvo_assinatura(v.documento_id, v.anexo_id)
    || case p_modalidade when 'qualificada' then ' com certificado ICP-Brasil.' else ' com assinatura eletrônica avançada.' end);
  return v_id;
end;
$$;

-- Congela a versão base do PDF no momento do pedido externo (quem pede pode ler o documento;
-- o signatário externo não). Só se ainda não houver versão.
create function public.congelar_pdf_base(p_documento uuid, p_anexo uuid, p_caminho text, p_sha256 text, p_tamanho bigint)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documentos;
  v_id uuid;
begin
  select * into v_doc from public.documentos where id = p_documento;
  if v_doc.id is null or not public.pode_editar(v_doc.orgao_id) or not public.pode_ver_documento(v_doc.id) then
    raise exception 'sem permissão para preparar o PDF deste documento' using errcode = '42501';
  end if;
  if p_caminho not like v_doc.orgao_id::text || '/' || v_doc.id::text || '/assinados/%' then
    raise exception 'caminho inválido' using errcode = '23514';
  end if;
  if exists (select 1 from public.pdf_versoes where documento_id = v_doc.id and anexo_id is not distinct from p_anexo) then
    select id into v_id from public.pdf_versoes where documento_id = v_doc.id and anexo_id is not distinct from p_anexo order by versao limit 1;
    return v_id;
  end if;
  insert into public.pdf_versoes (orgao_id, documento_id, anexo_id, versao, caminho, sha256, tamanho, origem)
  values (v_doc.orgao_id, v_doc.id, p_anexo, 1, p_caminho, lower(p_sha256), p_tamanho, 'base')
  returning id into v_id;
  return v_id;
end;
$$;

-- Pedidos de assinatura do usuário externo na Central, com os dados mínimos do documento.
create function public.central_minhas_assinaturas(p_orgao uuid)
returns table (
  id uuid, documento_id uuid, anexo_id uuid, protocolo text, tipo text, assunto text, anexo text, funcao text,
  modalidade text, situacao text, motivo text, prazo date, solicitado_em timestamptz, concluido_em timestamptz,
  na_vez boolean, versao_id uuid, sha256 text
)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.documento_id, s.anexo_id, d.protocolo, t.nome, d.assunto, a.nome_arquivo, s.funcao, s.modalidade, s.situacao,
    s.motivo, s.prazo, s.solicitado_em, s.concluido_em,
    s.situacao = 'pendente' and not exists (
      select 1 from public.solicitacoes_assinatura o
      where o.documento_id = s.documento_id and o.anexo_id is not distinct from s.anexo_id and o.situacao = 'pendente' and o.ordem < s.ordem),
    v.id, v.sha256
  from public.solicitacoes_assinatura s
  join public.documentos d on d.id = s.documento_id
  join public.tipos_documento t on t.id = d.tipo_id
  left join public.anexos a on a.id = s.anexo_id
  left join lateral (
    select x.id, x.sha256 from public.pdf_versoes x
    where x.documento_id = s.documento_id and x.anexo_id is not distinct from s.anexo_id
    order by x.versao desc limit 1
  ) v on true
  where s.orgao_id = p_orgao and s.usuario_id = auth.uid() and s.externo and auth.uid() is not null
  order by (s.situacao = 'pendente') desc, s.solicitado_em desc;
$$;

-- O signatário externo lê as versões do PDF do que lhe foi pedido.
create policy "signatário externo vê as versões" on public.pdf_versoes
  for select to authenticated
  using (exists (
    select 1 from public.solicitacoes_assinatura s
    where s.documento_id = pdf_versoes.documento_id and s.anexo_id is not distinct from pdf_versoes.anexo_id
      and s.usuario_id = auth.uid() and s.externo and s.situacao in ('pendente', 'assinada')
  ));

create policy "protocolo: signatário externo lê as versões assinadas" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'protocolo'
    and exists (
      select 1 from public.pdf_versoes v
      join public.solicitacoes_assinatura s on s.documento_id = v.documento_id and s.anexo_id is not distinct from v.anexo_id
      where v.caminho = name and s.usuario_id = auth.uid() and s.externo and s.situacao in ('pendente', 'assinada')
    )
  );

-- Quem pede assinatura externa grava a versão base do PDF.
create policy "protocolo: quem edita congela a versão base" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'protocolo'
    and (storage.foldername(name))[3] = 'assinados'
    and exists (
      select 1 from public.documentos d
      where d.orgao_id::text = (storage.foldername(name))[1] and d.id::text = (storage.foldername(name))[2]
        and public.pode_editar(d.orgao_id) and public.pode_ver_documento(d.id)
    )
  );

revoke execute on function public.signatario_externo(uuid) from public, anon;
revoke execute on function public.identificacao_signatario(uuid, boolean) from public, anon;
revoke execute on function public.congelar_pdf_base(uuid, uuid, text, text, bigint) from public, anon;
revoke execute on function public.central_minhas_assinaturas(uuid) from public, anon;
grant execute on function public.signatario_externo(uuid) to authenticated;
grant execute on function public.identificacao_signatario(uuid, boolean) to authenticated;
grant execute on function public.congelar_pdf_base(uuid, uuid, text, text, bigint) to authenticated;
grant execute on function public.central_minhas_assinaturas(uuid) to authenticated;
