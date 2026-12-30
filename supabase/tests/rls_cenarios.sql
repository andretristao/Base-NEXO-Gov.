-- Cenários de isolamento entre órgãos, perfis, 2FA (aal2) e auditoria imutável.
-- Cada linha "esperado X" deve bater com o valor impresso; ERROR é esperado onde a ação é proibida.
\set ON_ERROR_STOP 0
insert into auth.users (id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','a@x.br','{"nome":"Ana"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x.br','{}'),
 ('00000000-0000-0000-0000-00000000000c','c@x.br','{}'),
 ('00000000-0000-0000-0000-00000000000d','d@x.br','{}'),
 ('00000000-0000-0000-0000-000000000005','s@x.br','{}');
update public.usuarios set superadmin=true where email='s@x.br';
insert into public.orgaos (id,slug,nome,tipo,uf,municipio) values
 ('10000000-0000-0000-0000-000000000001','pref','Prefeitura','prefeitura','SP','Vila'),
 ('10000000-0000-0000-0000-000000000002','camara','Câmara','camara','SP','Vila'),
 ('10000000-0000-0000-0000-000000000003','inativo','Inativo','camara','SP','Vila');
update public.orgaos set ativo=false where slug='inativo';
insert into public.membros values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','administrador'),
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','editor'),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000c','administrador');
select 'nome do perfil vindo do metadata: ' || nome from public.usuarios where email='a@x.br';

\echo '--- anon'
set role anon; set request.jwt.claims = '';
select 'anon vê orgaos ativos (esperado 2): ' || count(*) from public.orgaos;
select 'anon vê membros (esperado erro ou 0): ' || count(*) from public.membros;
reset role;

\echo '--- A aal1'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
update public.orgaos set nome='X' where slug='pref';
select 'A aal1 alterou? (esperado Prefeitura): ' || nome from public.orgaos where slug='pref';
\echo '--- A aal2'
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.orgaos set nome='Prefeitura de Vila' where slug='pref';
select 'A aal2 alterou (esperado Prefeitura de Vila): ' || nome from public.orgaos where slug='pref';
update public.orgaos set slug='outro' where slug='pref';
update public.orgaos set nome='hack' where slug='camara';
select 'A alterou câmara? (esperado Câmara): ' || nome from public.orgaos where slug='camara';
select 'A vê membros (esperado 2): ' || count(*) from public.membros;
select 'A vê usuarios (esperado 2): ' || count(*) from public.usuarios;
select 'A vê auditoria do órgão (esperado >=1): ' || count(*) from public.auditoria where orgao_id='10000000-0000-0000-0000-000000000001';
select public.adicionar_membro('10000000-0000-0000-0000-000000000001','d@x.br','gestor');
select public.adicionar_membro('10000000-0000-0000-0000-000000000002','d@x.br','gestor');
delete from public.membros where usuario_id='00000000-0000-0000-0000-00000000000a';
select 'A ainda é membro (esperado 1): ' || count(*) from public.membros where usuario_id='00000000-0000-0000-0000-00000000000a';
update public.usuarios set superadmin=true where id=auth.uid();
update public.usuarios set nome='Ana Paula' where id=auth.uid();
insert into public.auditoria(acao) values ('fake');
select public.registrar_evento('10000000-0000-0000-0000-000000000001','login','{"m":"senha+totp"}');
select public.registrar_evento('10000000-0000-0000-0000-000000000002','login',null);
reset role;

\echo '--- B editor aal2'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
update public.orgaos set nome='B' where slug='pref';
insert into public.membros values ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000c','administrador');
select 'B vê membros (esperado 1 = ele mesmo): ' || count(*) from public.membros;
select 'B vê auditoria do órgão (esperado só a dele = 0): ' || count(*) from public.auditoria;
reset role;

\echo '--- C admin câmara'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C vê membros (esperado 1 da câmara): ' || count(*) from public.membros;
select 'C vê auditoria pref (esperado 0): ' || count(*) from public.auditoria where orgao_id='10000000-0000-0000-0000-000000000001';
select 'C vê orgão inativo (esperado 0): ' || count(*) from public.orgaos where slug='inativo';
reset role;

\echo '--- superadmin'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","aal":"aal1"}';
insert into public.orgaos (slug,nome,tipo,uf,municipio) values ('novo','Novo','conselho','SP','Vila');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","aal":"aal2"}';
insert into public.orgaos (slug,nome,tipo,uf,municipio) values ('novo','Novo','conselho','SP','Vila');
update public.orgaos set exigir_2fa=false where slug='novo';
select 'S vê inativo (esperado 1): ' || count(*) from public.orgaos where slug='inativo';
delete from public.orgaos where slug='novo';
reset role;

\echo '--- imutabilidade'
update public.auditoria set acao='x';
delete from public.auditoria;
select tabela, acao, registro_id, orgao_id is not null as tem_orgao from public.auditoria order by id;

-- ===========================================================================
-- Módulo Protocolo: configuração, numeração, tramitação, publicação e sessões
-- (A admin pref · B editor pref · D gestor pref · C admin câmara)
-- ===========================================================================

\echo '--- protocolo: modelo padrão'
select public.configurar_protocolo_padrao('10000000-0000-0000-0000-000000000002');
select 'câmara: tipos (esperado 10): ' || count(*) from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000002';
select 'câmara: fases (esperado 4): ' || count(*) from public.fases_sessao where orgao_id='10000000-0000-0000-0000-000000000002';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select public.configurar_protocolo_padrao('10000000-0000-0000-0000-000000000001');
insert into public.setores (orgao_id,nome,sigla) values ('10000000-0000-0000-0000-000000000001','Invasor','INV');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select public.configurar_protocolo_padrao('10000000-0000-0000-0000-000000000001');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.configurar_protocolo_padrao('10000000-0000-0000-0000-000000000001');
select 'pref: tipos (esperado 4): ' || count(*) from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001';
select public.configurar_protocolo_padrao('10000000-0000-0000-0000-000000000001');
reset role;
set role anon; set request.jwt.claims = '';
select 'anon vê tipos da câmara (esperado 10): ' || count(*) from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000002';
select 'anon vê contadores (esperado erro): ' || count(*) from public.contadores;
reset role;

\echo '--- protocolo: B editor protocola'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
insert into public.documentos (orgao_id,tipo_id,assunto)
  select orgao_id,id,'aal1' from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='OF';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,protocolo,numero,ano,etapa_id)
  select orgao_id,id,'Ofício à Câmara','9999/1',99,1999,null from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='OF';
insert into public.documentos (orgao_id,tipo_id,assunto)
  select orgao_id,id,'Decreto de ponto facultativo' from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='DEC';
insert into public.documentos (orgao_id,tipo_id,assunto)
  select orgao_id,id,'Segundo ofício' from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='OF';
select 'protocolos e números (esperado 000001-1, 000002-1, 000003-2): ' || string_agg(right(d.protocolo,6) || '-' || d.numero, ', ' order by d.protocolo)
  from public.documentos d;
select 'etapa inicial (esperado Criado): ' || e.nome from public.documentos d join public.etapas e on e.id=d.etapa_id where d.assunto='Ofício à Câmara';
select 'tramitação de criação (esperado 3): ' || count(*) from public.tramitacoes;
select id as doc_of from public.documentos where assunto='Ofício à Câmara' \gset
select id as doc_dec from public.documentos where assunto='Decreto de ponto facultativo' \gset
select id as doc_of2 from public.documentos where assunto='Segundo ofício' \gset
select e.id as etapa_analise from public.etapas e join public.fluxos f on f.id=e.fluxo_id where f.orgao_id='10000000-0000-0000-0000-000000000001' and e.nome='Em análise' \gset
select e.id as etapa_publicado from public.etapas e join public.fluxos f on f.id=e.fluxo_id where f.orgao_id='10000000-0000-0000-0000-000000000001' and e.nome='Publicado' \gset
select e.id as etapa_arquivado from public.etapas e join public.fluxos f on f.id=e.fluxo_id where f.orgao_id='10000000-0000-0000-0000-000000000001' and e.nome='Arquivado' \gset
update public.documentos set etapa_id=:'etapa_publicado' where id=:'doc_of';
update public.documentos set assunto='Ofício à Câmara Municipal' where id=:'doc_of';
select public.tramitar_documento(:'doc_dec', :'etapa_analise', null, 'Encaminho para análise');
select public.tramitar_documento(:'doc_dec', :'etapa_publicado', null, 'B tenta publicar');
select 'B moveu o decreto (esperado Em análise): ' || e.nome || ' / ' || coalesce(s.sigla,'-') from public.documentos d join public.etapas e on e.id=d.etapa_id left join public.setores s on s.id=d.setor_id where d.id=:'doc_dec';
update public.tramitacoes set despacho='x';
delete from public.tramitacoes;
insert into public.tramitacoes (orgao_id,documento_id,etapa_nome) values ('10000000-0000-0000-0000-000000000001',:'doc_dec','fake');
delete from public.documentos where id=:'doc_of2';
select 'B não exclui (esperado 3): ' || count(*) from public.documentos;
reset role;

\echo '--- protocolo: D gestor publica'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select public.tramitar_documento(:'doc_dec', :'etapa_publicado', null, 'Publique-se');
select public.tramitar_documento(:'doc_of', :'etapa_publicado', null, 'Expeça-se');
select 'decreto publicado (esperado t): ' || (publicado_em is not null) from public.documentos where id=:'doc_dec';
update public.documentos set assunto='alterado depois de publicado' where id=:'doc_dec';
select public.tramitar_documento(:'doc_dec', :'etapa_analise', null, 'voltar');
select 'histórico do decreto (esperado 3): ' || count(*) from public.tramitacoes where documento_id=:'doc_dec';
reset role;

\echo '--- protocolo: visão pública'
set role anon; set request.jwt.claims = '';
select 'anon vê documentos publicados e públicos (esperado 1 = decreto): ' || count(*) from public.documentos;
select 'anon vê tramitações (esperado 0): ' || count(*) from public.tramitacoes;
reset role;
select protocolo as prot_of from public.documentos where id=:'doc_of' \gset
set role anon; set request.jwt.claims = '';
select 'consulta pública do ofício (esperado Publicado id=nulo movs=2 despacho=false): '
  || (r->>'etapa') || ' id=' || coalesce(r->>'id','nulo') || ' movs=' || jsonb_array_length(r->'movimentacoes')
  || ' despacho=' || (r::text like '%Expeça%')
  from (select public.consultar_protocolo('10000000-0000-0000-0000-000000000001', :'prot_of') r) z;
select 'consulta em outro órgão (esperado nulo): ' || coalesce(public.consultar_protocolo('10000000-0000-0000-0000-000000000002', :'prot_of')::text, 'nulo');
select public.tramitar_documento(:'doc_dec', :'etapa_arquivado', null, 'anon');
reset role;

\echo '--- protocolo: isolamento entre órgãos'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C vê documentos da pref não públicos (esperado 1 = só o decreto): ' || count(*) from public.documentos where orgao_id='10000000-0000-0000-0000-000000000001';
select public.tramitar_documento(:'doc_of2', :'etapa_analise', null, 'C invade');
insert into public.documentos (orgao_id,tipo_id,assunto)
  select '10000000-0000-0000-0000-000000000002',id,'tipo de outro órgão' from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='OF';
reset role;

\echo '--- protocolo: exclusão'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
delete from public.documentos where id=:'doc_dec';
delete from public.documentos where id=:'doc_of2';
select 'A excluiu o não publicado e manteve o publicado (esperado 2): ' || count(*) from public.documentos where orgao_id='10000000-0000-0000-0000-000000000001';
select public.tramitar_documento(:'doc_dec', :'etapa_arquivado', null, 'Arquive-se');
select 'decreto arquivado continua público (esperado t t): ' || (arquivado_em is not null) || ' ' || public.documento_publico(id) from public.documentos where id=:'doc_dec';
reset role;

\echo '--- protocolo: anexos no storage'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto)
  select orgao_id,id,'Ofício com anexo' from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='OF';
select id as doc_anx from public.documentos where assunto='Ofício com anexo' \gset
insert into storage.objects (bucket_id,name) values ('protocolo', '10000000-0000-0000-0000-000000000001/' || :'doc_anx' || '/oficio.pdf');
insert into public.anexos (orgao_id,documento_id,nome_arquivo,caminho) values ('10000000-0000-0000-0000-000000000001',:'doc_anx','oficio.pdf','10000000-0000-0000-0000-000000000001/' || :'doc_anx' || '/oficio.pdf');
insert into storage.objects (bucket_id,name) values ('protocolo', '10000000-0000-0000-0000-000000000001/' || :'doc_dec' || '/depois.pdf');
insert into storage.objects (bucket_id,name) values ('protocolo', '10000000-0000-0000-0000-000000000002/' || :'doc_anx' || '/errado.pdf');
insert into public.anexos (orgao_id,documento_id,nome_arquivo,caminho) values ('10000000-0000-0000-0000-000000000001',:'doc_anx','x.pdf','outra/pasta/x.pdf');
select 'B vê o arquivo (esperado 1): ' || count(*) from storage.objects;
reset role;
set role anon; set request.jwt.claims = '';
select 'anon vê arquivo de documento não publicado (esperado 0): ' || count(*) from storage.objects;
reset role;
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C vê anexos da pref (esperado 0): ' || count(*) from public.anexos;
reset role;

\echo '--- protocolo: sessões'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
insert into public.sessoes (orgao_id,tipo,data_hora,local) values
 ('10000000-0000-0000-0000-000000000002','ordinaria','2026-03-02 19:00-03','Plenário'),
 ('10000000-0000-0000-0000-000000000002','ordinaria','2026-03-09 19:00-03','Plenário'),
 ('10000000-0000-0000-0000-000000000002','extraordinaria','2026-03-10 10:00-03','Plenário');
select 'numeração das sessões (esperado ordinaria 1, ordinaria 2, extraordinaria 1): ' || string_agg(tipo || ' ' || numero, ', ' order by data_hora) from public.sessoes;
select id as sessao1 from public.sessoes where numero=1 and tipo='ordinaria' \gset
update public.sessoes set numero=7 where id=:'sessao1';
insert into public.pauta_itens (orgao_id,sessao_id,fase_id,descricao)
  select '10000000-0000-0000-0000-000000000002',:'sessao1',id,'Leitura de correspondências' from public.fases_sessao where orgao_id='10000000-0000-0000-0000-000000000002' and nome='Expediente';
insert into public.pauta_itens (orgao_id,sessao_id,fase_id,descricao,documento_id)
  select '10000000-0000-0000-0000-000000000002',:'sessao1',f.id,'documento de outro órgão',:'doc_dec' from public.fases_sessao f where f.orgao_id='10000000-0000-0000-0000-000000000002' and f.nome='Ordem do Dia';
reset role;
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.sessoes (orgao_id,tipo,data_hora) values ('10000000-0000-0000-0000-000000000002','solene','2026-04-01 19:00-03');
reset role;
set role anon; set request.jwt.claims = '';
select 'anon vê sessões e pauta da câmara (esperado 3 1): ' || (select count(*) from public.sessoes) || ' ' || (select count(*) from public.pauta_itens);
reset role;

\echo '--- conteúdo: notícias, banners e atalhos'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.noticias (orgao_id, titulo, publicada) values ('10000000-0000-0000-0000-000000000001', 'Publicada', true);
insert into public.noticias (orgao_id, titulo) values ('10000000-0000-0000-0000-000000000001', 'Rascunho');
insert into public.noticias (orgao_id, titulo, publicada, publicado_em) values ('10000000-0000-0000-0000-000000000001', 'Agendada', true, now() + interval '1 day');
insert into public.noticias (orgao_id, titulo, imagem_caminho) values ('10000000-0000-0000-0000-000000000001', 'Sem alt', 'x/y.png');
insert into public.noticias (orgao_id, titulo) values ('10000000-0000-0000-0000-000000000002', 'Na câmara');
select 'B vê as 3 notícias da pref (esperado 3): ' || count(*) from public.noticias;
select 'publicar sem data preenche a data (esperado t): ' || (publicado_em is not null) from public.noticias where titulo='Publicada';
insert into public.banners (orgao_id, titulo) values ('10000000-0000-0000-0000-000000000001', 'No ar');
insert into public.banners (orgao_id, titulo, fim_em) values ('10000000-0000-0000-0000-000000000001', 'Vencido', now() - interval '1 day');
insert into public.banners (orgao_id, titulo, link_url) values ('10000000-0000-0000-0000-000000000001', 'Link perigoso', 'javascript:alert(1)');
insert into public.atalhos (orgao_id, rotulo, url) values ('10000000-0000-0000-0000-000000000001', 'IPTU', '/pref/iptu');
insert into public.atalhos (orgao_id, rotulo, url, ativo) values ('10000000-0000-0000-0000-000000000001', 'Oculto', '/pref/x', false);
insert into storage.objects (bucket_id, name) values ('conteudo', '10000000-0000-0000-0000-000000000001/foto.png');
insert into storage.objects (bucket_id, name) values ('conteudo', '10000000-0000-0000-0000-000000000002/foto.png');
insert into storage.objects (bucket_id, name) values ('conteudo', 'sem-orgao/foto.png');
select 'B enviou só para a pref (esperado 1): ' || count(*) from storage.objects where bucket_id='conteudo';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
update public.noticias set titulo='sem 2FA' where titulo='Rascunho';
select 'B aal1 não altera (esperado 0): ' || count(*) from public.noticias where titulo='sem 2FA';
reset role;

set role anon; set request.jwt.claims = '';
select 'anon vê só a notícia publicada (esperado Publicada): ' || string_agg(titulo, ',') from public.noticias;
select 'anon vê só o banner no ar (esperado No ar): ' || string_agg(titulo, ',') from public.banners;
select 'anon vê só o atalho ativo (esperado IPTU): ' || string_agg(rotulo, ',') from public.atalhos;
insert into public.noticias (orgao_id, titulo) values ('10000000-0000-0000-0000-000000000001', 'anon');
reset role;

set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C vê notícias da pref (esperado 1 = só a publicada): ' || count(*) from public.noticias where orgao_id='10000000-0000-0000-0000-000000000001';
delete from public.noticias where orgao_id='10000000-0000-0000-0000-000000000001';
update public.banners set titulo='hack' where orgao_id='10000000-0000-0000-0000-000000000001';
reset role;
select 'C não apagou nem alterou (esperado 3 2): ' || (select count(*) from public.noticias where orgao_id='10000000-0000-0000-0000-000000000001')
  || ' ' || (select count(*) from public.banners where titulo <> 'hack');
select 'auditoria registrou o conteúdo (esperado >=5): ' || count(*) from public.auditoria where tabela in ('public.noticias', 'public.banners', 'public.atalhos');

-- ===========================================================================
-- Núcleo GED: organograma, lotação, limite, comunicação, sigilo, circular, leitura, modelos
-- (A admin pref · B editor pref · D gestor pref · C admin câmara)
-- ===========================================================================

\echo '--- GED: comunicação institucional'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select public.configurar_comunicacao('10000000-0000-0000-0000-000000000001');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.configurar_comunicacao('10000000-0000-0000-0000-000000000001');
select public.configurar_comunicacao('10000000-0000-0000-0000-000000000001');
select 'pref: tipos após comunicação (esperado 7): ' || count(*) from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001';
select 'MEM sem documentos foi para a comunicação, OF com documentos ficou (esperado Comunicação interna|Administrativo): '
  || (select f.nome from public.tipos_documento t join public.fluxos f on f.id=t.fluxo_id where t.orgao_id='10000000-0000-0000-0000-000000000001' and t.sigla='MEM')
  || '|' || (select f.nome from public.tipos_documento t join public.fluxos f on f.id=t.fluxo_id where t.orgao_id='10000000-0000-0000-0000-000000000001' and t.sigla='OF');
select 'modelos criados (esperado 5): ' || count(*) from public.modelos_documento where orgao_id='10000000-0000-0000-0000-000000000001';

\echo '--- GED: organograma e lotação'
insert into public.setores (orgao_id,nome,sigla) values ('10000000-0000-0000-0000-000000000001','Recursos Humanos','RH');
update public.setores set pai_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='SAD'), ramal='201'
  where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH';
update public.setores set pai_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH')
  where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='SAD';
update public.setores set pai_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000002' limit 1)
  where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH';
select 'RH subordinado à SAD (esperado SAD): ' || p.sigla from public.setores s join public.setores p on p.id=s.pai_id where s.orgao_id='10000000-0000-0000-0000-000000000001' and s.sigla='RH';
update public.membros set setor_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='SAD'), cargo='Assistente'
  where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000b';
update public.membros set setor_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH'), cargo='Chefe de RH'
  where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000d';
update public.membros set setor_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000002' limit 1)
  where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000b';
select 'A vê usuários com lotação (esperado 3 SAD,RH): ' || count(*) || ' ' || string_agg(s.sigla, ',' order by s.sigla desc)
  from public.usuarios_do_orgao('10000000-0000-0000-0000-000000000001') u left join public.setores s on s.id=u.setor_id;
update public.orgaos set limite_usuarios=3 where id='10000000-0000-0000-0000-000000000001';
reset role;

\echo '--- GED: limite de usuários'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","aal":"aal2"}';
update public.orgaos set limite_usuarios=3 where id='10000000-0000-0000-0000-000000000001';
reset role;
select 'limite gravado pela equipe NEXO (esperado 3): ' || limite_usuarios from public.orgaos where id='10000000-0000-0000-0000-000000000001';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.adicionar_membro('10000000-0000-0000-0000-000000000001','c@x.br','consulta');
update public.membros set ativo=false where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000d';
select public.adicionar_membro('10000000-0000-0000-0000-000000000001','c@x.br','consulta');
update public.membros set ativo=true where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000d';
update public.membros set ativo=false where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000c';
update public.membros set ativo=true where orgao_id='10000000-0000-0000-0000-000000000001' and usuario_id='00000000-0000-0000-0000-00000000000d';
select 'ativos na pref (esperado 3): ' || count(*) from public.membros where orgao_id='10000000-0000-0000-0000-000000000001' and ativo;
reset role;

\echo '--- GED: memorando sigiloso'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,texto,nivel_acesso,prazo,prioridade)
  select orgao_id,id,'Apuração preliminar de conduta','Relato confidencial','sigiloso',current_date+5,'urgente'
  from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='MEM'
  returning 'insert ... returning do sigiloso pelo autor (esperado t): ' || (id is not null);
reset role;
select id as doc_sig from public.documentos where assunto='Apuração preliminar de conduta' \gset
select 'sigiloso: etapa, setor do autor e responsável (esperado Em elaboração SAD t): '
  || e.nome || ' ' || s.sigla || ' ' || (d.responsavel_id='00000000-0000-0000-0000-00000000000b')
  from public.documentos d join public.etapas e on e.id=d.etapa_id join public.setores s on s.id=d.setor_id where d.id=:'doc_sig';
select 'auditoria do sigiloso sem assunto (esperado f t): ' || bool_or(dados_depois ? 'assunto') || ' ' || bool_and(detalhes ? 'sigiloso')
  from public.auditoria where registro_id=:'doc_sig';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'admin A não vê o sigiloso (esperado 0 0): ' || (select count(*) from public.documentos where id=:'doc_sig') || ' ' || (select count(*) from public.tramitacoes where documento_id=:'doc_sig');
select public.tramitar_documento(:'doc_sig', (select id from public.etapas where nome='Em tramitação' and orgao_id='10000000-0000-0000-0000-000000000001'));
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","aal":"aal2"}';
select 'equipe NEXO não vê o sigiloso (esperado 0): ' || count(*) from public.documentos where id=:'doc_sig';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D antes de receber (esperado 0): ' || count(*) from public.documentos where id=:'doc_sig';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select public.tramitar_documento(:'doc_sig', (select id from public.etapas where nome='Em tramitação' and orgao_id='10000000-0000-0000-0000-000000000001'),
  (select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH'), 'Para análise', '00000000-0000-0000-0000-00000000000c');
select public.tramitar_documento(:'doc_sig', (select id from public.etapas where nome='Em tramitação' and orgao_id='10000000-0000-0000-0000-000000000001'),
  (select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH'), 'Para análise', '00000000-0000-0000-0000-00000000000d', current_date+3);
select 'B continua vendo como autor (esperado 1): ' || count(*) from public.documentos where id=:'doc_sig';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D recebeu: vê, responsável, prazo, autorizado (esperado 1 t t 1): ' || count(*) || ' '
  || bool_and(responsavel_id='00000000-0000-0000-0000-00000000000d') || ' ' || bool_and(prazo=current_date+3)
  || ' ' || (select count(*) from public.documento_acessos where documento_id=:'doc_sig')
  from public.documentos where id=:'doc_sig';
select public.registrar_leitura(:'doc_sig');
select public.registrar_leitura(:'doc_sig');
select 'leitura registrada uma vez (esperado 1): ' || count(*) from public.leituras where documento_id=:'doc_sig';
insert into public.leituras (documento_id,usuario_id,orgao_id) values (:'doc_sig','00000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-000000000001');
update public.documentos set responsavel_id='00000000-0000-0000-0000-00000000000a' where id=:'doc_sig';
reset role;
set role anon; set request.jwt.claims = '';
select 'consulta pública do sigiloso (esperado nulo): ' || coalesce((select public.consultar_protocolo('10000000-0000-0000-0000-000000000001', protocolo)::text from public.documentos where id=:'doc_sig'), 'nulo');
reset role;

\echo '--- GED: circular com ciência por setor'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto)
  select orgao_id,id,'Recesso de fim de ano' from public.tipos_documento where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='CIRC';
select id as doc_circ from public.documentos where assunto='Recesso de fim de ano' \gset
insert into public.documento_destinos (orgao_id,documento_id,setor_id)
  select '10000000-0000-0000-0000-000000000001', :'doc_circ', id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla in ('RH','PJ');
select id as dest_rh from public.documento_destinos d where documento_id=:'doc_circ' and setor_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='RH') \gset
select id as dest_pj from public.documento_destinos d where documento_id=:'doc_circ' and setor_id=(select id from public.setores where orgao_id='10000000-0000-0000-0000-000000000001' and sigla='PJ') \gset
select public.dar_ciencia(:'dest_rh');
update public.documento_destinos set ciente_em=now() where id=:'dest_pj';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select public.dar_ciencia(:'dest_rh');
-- B alcança o RH subordinado (F1), então a ciência pode ter sido dele
select 'ciência: RH sim, PJ não (esperado t f): ' || (select ciente_em is not null from public.documento_destinos where id=:'dest_rh')
  || ' ' || (select ciente_em is not null from public.documento_destinos where id=:'dest_pj');
reset role;

\echo '--- GED: modelos'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.modelos_documento (orgao_id,nome,texto) values ('10000000-0000-0000-0000-000000000001','editor tenta','x');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
insert into public.modelos_documento (orgao_id,nome,texto) values ('10000000-0000-0000-0000-000000000001','Modelo do RH','Texto');
select 'modelos da pref (esperado 6): ' || count(*) from public.modelos_documento;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C vê modelos e usuários da pref (esperado 0 0): ' || (select count(*) from public.modelos_documento where orgao_id='10000000-0000-0000-0000-000000000001')
  || ' ' || (select count(*) from public.usuarios_do_orgao('10000000-0000-0000-0000-000000000001'));
reset role;

-- ===========================================================================
-- F1 Plataforma geral: acesso por setor, auditor, identidade, calendário, prazos,
-- rascunhos, etiquetas e busca (A admin · B editor SAD · D gestor RH · E auditor)
-- ===========================================================================
\set P '10000000-0000-0000-0000-000000000001'
reset role; set request.jwt.claims = '';
insert into auth.users (id,email,raw_user_meta_data) values ('00000000-0000-0000-0000-00000000000e','e@x.br','{"nome":"Eva"}');
update public.orgaos set limite_usuarios=null where id=:'P';
insert into public.membros (orgao_id,usuario_id,papel) values (:'P','00000000-0000-0000-0000-00000000000e','auditor');
select id as s_sad from public.setores where orgao_id=:'P' and sigla='SAD' \gset
select id as s_rh from public.setores where orgao_id=:'P' and sigla='RH' \gset
select id as s_pj from public.setores where orgao_id=:'P' and sigla='PJ' \gset
select id as e_tram from public.etapas where nome='Em tramitação' and orgao_id=:'P' \gset

\echo '--- F1: acesso por setor'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.membros set acesso_total=false where orgao_id=:'P' and usuario_id='00000000-0000-0000-0000-00000000000b';
insert into public.documentos (orgao_id,tipo_id,assunto,nivel_acesso)
  select orgao_id,id,'Contrato de limpeza','restrito' from public.tipos_documento where orgao_id=:'P' and sigla='MEM';
select id as doc_pj from public.documentos where assunto='Contrato de limpeza' \gset
select public.tramitar_documento(:'doc_pj', :'e_tram', :'s_pj', 'Para o jurídico');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'B (só SAD) vê doc do PJ (esperado 0): ' || count(*) from public.documentos where id=:'doc_pj';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.membro_setores (orgao_id,usuario_id,setor_id) values (:'P','00000000-0000-0000-0000-00000000000b',:'s_pj');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'B com PJ secundário vê (esperado 1): ' || count(*) from public.documentos where id=:'doc_pj';
select public.tramitar_documento(:'doc_pj', :'e_tram', :'s_sad', 'Devolvo à SAD');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
delete from public.membro_setores where usuario_id='00000000-0000-0000-0000-00000000000b' and setor_id=:'s_pj';
select public.tramitar_documento(:'doc_pj', :'e_tram', :'s_rh', 'Ao RH');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'B vê porque o doc passou pela SAD (esperado 1): ' || count(*) from public.documentos where id=:'doc_pj';
select public.tramitar_documento(:'doc_pj', :'e_tram', :'s_pj', 'B tenta mover doc que está no RH');
select 'doc continua no RH (esperado RH): ' || s.sigla from public.documentos d join public.setores s on s.id=d.setor_id where d.id=:'doc_pj';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D gestor do RH (acesso total) movimenta (esperado ok)'; select public.tramitar_documento(:'doc_pj', :'e_tram', :'s_pj', 'RH devolve ao PJ');
select 'histórico guarda setor de quem movimentou (esperado Recursos Humanos (RH)): ' || setor_usuario_nome
  from public.tramitacoes where documento_id=:'doc_pj' order by id desc limit 1;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.membros set acesso_total=false where orgao_id=:'P' and usuario_id='00000000-0000-0000-0000-00000000000d';
update public.setores set responsavel_id='00000000-0000-0000-0000-00000000000b' where id=:'s_sad';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'B responsável pela SAD alcança o RH subordinado (esperado t): ' || (:'s_rh'::uuid in (select public.meus_setores(:'P')));
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D (só RH) não alcança a SAD (esperado f): ' || (:'s_sad'::uuid in (select public.meus_setores(:'P')));
reset role;

\echo '--- F1: auditor'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000e","aal":"aal2"}';
select 'auditor vê doc restrito e auditoria, não vê sigiloso (esperado 1 t 0): ' || (select count(*) from public.documentos where id=:'doc_pj')
  || ' ' || ((select count(*) from public.auditoria where orgao_id=:'P') > 10)
  || ' ' || (select count(*) from public.documentos where id=:'doc_sig');
insert into public.documentos (orgao_id,tipo_id,assunto) select orgao_id,id,'auditor tenta' from public.tipos_documento where orgao_id=:'P' and sigla='MEM';
reset role;

\echo '--- F1: identidade'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select public.retificar_identidade(:'P','00000000-0000-0000-0000-00000000000b','Bruno','52998224725','correção');
update public.usuarios set afastado_de=current_date, afastado_ate=current_date+10, afastamento_motivo='Férias' where id=auth.uid();
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.retificar_identidade(:'P','00000000-0000-0000-0000-00000000000b','Bruno Souza','11111111111','certidão');
select public.retificar_identidade(:'P','00000000-0000-0000-0000-00000000000b','Bruno Souza','529.982.247-25','');
select public.retificar_identidade(:'P','00000000-0000-0000-0000-00000000000b','Bruno Souza','529.982.247-25','Certidão de casamento');
select 'A vê CPF completo; afastamento de B aparece (esperado 52998224725 t): ' || cpf || ' ' || (afastado_ate is not null)
  from public.usuarios_do_orgao(:'P') where usuario_id='00000000-0000-0000-0000-00000000000b';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D vê CPF mascarado (esperado ***.982.247-**): ' || cpf from public.usuarios_do_orgao(:'P') where usuario_id='00000000-0000-0000-0000-00000000000b';
reset role;
select 'retificação auditada com justificativa (esperado 1 Certidão de casamento): ' || count(*) || ' ' || max(detalhes->>'justificativa')
  from public.auditoria where acao='retificacao_identidade';

\echo '--- F1: calendário e prazos'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select public.carregar_feriados_nacionais(:'P', 2026);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'feriados 2026 carregados (esperado 17): ' || public.carregar_feriados_nacionais(:'P', 2026);
select 'Páscoa 2026 -> Paixão em 03/04 (esperado 2026-04-03): ' || data from public.feriados where orgao_id=:'P' and descricao='Paixão de Cristo';
select '3 dias úteis após 23/12/2026 (esperado 2026-12-30): ' || public.calcular_prazo(:'P', '2026-12-23', 3, true);
select '1 dia corrido após 23/12/2026 prorroga (esperado 2026-12-28): ' || public.calcular_prazo(:'P', '2026-12-23', 1, false);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documento_prazos (orgao_id,documento_id,descricao,vence_em) values (:'P',:'doc_pj','Juntar certidões','2027-01-10');
insert into public.documento_prazos (orgao_id,documento_id,descricao,vence_em) values (:'P',:'doc_pj','Emitir parecer','2027-01-15');
select id as prazo1 from public.documento_prazos where descricao='Juntar certidões' \gset
update public.documento_prazos set vence_em='2027-01-20' where id=:'prazo1';
update public.documento_prazos set vence_em='2027-01-20', justificativa='Pedido do interessado' where id=:'prazo1';
select public.concluir_prazo(:'prazo1');
update public.documento_prazos set concluido_em=null where id=:'prazo1';
select 'prazos: 2, um concluído por B com data nova (esperado 2 1 2027-01-20): ' || count(*) || ' '
  || count(*) filter (where concluido_por='00000000-0000-0000-0000-00000000000b') || ' '
  || max(vence_em) filter (where concluido_em is not null)
  from public.documento_prazos where documento_id=:'doc_pj';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C (câmara) vê prazos da pref (esperado 0): ' || count(*) from public.documento_prazos;
reset role;

\echo '--- F1: rascunhos'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select (public.salvar_rascunho(:'P', null, null, null, 'Ofício ao TCE', '{"texto":"v1"}')->>'id') as rasc \gset
select 'B salva v2 (esperado 2): ' || (public.salvar_rascunho(:'P', :'rasc', 1, null, 'Ofício ao TCE', '{"texto":"v2"}')->>'versao');
select 'versão antiga dá conflito (esperado versao): ' || (public.salvar_rascunho(:'P', :'rasc', 1, null, 'x', '{"texto":"velho"}')->>'conflito');
\echo '(esperado erro: rascunho só pela função salvar_rascunho)'
insert into public.rascunhos (orgao_id, titulo) values (:'P', 'direto');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D não vê rascunho de B (esperado 0): ' || count(*) from public.rascunhos where id=:'rasc';
reset role;
update public.rascunhos set compartilhado=true where id=:'rasc';
update public.membros set setor_id=:'s_sad' where orgao_id=:'P' and usuario_id='00000000-0000-0000-0000-00000000000d';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D no setor vê o compartilhado mas está travado por B (esperado 1 false): ' || (select count(*) from public.rascunhos where id=:'rasc')
  || ' ' || (public.travar_rascunho(:'rasc')->>'livre');
reset role;
update public.membros set setor_id=:'s_rh' where orgao_id=:'P' and usuario_id='00000000-0000-0000-0000-00000000000d';

\echo '--- F1: etiquetas e busca'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
\echo '(esperado erro: editor não cria etiqueta)'
insert into public.etiquetas (orgao_id,nome,cor) values (:'P','Urgente TCE','#b00020');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.etiquetas (orgao_id,nome,cor) values (:'P','Licitação','#1f4e79');
select id as etq from public.etiquetas where nome='Licitação' \gset
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documento_etiquetas (orgao_id,documento_id,etiqueta_id) values (:'P',:'doc_pj',:'etq');
select 'busca por termo, etiqueta e setor participante (esperado 1 1 1): '
  || (select count(*) from public.buscar_documentos(:'P', p_termo => 'limpeza'))
  || ' ' || (select count(*) from public.buscar_documentos(:'P', p_etiqueta => :'etq'))
  || ' ' || (select count(*) from public.buscar_documentos(:'P', p_setor => :'s_rh', p_termo => 'contrato'));
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'C não encontra docs da pref (esperado 0): ' || count(*) from public.buscar_documentos(:'P', p_termo => 'limpeza');
reset role;

-- ===========================================================================
-- F2 Documentos administrativos (A admin · B editor SAD · D gestor RH · E auditor)
-- ===========================================================================
reset role; set request.jwt.claims = '';
update public.setores set responsavel_id=null where id=:'s_sad';
select id as t_mem from public.tipos_documento where orgao_id=:'P' and sigla='MEM' \gset
select id as t_circ from public.tipos_documento where orgao_id=:'P' and sigla='CIRC' \gset
select e.id as e_arq from public.etapas e join public.tipos_documento t on t.fluxo_id=e.fluxo_id where t.id=:'t_mem' and e.natureza='arquivamento' limit 1 \gset

\echo '--- F2: vários setores com conclusão individual'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,nivel_acesso) values (:'P',:'t_mem','Levantamento de bens','restrito');
select id as doc_mult, codigo_verificador as cod_mult from public.documentos where assunto='Levantamento de bens' \gset
select 'setor remetente e código (esperado SAD 14): ' || s.sigla || ' ' || length(d.codigo_verificador)
  from public.documentos d join public.setores s on s.id=d.setor_origem_id where d.id=:'doc_mult';
select 'encaminha a RH e PJ (esperado 2): ' || public.encaminhar_setores(:'doc_mult', array[:'s_rh',:'s_pj']::uuid[], 'Levantar bens do setor');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D (RH) vê o doc encaminhado (esperado 1): ' || count(*) from public.documentos where id=:'doc_mult';
select 'D despacha no RH: ' || (public.movimentar_no_setor(:'doc_mult', :'s_rh', 'despacho', 'Em levantamento') is not null);
\echo '(esperado erro: D não age pelo PJ)'
select public.movimentar_no_setor(:'doc_mult', :'s_pj', 'despacho', 'Tentativa');
select 'movimentações numeradas (esperado 1 tramitacao, 2 encaminhamento, 3 encaminhamento, 4 despacho): '
  || string_agg(numero || ' ' || tipo, ', ' order by numero) from public.tramitacoes where documento_id=:'doc_mult';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
\echo '(esperado erro: arquivar com setores pendentes)'
select public.tramitar_documento(:'doc_mult', :'e_arq', null, 'Arquivar');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select public.movimentar_no_setor(:'doc_mult', :'s_rh', 'resposta', 'Lista enviada', true);
select 'situação por setor (esperado PJ pendente, RH concluído, SAD em andamento): '
  || string_agg(sigla || ' ' || situacao, ', ' order by sigla) from public.setores_envolvidos(:'doc_mult');
reset role;
select 'autenticidade pública de restrito sem assunto (esperado Memorando t): '
  || (public.verificar_autenticidade(lower(replace(:'cod_mult','-',' '))) ->> 'tipo') || ' '
  || ((public.verificar_autenticidade(:'cod_mult') ->> 'assunto') is null);
select 'código inexistente (esperado t): ' || (public.verificar_autenticidade('AAAA-BBBB-CCCC') is null);

\echo '--- F2: comunicação privada'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,privado,nivel_acesso) values (:'P',:'t_mem','Assunto pessoal','t','publico');
select id as doc_priv from public.documentos where assunto='Assunto pessoal' \gset
insert into public.documento_acessos (documento_id,usuario_id,orgao_id) values (:'doc_priv','00000000-0000-0000-0000-00000000000d',:'P');
select 'privado vira sigiloso (esperado sigiloso): ' || nivel_acesso from public.documentos where id=:'doc_priv';
\echo '(esperado erro: incluir terceiro no privado)'
insert into public.documento_acessos (documento_id,usuario_id,orgao_id) values (:'doc_priv','00000000-0000-0000-0000-00000000000e',:'P');
\echo '(esperado erro: mudar o nível do privado)'
update public.documentos set nivel_acesso='restrito' where id=:'doc_priv';
\echo '(esperado erro: encaminhar privado)'
select public.encaminhar_setores(:'doc_priv', array[:'s_rh']::uuid[]);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'admin não vê o privado (esperado 0): ' || count(*) from public.documentos where id=:'doc_priv';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'destinatário vê (esperado 1): ' || count(*) from public.documentos where id=:'doc_priv';

\echo '--- F2: numeração, emissores e roteamento'
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.tipos_documento set numeracao='manual' where id=:'t_mem';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,numero) values (:'P',:'t_mem','Numerado à mão',77);
select 'numeração manual (esperado 77): ' || numero from public.documentos where assunto='Numerado à mão';
\echo '(esperado erro: número manual repetido)'
insert into public.documentos (orgao_id,tipo_id,assunto,numero) values (:'P',:'t_mem','Repetido',77);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.tipos_documento set numeracao='geral', setores_emissores=array[:'s_pj']::uuid[] where id=:'t_mem';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
\echo '(esperado erro: SAD não emite memorando)'
insert into public.documentos (orgao_id,tipo_id,assunto) values (:'P',:'t_mem','Sem autorização');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.tipos_documento set setores_emissores=null where id=:'t_mem';
insert into public.assuntos (orgao_id,nome,setor_id) values (:'P','Licitações e contratos',:'s_pj');
select id as ass_lic from public.assuntos where nome='Licitações e contratos' \gset
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Pregão de papel',:'ass_lic');
reset role;
select 'assunto roteia ao setor (esperado PJ): ' || coalesce(s.sigla, '(etapa já define setor)')
  from public.documentos d left join public.setores s on s.id=d.setor_id where d.assunto='Pregão de papel';
update public.tipos_documento set numeracao='tipo' where id=:'t_mem';

\echo '--- F2: circular informativa e respostas'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,informativa) values (:'P',:'t_circ','Horário de fim de ano','t');
select id as circ_info from public.documentos where assunto='Horário de fim de ano' \gset
insert into public.documento_destinos (orgao_id,documento_id,setor_id) values (:'P',:'circ_info',:'s_rh');
\echo '(esperado erro: responder circular informativa)'
insert into public.documento_respostas (orgao_id,documento_id,texto) values (:'P',:'circ_info','Ciente, mas...');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select public.dar_ciencia(id) from public.documento_destinos where documento_id=:'circ_info';
select 'ciência conclui a informativa (esperado concluído): ' || situacao from public.setores_envolvidos(:'circ_info') where sigla='RH';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto) values (:'P',:'t_circ','Inventário anual');
select id as circ from public.documentos where assunto='Inventário anual' \gset
insert into public.documento_destinos (orgao_id,documento_id,setor_id) values (:'P',:'circ',:'s_rh');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
insert into public.documento_respostas (orgao_id,documento_id,texto,restrita) values (:'P',:'circ','Itens com defeito: 3','t');
insert into public.documento_respostas (orgao_id,documento_id,texto) values (:'P',:'circ','RH concluiu o inventário');
select 'autor vê as duas (esperado 2): ' || count(*) from public.documento_respostas where documento_id=:'circ';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'setor remetente vê as duas (esperado 2): ' || count(*) from public.documento_respostas where documento_id=:'circ';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.membros set acesso_total=true where orgao_id=:'P' and usuario_id='00000000-0000-0000-0000-00000000000c';
select 'admin fora do setor remetente vê só a aberta (esperado 1): ' || count(*) from public.documento_respostas where documento_id=:'circ';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select public.arquivar_no_setor(id) from public.documento_destinos where documento_id=:'circ';
select 'arquivada na caixa do RH (esperado arquivado no setor): ' || situacao from public.setores_envolvidos(:'circ') where sigla='RH';
insert into public.documento_silenciados (documento_id,orgao_id) values (:'circ',:'P');
select 'silenciou (esperado 1): ' || count(*) from public.documento_silenciados where documento_id=:'circ';
reset role;

-- ===========================================================================
\echo '--- F3a: Carta de Serviços e Central de Atendimento'
reset role; set request.jwt.claims = '';
insert into auth.users (id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000f1','cidadao@x.br','{"nome":"Carlos Cidadão"}'),
 ('00000000-0000-0000-0000-0000000000f2','outro@x.br','{}');
select public.configurar_carta_padrao(:'P');
select id as t_req from public.tipos_documento where orgao_id=:'P' and sigla='REQX' \gset
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.orgaos set setor_distribuicao_id=:'s_sad', central_limite_hora=3 where id=:'P';
\echo '(esperado erro: serviço digital sem tipo)'
insert into public.servicos (orgao_id,nome) values (:'P','Sem tipo');
insert into public.servicos (orgao_id,nome,tipo_id,prazo_dias,etapas,categoria_id)
  select :'P','Certidão de tempo de contribuição',:'t_req',15,'{Análise,Emissão}',id from public.carta_categorias where orgao_id=:'P' and nome like 'Certidões%';
insert into public.servicos (orgao_id,nome,tipo_id,setor_id) values (:'P','Revisão de benefício',:'t_req',:'s_rh');
insert into public.servicos (orgao_id,nome,forma,atendimento_presencial) values (:'P','Prova de vida','presencial','Sede, 8h às 13h');
\echo '(esperado erro: suspender sem motivo)'
update public.servicos set situacao='suspenso' where nome='Revisão de benefício';
select id as sv_cert from public.servicos where nome='Certidão de tempo de contribuição' \gset
select id as sv_rev from public.servicos where nome='Revisão de benefício' \gset
select id as sv_pres from public.servicos where nome='Prova de vida' \gset
set role anon; set request.jwt.claims = '';
select 'anon vê a Carta (esperado 3): ' || count(*) from public.servicos where orgao_id=:'P';
select 'anon vê categorias (esperado 6): ' || count(*) from public.carta_categorias where orgao_id=:'P';
\echo '(esperado erro: anon não abre protocolo)'
select public.central_abrir_protocolo(:'sv_cert','Preciso da certidão');

set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: abrir sem cadastro)'
select public.central_abrir_protocolo(:'sv_cert','Preciso da certidão');
\echo '(esperado erro: CPF inválido)'
insert into public.perfis_externos (orgao_id,usuario_id,nome,documento,email) values (:'P','00000000-0000-0000-0000-0000000000f1','Carlos','12345678900','cidadao@x.br');
insert into public.perfis_externos (orgao_id,usuario_id,nome,documento,email) values (:'P','00000000-0000-0000-0000-0000000000f1','Carlos Cidadão','52998224725','cidadao@x.br');
\echo '(esperado erro: cadastro em nome de outro)'
insert into public.perfis_externos (orgao_id,usuario_id,nome,documento,email) values (:'P','00000000-0000-0000-0000-0000000000f2','Falso','11144477735','outro@x.br');
\echo '(esperado erro: serviço presencial)'
select public.central_abrir_protocolo(:'sv_pres','Quero agendar');
select (public.central_abrir_protocolo(:'sv_cert','Preciso da certidão de tempo de contribuição.')->>'id') as prot_ext \gset
select 'comprovante tem setor de distribuição (esperado SAD): ' || (public.central_comprovante(:'prot_ext')->>'setor') ;
select 'comprovante tem prazo (esperado sim): ' || case when public.central_comprovante(:'prot_ext')->>'vence_em' is not null then 'sim' else 'não' end;
select (public.central_abrir_protocolo(:'sv_rev','Revisão da minha aposentadoria')->>'setor') as setor_rev \gset
select 'serviço roteia ao setor dele (esperado Recursos Humanos): ' || :'setor_rev';
select 'requerente não vê documentos pela tabela (esperado 0): ' || count(*) from public.documentos where id=:'prot_ext';
select 'meus protocolos (esperado 2): ' || count(*) from public.central_meus_protocolos(:'P');
select public.central_interagir(:'prot_ext','Segue documento complementar') as int1 \gset
select 'anexo registrado (esperado 1): ' || public.central_registrar_anexos(:'prot_ext', :'int1', jsonb_build_array(jsonb_build_object('nome','rg.pdf','caminho',:'P'||'/'||:'prot_ext'||'/central/1-rg.pdf','tipo','application/pdf','tamanho',100)));
\echo '(esperado erro: anexo fora do protocolo)'
select public.central_registrar_anexos(:'prot_ext', null, jsonb_build_array(jsonb_build_object('nome','x','caminho',:'P'||'/outro/central/x')));
\echo '(esperado erro: limite antiabuso)'
select public.central_abrir_protocolo(:'sv_cert','Terceiro pedido');
select public.central_abrir_protocolo(:'sv_cert','Quarto pedido');
\echo '(esperado erro: avaliar antes de concluir)'
select public.central_avaliar(:'prot_ext', 5);
select 'requerente vê o próprio anexo (esperado 1): ' || count(*) from public.anexos where documento_id=:'prot_ext';

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
select 'outro usuário não vê o protocolo (esperado vazio): ' || coalesce(public.central_protocolo(:'prot_ext')::text, 'vazio');
\echo '(esperado erro: outro usuário interage)'
select public.central_interagir(:'prot_ext','Intromissão');
select 'outro usuário não vê o comprovante (esperado vazio): ' || coalesce(public.central_comprovante(:'prot_ext')::text, 'vazio');

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'equipe vê o protocolo externo (esperado central): ' || forma_abertura from public.documentos where id=:'prot_ext';
select 'interessado vem do cadastro (esperado Carlos Cidadão): ' || interessado from public.documentos where id=:'prot_ext';
select public.responder_requerente(:'prot_ext','Recebemos. A certidão será emitida em até 15 dias.') as resp1 \gset
\echo '(esperado erro: trocar o requerente)'
update public.documentos set requerente_id=null where id=:'prot_ext';
select 'equipe vê as interações (esperado 2): ' || count(*) from public.documento_interacoes where documento_id=:'prot_ext';
\echo '(esperado erro: equipe edita interação)'
update public.documento_interacoes set texto='x' where documento_id=:'prot_ext';
select id as cid_perfil from public.perfis_externos where usuario_id='00000000-0000-0000-0000-0000000000f1' \gset
insert into public.documentos (orgao_id,tipo_id,assunto,perfil_externo_id) values (:'P',:'t_req','Atendimento no balcão',:'cid_perfil');
select 'atendente abre em nome do requerente (esperado atendente): ' || forma_abertura || ' ' || nivel_acesso from public.documentos where assunto='Atendimento no balcão';

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select 'meus protocolos inclui o do balcão (esperado 4): ' || count(*) from public.central_meus_protocolos(:'P');
select 'resposta nova (esperado 1): ' || respostas_novas from public.central_meus_protocolos(:'P') where id=:'prot_ext';
select 'detalhe com interações (esperado 2): ' || jsonb_array_length(public.central_protocolo(:'prot_ext')->'interacoes');
select 'lida após abrir (esperado 0): ' || respostas_novas from public.central_meus_protocolos(:'P') where id=:'prot_ext';
reset role;
select protocolo as prot_ext_num, codigo_verificador as cod_ext from public.documentos where id=:'prot_ext' \gset
set role anon; set request.jwt.claims = '';
select 'consulta por código não mostra assunto (esperado sem assunto): ' || coalesce(public.consultar_protocolo_codigo(:'P', :'cod_ext')->>'assunto', 'sem assunto');
reset role;
-- concluir o protocolo para avaliar
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.tramitar_documento(:'prot_ext', (select e.id from public.etapas e join public.tipos_documento t on t.fluxo_id=e.fluxo_id where t.id=:'t_req' and e.natureza='arquivamento' limit 1), null, 'Certidão emitida');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: mensagem em protocolo concluído)'
select public.central_interagir(:'prot_ext','Mais uma coisa');
select public.central_avaliar(:'prot_ext', 5, 'Rápido e claro');
\echo '(esperado erro: avaliar duas vezes)'
select public.central_avaliar(:'prot_ext', 1);
select 'avaliação gravada (esperado 5): ' || (public.central_protocolo(:'prot_ext')->'avaliacao'->>'nota');
reset role;

-- ===========================================================================
\echo '--- F3b: assunto com prazo e anexos exigidos, encerramento, troca de assunto, procuradores'
reset role; set request.jwt.claims = '';
insert into auth.users (id,email,raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000f3','procurador@x.br','{"nome":"Paulo Procurador"}');
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.assuntos (orgao_id,nome,setor_id,prazo_dias,prazo_uteis) values (:'P','Isenção de contribuição',:'s_rh',10,true);
select id as ass_isen from public.assuntos where nome='Isenção de contribuição' \gset
insert into public.assunto_anexos (orgao_id,assunto_id,nome,obrigatorio,extensoes) values (:'P',:'ass_isen','Laudo médico',true,'{.PDF, jpg}');
select 'extensões normalizadas (esperado {pdf,jpg} ou {jpg,pdf}): ' || extensoes::text from public.assunto_anexos where assunto_id=:'ass_isen';
select id as exig from public.assunto_anexos where assunto_id=:'ass_isen' \gset
insert into public.servicos (orgao_id,nome,tipo_id,assunto_id) values (:'P','Isenção',:'t_req',:'ass_isen');
select id as sv_isen from public.servicos where nome='Isenção' \gset
set role anon; set request.jwt.claims = '';
select 'anon vê documentos exigidos (esperado 1): ' || count(*) from public.assunto_anexos where assunto_id=:'ass_isen';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
update public.orgaos set central_limite_hora=50 where id=:'P';
reset role; update public.orgaos set central_limite_hora=50 where id=:'P';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select (public.central_abrir_protocolo(:'sv_isen','Peço isenção por doença grave')->>'id') as prot_isen \gset
select 'prazo do assunto, setor do assunto (esperado sim Recursos Humanos): ' || case when c->>'vence_em' is not null then 'sim' else 'não' end || ' ' || (c->>'setor') from (select public.central_comprovante(:'prot_isen') c) z;
\echo '(esperado erro: extensão não aceita)'
select public.central_registrar_anexos(:'prot_isen', null, jsonb_build_array(jsonb_build_object('nome','laudo.docx','caminho',:'P'||'/'||:'prot_isen'||'/central/1-laudo.docx','exigencia',:'exig')));
select 'laudo em pdf aceito (esperado 1): ' || public.central_registrar_anexos(:'prot_isen', null, jsonb_build_array(jsonb_build_object('nome','laudo.PDF','caminho',:'P'||'/'||:'prot_isen'||'/central/2-laudo.pdf','exigencia',:'exig')));

-- procurador
reset role;
insert into public.perfis_externos (orgao_id,usuario_id,nome,documento,email) values (:'P','00000000-0000-0000-0000-0000000000f3','Paulo Procurador','11144477735','procurador@x.br');
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
select 'procurador ainda não vê (esperado vazio): ' || coalesce(public.central_protocolo(:'prot_isen')::text, 'vazio');
reset role;
select id as perf_carlos from public.perfis_externos where usuario_id='00000000-0000-0000-0000-0000000000f1' \gset
select id as perf_paulo from public.perfis_externos where usuario_id='00000000-0000-0000-0000-0000000000f3' \gset
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
\echo '(esperado erro: procurador se autoriza sozinho)'
insert into public.representacoes (orgao_id,representado_id,representante_id,origem) values (:'P', :'perf_carlos', :'perf_paulo', 'central');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: CPF sem cadastro)'
select public.central_autorizar_representante(:'P','98765432100','procurador');
select public.central_autorizar_representante(:'P','111.444.777-35','procurador', null, 'Requerer e acompanhar benefícios') as rep1 \gset
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
select 'procurador vê os protocolos do representado (esperado >=2): ' || count(*) from public.central_protocolos_representados(:'P');
select 'procurador vê o detalhe sem lista de representantes (esperado procurador 0): ' || (c->>'papel') || ' ' || jsonb_array_length(c->'representantes') from (select public.central_protocolo(:'prot_isen') c) z;
select public.central_interagir(:'prot_isen','Junto procuração e laudo complementar') as int_proc \gset
reset role;
select 'mensagem identifica o procurador (esperado sim): ' || case when autor_nome like 'Paulo Procurador (procurador de Carlos%' then 'sim' else autor_nome end from public.documento_interacoes where id=:'int_proc';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
\echo '(esperado erro: procurador avalia)'
select public.central_avaliar(:'prot_isen', 5);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select 'titular vê o representante (esperado 1): ' || jsonb_array_length(public.central_protocolo(:'prot_isen')->'representantes');
select public.revogar_representacao(:'rep1', 'Não preciso mais');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
select 'revogado não vê mais (esperado vazio 0): ' || coalesce(public.central_protocolo(:'prot_isen')::text, 'vazio') || ' ' || (select count(*) from public.central_protocolos_representados(:'P'));
\echo '(esperado erro: revogado interage)'
select public.central_interagir(:'prot_isen','Ainda estou aqui');
-- interessado só acompanha
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select public.central_autorizar_representante(:'P','11144477735','interessado', :'prot_isen') as rep2 \gset
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
select 'interessado acompanha sem interagir (esperado interessado false): ' || (c->>'papel') || ' ' || (c->>'pode_interagir') from (select public.central_protocolo(:'prot_isen') c) z;
\echo '(esperado erro: interessado interage)'
select public.central_interagir(:'prot_isen','Opinião');

-- equipe: troca de assunto e encerramento
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
\echo '(esperado erro: trocar assunto sem justificativa pelo update)'
update public.documentos set assunto_id=:'ass_lic' where id=:'prot_isen';
\echo '(esperado erro: justificativa curta)'
select public.alterar_assunto(:'prot_isen', :'ass_lic', 'x');
select public.alterar_assunto(:'prot_isen', :'ass_lic', 'Pedido classificado errado na abertura');
select 'troca registrada no histórico (esperado 1): ' || count(*) from public.tramitacoes where documento_id=:'prot_isen' and tipo='troca_assunto' and despacho like '%Isenção de contribuição%Licitações%';
select 'prazo entrou no histórico (esperado >=1): ' || count(*) from public.tramitacoes where documento_id=:'prot_isen' and tipo='prazo';
\echo '(esperado erro: encerrar pelo update direto)'
update public.documentos set encerrado_em=now() where id=:'prot_isen';
select public.encerrar_protocolo(:'prot_isen', true, 'Requerente desistiu por escrito');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: mensagem em protocolo encerrado)'
select public.central_interagir(:'prot_isen','Quero continuar');
select 'requerente vê encerrado e pode avaliar (esperado false): ' || (public.central_protocolo(:'prot_isen')->>'aberto');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.encerrar_protocolo(:'prot_isen', false, 'Requerente apresentou novo laudo');
select 'reaberto (esperado true): ' || public.protocolo_aberto(:'prot_isen');
select 'encerramento e reabertura no histórico (esperado 2): ' || count(*) from public.tramitacoes where documento_id=:'prot_isen' and tipo in ('encerramento','reabertura');
\echo '(esperado erro: equipe registra representação sem comprovante)'
insert into public.representacoes (orgao_id,representado_id,representante_id,origem)
  select :'P', a.id, b.id, 'atendente' from public.perfis_externos a, public.perfis_externos b where a.documento='52998224725' and b.documento='11144477735' and a.orgao_id=:'P' and b.orgao_id=:'P';
insert into public.representacoes (orgao_id,representado_id,representante_id,origem,comprovante,papel)
  select :'P', a.id, b.id, 'atendente', 'Procuração pública, Cartório do 1º Ofício, livro 12, fl. 30', 'representante_legal'
  from public.perfis_externos a, public.perfis_externos b where a.documento='52998224725' and b.documento='11144477735' and a.orgao_id=:'P' and b.orgao_id=:'P';
select 'equipe vê as representações (esperado 3): ' || count(*) from public.representacoes where orgao_id=:'P';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select 'titular lista as que concedeu (esperado >=1, só concedida): ' || count(*) || ' ' || string_agg(distinct sentido, ',') from public.central_minhas_representacoes(:'P');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f3","aal":"aal1"}';
select 'procurador lista as que recebeu (esperado só recebida): ' || string_agg(distinct sentido, ',') from public.central_minhas_representacoes(:'P');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
select 'outro externo não vê representações alheias (esperado 0): ' || count(*) from public.central_minhas_representacoes(:'P');
reset role;

-- ===========================================================================
\echo '--- F3c: e-SIC e requerimento pessoal'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select public.configurar_esic_padrao(:'P');
select public.configurar_esic_padrao(:'P');
select 'e-SIC configurado uma vez (esperado 1): ' || count(*) from public.servicos where orgao_id=:'P' and nome like 'Pedido de acesso%';
select id as sv_esic from public.servicos where orgao_id=:'P' and nome like 'Pedido de acesso%' \gset
insert into public.servicos (orgao_id,nome,tipo_id,setor_id,publico_alvo,prazo_dias,prazo_uteis) values (:'P','Férias',:'t_req',:'s_rh','servidores',5,true);
select id as sv_ferias from public.servicos where nome='Férias' \gset
set role anon; set request.jwt.claims = '';
select 'anônimo não vê serviço de servidores (esperado 0): ' || count(*) from public.servicos where id=:'sv_ferias';
select 'anônimo vê o e-SIC (esperado 1): ' || count(*) from public.servicos where id=:'sv_esic';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: cidadão pede serviço de servidor)'
select public.central_abrir_protocolo(:'sv_ferias','Quero férias');
select (public.central_abrir_protocolo(:'sv_esic','Quero a lista de aposentadorias concedidas em 2025.')->>'id') as prot_esic \gset
reset role;
select 'e-SIC com prazo de 20 dias corridos (esperado 20): ' || (pz.vence_em - (d.criado_em at time zone 'America/Sao_Paulo')::date)
  from public.documentos d join public.documento_prazos pz on pz.documento_id=d.id where d.id=:'prot_esic';
select 'pedido do e-SIC não é público (esperado restrito): ' || nivel_acesso from public.documentos where id=:'prot_esic';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
insert into public.perfis_externos (orgao_id,usuario_id,nome,documento,email) values (:'P','00000000-0000-0000-0000-00000000000d','Débora Servidora','39053344705','d@x.br');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal1"}';
select (public.central_abrir_protocolo(:'sv_ferias','Requeiro 30 dias de férias a partir de 02/02/2027.')->>'id') as prot_fer \gset
reset role;
select 'requerimento pessoal restrito e no RH (esperado restrito RH): ' || d.nivel_acesso || ' ' || s.sigla
  from public.documentos d join public.setores s on s.id=d.setor_id where d.id=:'prot_fer';
select 'servidora é a requerente, sem setor de origem (esperado t): ' || (requerente_id='00000000-0000-0000-0000-00000000000d' and setor_origem_id is null) from public.documentos where id=:'prot_fer';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'servidor de outro setor não vê o requerimento (esperado 0): ' || count(*) from public.documentos where id=:'prot_fer';
\echo '(esperado erro: prorrogar pedido que não é e-SIC)'
select public.prorrogar_esic(:'prot_fer', 5, 'Justificativa qualquer longa');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
\echo '(esperado erro: prorrogação de 15 dias)'
select public.prorrogar_esic(:'prot_esic', 15, 'Informação em arquivo externo');
\echo '(esperado erro: justificativa curta)'
select public.prorrogar_esic(:'prot_esic', 10, 'curta');
select 'prorrogou 10 dias (esperado 30): ' || (public.prorrogar_esic(:'prot_esic', 10, 'A informação está no arquivo físico e exige levantamento.') - (now() at time zone 'America/Sao_Paulo')::date);
\echo '(esperado erro: segunda prorrogação)'
select public.prorrogar_esic(:'prot_esic', 5, 'Mais uma vez, por favor');
select 'requerente avisado da prorrogação (esperado 1): ' || count(*) from public.documento_interacoes where documento_id=:'prot_esic' and texto like 'O prazo de resposta foi prorrogado%';
insert into public.recebimentos_fisicos (orgao_id,documento_id,descricao,quantidade,entregue_por,entregue_por_documento)
  values (:'P',:'prot_esic','Cópia autenticada de certidão',2,'Carlos Cidadão','529.982.247-25');
insert into public.recebimentos_fisicos (orgao_id,documento_id,descricao,entregue_por) values (:'P',:'prot_esic','Pen drive com planilhas','Carlos Cidadão');
select 'recebimentos numerados (esperado 1,2): ' || string_agg(numero::text, ',' order by numero) from public.recebimentos_fisicos where documento_id=:'prot_esic';
select 'recebimento no histórico (esperado 2): ' || count(*) from public.tramitacoes where documento_id=:'prot_esic' and tipo='recebimento';
\echo '(esperado erro: alterar recebimento)'
update public.recebimentos_fisicos set quantidade=9 where documento_id=:'prot_esic';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select 'requerente vê os recebimentos e a prorrogação (esperado 2 1): ' || (select count(*) from public.recebimentos_fisicos where documento_id=:'prot_esic') || ' ' || (select count(*) from public.esic_prorrogacoes where documento_id=:'prot_esic');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
select 'outro externo não vê recebimentos (esperado 0): ' || count(*) from public.recebimentos_fisicos;
set role anon; set request.jwt.claims = '';
select 'estatística pública do e-SIC (esperado 1 Em andamento 1): ' || sum(total) || ' ' || max(situacao) || ' ' || sum(prorrogados) from public.esic_estatisticas(:'P');
select 'estatística não tem pedidos de outros tipos (esperado 0): ' || count(*) from public.esic_estatisticas(:'P') where assunto <> 'Acesso à informação';
reset role;

-- ===========================================================================
\echo '--- F3d: ofício eletrônico externo e contatos'
insert into public.tipos_documento (orgao_id,nome,sigla,categoria,fluxo_id,destinatario_externo)
  select orgao_id,'Ofício externo','OFX',categoria,fluxo_id,true from public.tipos_documento where orgao_id=:'P' and sigla='MEM';
select id as t_of from public.tipos_documento where orgao_id=:'P' and destinatario_externo limit 1 \gset
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,destinatario,texto) values (:'P',:'t_of','Solicita certidão','Câmara Municipal','<p>Senhor Presidente, solicitamos...</p>');
select id as doc_of from public.documentos where assunto='Solicita certidão' \gset
insert into public.contatos (orgao_id,tipo,nome,documento,email) values (:'P','pj','Câmara Municipal','11222333000181','camara@x.br');
insert into public.contatos (orgao_id,tipo,nome,email) values (:'P','pj','CAMARA MUNICIPAL','CAMARA@x.br');
\echo '(esperado erro: CNPJ inválido)'
insert into public.contatos (orgao_id,tipo,nome,documento) values (:'P','pj','Empresa X','11222333000100');
select 'duplicados por e-mail e nome (esperado 2): ' || count(*) from public.contatos_duplicados(:'P');
select id as cont1 from public.contatos where documento='11222333000181' \gset
select id as cont2 from public.contatos where nome='CAMARA MUNICIPAL' \gset
select 'unificou (esperado 1): ' || public.unificar_contatos(:'cont1', array[:'cont2']::uuid[]);
select 'restou um contato (esperado 1): ' || count(*) from public.contatos where orgao_id=:'P';
\echo '(esperado erro: memorando não vai a destinatário externo)'
select public.criar_envio_oficio(:'doc_pj', 'Fulano', 'f@x.br');
select (public.criar_envio_oficio(:'doc_of', 'Câmara Municipal', 'Camara@X.br', :'cont1')->>'token') as tok \gset
select id as env1 from public.oficio_envios where documento_id=:'doc_of' \gset
select 'guarda só o hash (esperado t): ' || (token_hash = public.hash_token(:'tok') and token_hash <> :'tok') from public.oficio_envios where id=:'env1';
select public.registrar_envio_oficio(:'env1', true, 'msg_123', null);
\echo '(esperado erro: registrar o resultado duas vezes)'
select public.registrar_envio_oficio(:'env1', false, null, 'x');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
select 'externo não vê envios nem contatos (esperado 0 0): ' || (select count(*) from public.oficio_envios) || ' ' || (select count(*) from public.contatos);
set role anon; set request.jwt.claims = '';
select 'link inválido não abre (esperado t): ' || (public.oficio_acessar('abc') is null);
select 'destinatário abre com a numeração interna (esperado Solicita certidão t): ' || (o->>'assunto') || ' ' || ((o->>'numero') is not null) from (select public.oficio_acessar(:'tok') o) x;
select public.oficio_acessar(:'tok') is not null as abriu2 \gset
select public.oficio_responder(:'tok', 'Certidão segue em anexo ao nosso ofício 12/2026.');
reset role;
select 'acessos e resposta registrados (esperado 2 t): ' || acessos || ' ' || (respondido_em is not null) from public.oficio_envios where id=:'env1';
select 'histórico do envio (esperado 3): ' || count(*) from public.tramitacoes where documento_id=:'doc_of' and tipo='envio_externo';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'equipe vê a resposta (esperado 1): ' || count(*) from public.oficio_respostas where documento_id=:'doc_of';
\echo '(esperado erro: equipe não altera envio direto)'
update public.oficio_envios set acessos=0 where id=:'env1';
select public.revogar_envio_oficio(:'env1');
set role anon; set request.jwt.claims = '';
select 'link revogado não abre (esperado t): ' || (public.oficio_acessar(:'tok') is null);
\echo '(esperado erro: responder com link revogado)'
select public.oficio_responder(:'tok', 'De novo');
reset role;

-- ===========================================================================
\echo '--- F5a: assinatura eletrônica'
update public.usuarios set cpf='11144477735' where id='00000000-0000-0000-0000-00000000000b';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'pedidos criados (esperado 2): ' || public.solicitar_assinaturas(:'doc_of', null,
  '[{"usuario_id":"00000000-0000-0000-0000-00000000000b","funcao":"Diretor","ordem":1},{"usuario_id":"00000000-0000-0000-0000-00000000000d","funcao":"Presidente","ordem":2,"modalidade":"qualificada"}]'::jsonb);
\echo '(esperado erro: signatário de fora do órgão)'
select public.solicitar_assinaturas(:'doc_of', null, '[{"usuario_id":"00000000-0000-0000-0000-0000000000f2"}]'::jsonb);
select id as sol_b from public.solicitacoes_assinatura where documento_id=:'doc_of' and ordem=1 \gset
select id as sol_d from public.solicitacoes_assinatura where documento_id=:'doc_of' and ordem=2 \gset
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'D ainda não está na vez (esperado f): ' || public.vez_de_assinar(:'sol_d');
\echo '(esperado erro: D fora da ordem)'
select public.registrar_versao_pdf(:'sol_d', '10000000-0000-0000-0000-000000000001/' || :'doc_of' || '/assinados/v1.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, 'base');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select 'sem 2FA não é a vez (esperado f): ' || public.vez_de_assinar(:'sol_b');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
\echo '(esperado erro: caminho de outro documento)'
select public.registrar_versao_pdf(:'sol_b', 'x/y/assinados/v1.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, 'base');
select public.registrar_versao_pdf(:'sol_b', '10000000-0000-0000-0000-000000000001/' || :'doc_of' || '/assinados/v1.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, 'base') as ver1 \gset
\echo '(esperado erro: segunda versão base)'
select public.registrar_versao_pdf(:'sol_b', '10000000-0000-0000-0000-000000000001/' || :'doc_of' || '/assinados/v1b.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, 'base');
\echo '(esperado erro: CPF do certificado diferente do cadastro)'
select public.registrar_assinatura(:'sol_b', 'qualificada', :'ver1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, '{}', '39053344705', null, null);
select public.registrar_assinatura(:'sol_b', 'avancada', :'ver1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, null, null, '127.0.0.1', 'teste') is not null as assinou_b \gset
select 'B assinou (esperado assinada 11144477735): ' || s.situacao || ' ' || a.cpf from public.solicitacoes_assinatura s join public.assinaturas a on a.solicitacao_id=s.id where s.id=:'sol_b';
\echo '(esperado erro: assinar de novo)'
select public.registrar_assinatura(:'sol_b', 'avancada', :'ver1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, null, null, null, null);
\echo '(esperado erro: alterar documento assinado)'
update public.documentos set texto='<p>mudou</p>' where id=:'doc_of';
\echo '(esperado erro: assinatura não é alterada nem por quem assinou)'
update public.assinaturas set nome='outro' where solicitacao_id=:'sol_b';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
select 'agora é a vez de D (esperado t): ' || public.vez_de_assinar(:'sol_d');
\echo '(esperado erro: D precisa de qualificada)'
select public.registrar_assinatura(:'sol_d', 'avancada', :'ver1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, null, null, null, null);
select public.encerrar_solicitacao_assinatura(:'sol_d', 'recusada', 'Texto precisa de ajuste');
select 'D recusou (esperado recusada): ' || situacao from public.solicitacoes_assinatura where id=:'sol_d';
select 'histórico de assinatura (esperado 3): ' || count(*) from public.tramitacoes where documento_id=:'doc_of' and tipo='assinatura';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
select 'externo não vê assinaturas (esperado 0 0): ' || (select count(*) from public.assinaturas) || ' ' || (select count(*) from public.pdf_versoes);
set role anon; set request.jwt.claims = '';
select 'conferência pelo hash (esperado versão 1, 1 assinatura): ' || (r->>'versao') || ' ' || jsonb_array_length(r->'assinaturas') from (select public.versao_por_hash('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') r) x;
select 'hash desconhecido (esperado t): ' || (public.versao_por_hash('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') is null);
select public.registrar_verificacao('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'oficio.pdf', true, 1, '{"ok":true}') is not null as registrou \gset
reset role;
select 'verificação ligada ao documento (esperado t): ' || (documento_id=:'doc_of') from public.verificacoes_assinatura where sha256='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
reset role;

\echo '--- F4a: formulários'
update public.orgaos set central_limite_hora=100 where id=:'P';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
\echo '(esperado erro: identificador repetido)'
insert into public.formularios (orgao_id,nome,campos) values (:'P','Repetido','[{"id":"a","tipo":"texto_curto","rotulo":"A"},{"id":"a","tipo":"data","rotulo":"B"}]');
insert into public.formularios (orgao_id,nome,campos) values (:'P','Pensão por morte','[
 {"id":"secao","tipo":"titulo","rotulo":"Dependentes"},
 {"id":"tem","tipo":"selecao_unica","rotulo":"Tem dependentes?","opcoes":["Sim","Não"],"obrigatorio":true},
 {"id":"qtd","tipo":"inteiro","rotulo":"Quantos","obrigatorio":true,"min":1,"regra":{"efeito":"mostrar","combinar":"todas","condicoes":[{"campo":"tem","operador":"igual","valor":"Sim"}]}},
 {"id":"cpf_dep","tipo":"cpf","rotulo":"CPF do dependente"},
 {"id":"nome","tipo":"texto_curto","rotulo":"Requerente","bloqueado":true,"preencher":"nome"},
 {"id":"parecer","tipo":"texto_longo","rotulo":"Parecer","visibilidade":"interno"}]') returning id as form \gset
update public.formularios set descricao='Pedido de pensão', campos = campos || '[{"id":"obs","tipo":"texto_curto","rotulo":"Observação"}]' where id=:'form';
select 'versão sobe ao mudar campos (esperado 2): ' || versao from public.formularios where id=:'form';
update public.servicos set formulario_id=:'form' where id=:'sv_cert';
select 'formulário do serviço (esperado t): ' || (public.formulario_para(:'sv_cert', null, null) = :'form');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
\echo '(esperado erro: externo não cria formulário)'
insert into public.formularios (orgao_id,nome) values (:'P','Invasor');
select 'externo lê a estrutura ativa (esperado 1): ' || count(*) from public.formularios where id=:'form';

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: campo obrigatório pela regra)'
select public.central_abrir_protocolo(:'sv_cert','Pedido com formulário', null, '{"tem":"Sim"}');
\echo '(esperado erro: CPF inválido no formulário)'
select public.central_abrir_protocolo(:'sv_cert','Pedido com formulário', null, '{"tem":"Não","cpf_dep":"111.444.777-36"}');
select (public.central_abrir_protocolo(:'sv_cert','Pedido com formulário', null,
  '{"tem":"Sim","qtd":"2","cpf_dep":"111.444.777-35","nome":"Outro nome","parecer":"tentativa"}')->>'id') as prot_form \gset
select 'cidadão vê as respostas sem o campo interno (esperado 6 f): ' || jsonb_array_length(f->'campos') || ' ' || (f->'respostas' ? 'parecer')
  from (select public.central_formularios(:'prot_form')->0 f) x;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal1"}';
select 'outro cidadão não vê (esperado 0): ' || jsonb_array_length(public.central_formularios(:'prot_form'));

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'bloqueado e normalizado (esperado Carlos Cidadão 11144477735 f): ' || (respostas->>'nome') || ' ' || (respostas->>'cpf_dep') || ' ' || (respostas ? 'parecer')
  from public.documento_formularios where documento_id=:'prot_form';
\echo '(esperado erro: gravar respostas direto na tabela)'
update public.documento_formularios set respostas='{}' where documento_id=:'prot_form';
select public.salvar_formulario_documento(:'prot_form', :'form', '{"parecer":"Deferir","tem":"Não","nome":"Admin"}') is not null as salvou \gset
select 'equipe completa o interno sem mudar o cidadão (esperado Deferir Sim Carlos Cidadão): ' || (respostas->>'parecer') || ' ' || (respostas->>'tem') || ' ' || (respostas->>'nome')
  from public.documento_formularios where documento_id=:'prot_form';
select 'histórico do formulário (esperado 1): ' || count(*) from public.tramitacoes where documento_id=:'prot_form' and tipo='formulario';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
\echo '(esperado erro: cidadão não usa a gravação da equipe)'
select public.salvar_formulario_documento(:'prot_form', :'form', '{"parecer":"x"}');
reset role;
select 'CNPJ alfanumérico (esperado t f): ' || public.cnpj_valido('12ABC34501DE35') || ' ' || public.cnpj_valido('12ABC34501DE34');

\echo '--- F4b: workflow por assunto'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.fluxos (orgao_id,nome,sequencial) values (:'P','Concessão de benefício',true) returning id as fl_ben \gset
insert into public.etapas (orgao_id,fluxo_id,nome,ordem,setor_id,setores_recebem,prazo_dias,prazo_uteis)
  values (:'P',:'fl_ben','Triagem',1,:'s_sad',array[:'s_rh']::uuid[],5,true) returning id as w_tri \gset
insert into public.etapas (orgao_id,fluxo_id,nome,ordem,obrigatoria,escolher_setor,setores_avancam)
  values (:'P',:'fl_ben','Análise',2,true,true,array[:'s_sad']::uuid[]) returning id as w_ana \gset
insert into public.etapas (orgao_id,fluxo_id,nome,ordem,setor_id) values (:'P',:'fl_ben','Parecer',3,:'s_sad') returning id as w_par \gset
insert into public.etapas (orgao_id,fluxo_id,nome,ordem,obrigatoria,setor_id,retornos)
  values (:'P',:'fl_ben','Decisão',4,true,:'s_sad',array[:'w_par']::uuid[]) returning id as w_dec \gset
insert into public.etapas (orgao_id,fluxo_id,nome,ordem,natureza,pede_resultado)
  values (:'P',:'fl_ben','Concluído',5,'arquivamento',true) returning id as w_fim \gset
\echo '(esperado erro: setor que não existe na etapa)'
insert into public.etapas (orgao_id,fluxo_id,nome,ordem,setores_recebem) values (:'P',:'fl_ben','Fantasma',9,array[gen_random_uuid()]);
\echo '(esperado erro: retorno para etapa de outro fluxo)'
update public.etapas set retornos=array[:'e_tram']::uuid[] where id=:'w_dec';
insert into public.resultados_processo (orgao_id,nome,sentido) values (:'P','Deferido','favoravel') returning id as res_def \gset
insert into public.assuntos (orgao_id,nome,setor_id,fluxo_id,setores_abertura)
  values (:'P','Benefício previdenciário',:'s_rh',:'fl_ben',array[:'s_sad']::uuid[]) returning id as ass_ben \gset
update public.tipos_documento set mascara='{SIGLA}-{NUMERO:4}/{ANO}' where id=:'t_mem';
\echo '(esperado erro: máscara sem número)'
update public.tipos_documento set mascara='{SIGLA}/{ANO}' where id=:'t_mem';
select 'máscara (esperado OF nº 007/2027 - SAD): ' || public.aplicar_mascara('{SIGLA} nº {NUMERO:3}/{ANO} - {SETOR}','OF',7,2027,'SAD');

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000d","aal":"aal2"}';
\echo '(esperado erro: setor do usuário não abre este assunto)'
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Pedido do RH',:'ass_ben');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Aposentadoria de servidor',:'ass_ben');
select id as doc_wf from public.documentos where assunto='Aposentadoria de servidor' \gset
select 'abre no fluxo do assunto, na 1ª etapa e no setor do assunto (esperado t Triagem RH t t): '
  || (d.fluxo_id=:'fl_ben') || ' ' || e.nome || ' ' || s.sigla || ' ' || (d.etapa_vence > current_date) || ' ' || (d.identificador ~ '^MEM-\d{4}/\d{4}$')
  from public.documentos d join public.etapas e on e.id=d.etapa_id join public.setores s on s.id=d.setor_id where d.id=:'doc_wf';
select 'recebem junto (esperado 0, o RH já é o responsável): ' || count(*) from public.documento_destinos where documento_id=:'doc_wf' and origem='etapa';
select 'etapas permitidas de Triagem (esperado Concluído:antes passa pela etapa obrigatória Análise): '
  || string_agg(e.nome || ':' || p.motivo, ', ') from public.etapas_permitidas(:'doc_wf') p join public.etapas e on e.id=p.etapa_id where p.motivo is not null and e.nome='Concluído';
\echo '(esperado erro: pular a etapa obrigatória)'
select public.tramitar_documento(:'doc_wf', :'w_par', :'s_sad', 'Direto ao parecer');
\echo '(esperado erro: etapa pede escolha do setor)'
select public.tramitar_documento(:'doc_wf', :'w_ana', null, 'Para análise');
select public.tramitar_documento(:'doc_wf', :'w_ana', :'s_pj', 'Para análise no jurídico');
select 'na análise, no jurídico (esperado Análise PJ): ' || e.nome || ' ' || s.sigla
  from public.documentos d join public.etapas e on e.id=d.etapa_id join public.setores s on s.id=d.setor_id where d.id=:'doc_wf';
select 'SAD avança a etapa mesmo com o doc no PJ (esperado ok)';
select public.tramitar_documento(:'doc_wf', :'w_dec', null, 'Pula o parecer (não obrigatório)');
\echo '(esperado erro: retorno não previsto)'
select public.tramitar_documento(:'doc_wf', :'w_tri', null, 'Volta à triagem');
select public.tramitar_documento(:'doc_wf', :'w_par', null, 'Volta ao parecer (previsto)');
select public.tramitar_documento(:'doc_wf', :'w_dec', null, 'Parecer favorável');
\echo '(esperado erro: concluir sem resultado)'
select public.tramitar_documento(:'doc_wf', :'w_fim', null, 'Concluído');
select public.tramitar_documento(:'doc_wf', :'w_fim', null, 'Concluído', null, null, :'res_def');
select 'resultado registrado (esperado Deferido t Deferido): ' || r.nome || ' ' || (d.arquivado_em is not null) || ' '
  || (select m.resultado_nome from public.tramitacoes m where m.documento_id=d.id order by m.criado_em desc limit 1)
  from public.documentos d join public.resultados_processo r on r.id=d.resultado_id where d.id=:'doc_wf';
\echo '(esperado erro: editor não cria resultado)'
insert into public.resultados_processo (orgao_id,nome) values (:'P','Indeferido');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'outro órgão não vê resultados (esperado 0): ' || count(*) from public.resultados_processo where orgao_id=:'P';

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
update public.etapas set setores_recebem=array[:'s_pj']::uuid[] where id=:'w_tri';
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Pensão de dependente',:'ass_ben');
select 'admin abre fora do setor e o PJ recebe junto (esperado 1): ' || count(*) from public.documento_destinos dd
  join public.documentos d on d.id=dd.documento_id where d.assunto='Pensão de dependente' and dd.origem='etapa' and dd.setor_id=:'s_pj';
update public.tipos_documento set mascara=null where id=:'t_mem';
reset role;

\echo '--- F4c: vínculos, complementar, anexos e notas'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Parecer complementar',:'ass_ben');
select id as doc_comp from public.documentos where assunto='Parecer complementar' \gset
select public.vincular_documento(:'doc_comp', :'doc_wf', 'complementar') as vinc1 \gset
select 'histórico dos dois lados (esperado 1 1): ' || (select count(*) from public.tramitacoes where documento_id=:'doc_comp' and tipo='vinculo')
  || ' ' || (select count(*) from public.tramitacoes where documento_id=:'doc_wf' and tipo='vinculo' and despacho like 'Documento complementar gerado%');
\echo '(esperado erro: vínculo repetido)'
select public.vincular_documento(:'doc_comp', :'doc_wf');
\echo '(esperado erro: versão de outro documento)'
select public.vincular_documento(:'doc_comp', :'doc_pj', 'referencia', :'ver1');
select public.vincular_documento(:'doc_comp', :'doc_pj', 'referencia', null, 'Mesmo servidor') is not null as vinc2 \gset
select 'busca para vincular (esperado t): ' || exists (select 1 from public.buscar_para_vincular(:'P', 'Contrato de limpeza') where id=:'doc_pj');
\echo '(esperado erro: complementar não é desfeito)'
select public.desvincular_documento(:'vinc1');
select public.desvincular_documento(id) from public.documento_vinculos where documento_id=:'doc_comp' and vinculado_id=:'doc_pj';
select 'vínculo desfeito (esperado 1): ' || count(*) from public.documento_vinculos where documento_id=:'doc_comp';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'outro órgão não vê vínculos nem busca (esperado 0 0): ' || (select count(*) from public.documento_vinculos) || ' ' || (select count(*) from public.buscar_para_vincular(:'P', 'Parecer'));
\echo '(esperado erro: outro órgão não vincula)'
select public.vincular_documento(:'doc_comp', :'doc_pj');

set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.anexos (orgao_id,documento_id,nome_arquivo,caminho) values
  (:'P',:'doc_comp','a.pdf','10000000-0000-0000-0000-000000000001/'||:'doc_comp'||'/a.pdf'),
  (:'P',:'doc_comp','b.pdf','10000000-0000-0000-0000-000000000001/'||:'doc_comp'||'/b.pdf');
insert into public.anexos (orgao_id,documento_id,nome_arquivo,caminho) values (:'P',:'doc_comp','c.pdf','10000000-0000-0000-0000-000000000001/'||:'doc_comp'||'/c.pdf');
select 'ordem automática (esperado a:1 b:2 c:3): ' || string_agg(nome_arquivo||':'||ordem, ' ' order by ordem) from public.anexos where documento_id=:'doc_comp';
select public.ordenar_anexos(:'doc_comp', array(select id from public.anexos where documento_id=:'doc_comp' order by nome_arquivo desc));
select 'nova ordem (esperado c b a): ' || string_agg(nome_arquivo, ' ' order by ordem) from public.anexos where documento_id=:'doc_comp';
\echo '(esperado erro: anexo de outro documento na ordem)'
select public.ordenar_anexos(:'doc_comp', array(select id from public.anexos where documento_id<>:'doc_comp' limit 1));
\echo '(esperado erro: reprovar sem motivo)'
select public.avaliar_anexo((select id from public.anexos where documento_id=:'doc_comp' and nome_arquivo='a.pdf'), 'reprovado');
select public.avaliar_anexo((select id from public.anexos where documento_id=:'doc_comp' and nome_arquivo='a.pdf'), 'reprovado', 'Documento ilegível');
select public.avaliar_anexo((select id from public.anexos where documento_id=:'doc_comp' and nome_arquivo='b.pdf'), 'aprovado');
select 'situação dos anexos (esperado a:reprovado:Documento ilegível b:aprovado c:pendente): ' || string_agg(nome_arquivo||':'||situacao||coalesce(':'||avaliacao_motivo,''), ' ' order by nome_arquivo) from public.anexos where documento_id=:'doc_comp';
\echo '(esperado erro: anexo não é alterado direto)'
update public.anexos set situacao='aprovado' where documento_id=:'doc_comp';
select public.registrar_nota_interna(:'doc_comp', 'Conferir a certidão com o RH antes de decidir.');
select 'histórico de anexos e nota (esperado 2 1): ' || (select count(*) from public.tramitacoes where documento_id=:'doc_comp' and tipo='avaliacao_anexo') || ' ' || (select count(*) from public.tramitacoes where documento_id=:'doc_comp' and tipo='nota');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000e","aal":"aal2"}';
\echo '(esperado erro: auditor não avalia anexo)'
select public.avaliar_anexo((select id from public.anexos where documento_id=:'doc_comp' and nome_arquivo='c.pdf'), 'aprovado');
reset role;

\echo '--- F6a: suporte técnico'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select (public.abrir_chamado(:'P', 'Erro ao anexar', 'falha', 'normal', 'Ao anexar PDF aparece erro.',
  jsonb_build_array(jsonb_build_object('caminho', :'P' || '/00000000-0000-0000-0000-0000000000f1/x.pdf', 'nome', 'x.pdf', 'tamanho', 10)),
  '00000000-0000-0000-0000-0000000000f1')).numero as ch_num \gset
select 'chamado aberto com número e anexo (esperado 1 aberto 1): ' || numero || ' ' || situacao || ' '
  || (select jsonb_array_length(anexos) from public.chamado_mensagens where chamado_id=c.id order by id limit 1)
  from public.chamados c where id='00000000-0000-0000-0000-0000000000f1';
select (public.abrir_chamado(:'P', 'Sistema fora do ar', 'indisponibilidade', 'normal', 'Ninguém consegue entrar.')).id as ch2 \gset
select 'indisponibilidade vira crítica (esperado critica): ' || prioridade from public.chamados where id=:'ch2';
\echo '(esperado erro: anexo fora da pasta do chamado)'
select public.responder_chamado('00000000-0000-0000-0000-0000000000f1', 'Outro arquivo', jsonb_build_array(jsonb_build_object('caminho', :'P' || '/outro/y.pdf', 'nome', 'y.pdf')));
\echo '(esperado erro: usuário não assume chamado)'
select public.assumir_chamado('00000000-0000-0000-0000-0000000000f1');
update public.chamados set situacao='encerrado' where id='00000000-0000-0000-0000-0000000000f1';
select 'chamado não é alterado direto (esperado aberto): ' || situacao from public.chamados where id='00000000-0000-0000-0000-0000000000f1';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'outro órgão não vê o chamado (esperado 0 0): ' || (select count(*) from public.chamados) || ' ' || (select count(*) from public.chamado_mensagens);
\echo '(esperado erro: outro órgão não responde)'
select public.responder_chamado('00000000-0000-0000-0000-0000000000f1', 'Intromissão');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'administrador do órgão vê os chamados (esperado 2): ' || count(*) from public.chamados where orgao_id=:'P';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","aal":"aal2"}';
select public.responder_chamado('00000000-0000-0000-0000-0000000000f1', 'Qual o tamanho do arquivo?', '[]', true);
select 'suporte responde e assume (esperado aguardando_usuario t): ' || situacao || ' ' || (atendente_id is not null) from public.chamados where id='00000000-0000-0000-0000-0000000000f1';
\echo '(esperado erro: encaminhar sem motivo)'
select public.encaminhar_chamado('00000000-0000-0000-0000-0000000000f1', 2, null, '');
select public.encaminhar_chamado('00000000-0000-0000-0000-0000000000f1', 2, '00000000-0000-0000-0000-000000000005', 'Erro no armazenamento');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select 'usuário vê o encaminhamento (esperado 2 1): ' || c.nivel || ' '
  || (select count(*) from public.chamado_mensagens m where m.chamado_id=c.id and m.papel='sistema' and m.texto like 'Chamado encaminhado%nível 2%')
  from public.chamados c where id='00000000-0000-0000-0000-0000000000f1';
select public.responder_chamado('00000000-0000-0000-0000-0000000000f1', 'Tem 3 MB.');
\echo '(esperado erro: avaliar antes de encerrar)'
select public.avaliar_chamado('00000000-0000-0000-0000-0000000000f1', 5, 'ok');
delete from public.chamado_mensagens where chamado_id='00000000-0000-0000-0000-0000000000f1';
select 'histórico não é apagado (esperado 5): ' || count(*) from public.chamado_mensagens where chamado_id='00000000-0000-0000-0000-0000000000f1';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","aal":"aal2"}';
select public.encerrar_chamado('00000000-0000-0000-0000-0000000000f1', 'Limite de upload corrigido.');
\echo '(esperado erro: responder chamado encerrado)'
select public.responder_chamado('00000000-0000-0000-0000-0000000000f1', 'Mais algo');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
select public.avaliar_chamado('00000000-0000-0000-0000-0000000000f1', 4, 'Resolvido rápido');
\echo '(esperado erro: avaliar duas vezes)'
select public.avaliar_chamado('00000000-0000-0000-0000-0000000000f1', 5, null);
select public.reabrir_chamado('00000000-0000-0000-0000-0000000000f1', 'Voltou a dar erro com arquivo de 5 MB');
select 'reaberto com histórico (esperado em_atendimento 1 t 4): ' || situacao || ' ' || reaberturas || ' ' || (encerrado_em is null) || ' ' || avaliacao_nota
  from public.chamados where id='00000000-0000-0000-0000-0000000000f1';
select 'mensagens preservadas (esperado 8): ' || count(*) from public.chamado_mensagens where chamado_id='00000000-0000-0000-0000-0000000000f1';
reset role;

\echo '--- F6a: plano de classificação'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.classificacoes (orgao_id,codigo,descricao) values (:'P','100','Administração geral');
select id as cl_100 from public.classificacoes where codigo='100' \gset
insert into public.classificacoes (orgao_id,pai_id,codigo,descricao) values (:'P',:'cl_100','110','Pessoal'), (:'P',:'cl_100','120','Benefícios');
select id as cl_110 from public.classificacoes where codigo='110' \gset
select id as cl_120 from public.classificacoes where codigo='120' \gset
\echo '(esperado erro: código repetido, sem diferenciar maiúsculas)'
insert into public.classificacoes (orgao_id,codigo,descricao) values (:'P','110','Outro');
\echo '(esperado erro: ciclo na hierarquia)'
update public.classificacoes set pai_id=:'cl_110' where id=:'cl_100';
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
\echo '(esperado erro: editor não altera o plano)'
insert into public.classificacoes (orgao_id,codigo,descricao) values (:'P','900','Editor');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
insert into public.classificacao_regras (orgao_id,classificacao_id,tipo_id,prioridade) values (:'P',:'cl_110',:'t_mem',100);
insert into public.classificacao_regras (orgao_id,classificacao_id,tipo_id,assunto_id,prioridade) values (:'P',:'cl_120',:'t_mem',:'ass_ben',100);
select 'prévia do lote (esperado t): ' || exists (select 1 from public.previa_classificacao_lote(:'P') where classificacao_id=:'cl_120');
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Pensão nova',:'ass_ben');
insert into public.documentos (orgao_id,tipo_id,assunto) values (:'P',:'t_mem','Memorando sem assunto');
select 'regra mais específica vence (esperado 120:regra 110:regra): '
  || (select c.codigo || ':' || d.classificacao_origem from public.documentos d join public.classificacoes c on c.id=d.classificacao_id where d.assunto='Pensão nova')
  || ' ' || (select c.codigo || ':' || d.classificacao_origem from public.documentos d join public.classificacoes c on c.id=d.classificacao_id where d.assunto='Memorando sem assunto');
update public.classificacao_regras set prioridade=1 where classificacao_id=:'cl_110';
insert into public.documentos (orgao_id,tipo_id,assunto,assunto_id) values (:'P',:'t_mem','Pensão prioridade',:'ass_ben');
select 'menor prioridade vence (esperado 110): ' || c.codigo from public.documentos d join public.classificacoes c on c.id=d.classificacao_id where d.assunto='Pensão prioridade';
\echo '(esperado erro: classificação não muda direto)'
update public.documentos set classificacao_id=:'cl_100' where assunto='Pensão nova';
select 'documento arquivado sem classificação (esperado t): ' || (classificacao_id is null and arquivado_em is not null) from public.documentos where id=:'doc_wf';
select 'lote aplica nos anteriores (esperado t): ' || (public.classificar_documentos_anteriores(:'P', 'Implantação do plano de classificação') > 0);
select 'arquivado classificado pelo lote (esperado 110 lote): ' || c.codigo || ' ' || d.classificacao_origem from public.documentos d join public.classificacoes c on c.id=d.classificacao_id where d.id=:'doc_wf';
\echo '(esperado erro: reclassificar sem justificativa)'
select public.reclassificar_documento(:'doc_wf', :'cl_120', '');
select public.reclassificar_documento(:'doc_wf', :'cl_120', 'Trata de benefício previdenciário');
select 'histórico da reclassificação (esperado 110 – Pessoal|120 – Benefícios|reclassificacao|t 1): '
  || h.anterior_rotulo || '|' || h.nova_rotulo || '|' || h.origem || '|' || (h.usuario_id is not null) || ' '
  || (select count(*) from public.tramitacoes where documento_id=:'doc_wf' and tipo='classificacao' and despacho like 'Reclassificação%')
  from public.classificacao_historico h where h.documento_id=:'doc_wf' order by h.id desc limit 1;
update public.classificacoes set ativo=false, desativado_motivo='Tabela revisada' where id=:'cl_120';
select 'desativada mantém vínculo (esperado t 120): ' || (c.desativado_em is not null) || ' ' || c.codigo from public.documentos d join public.classificacoes c on c.id=d.classificacao_id where d.id=:'doc_wf';
\echo '(esperado erro: novo documento com classificação desativada)'
insert into public.documentos (orgao_id,tipo_id,assunto,classificacao_id) values (:'P',:'t_mem','Com desativada',:'cl_120');
\echo '(esperado erro: código em uso não muda)'
update public.classificacoes set codigo='121' where id=:'cl_120';
select 'busca pela classificação inclui níveis abaixo (esperado t): ' || ((select count(*) from public.buscar_documentos(:'P', p_classificacao => :'cl_100')) >= 3);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'outro órgão não vê o plano nem o histórico (esperado 0 0): ' || (select count(*) from public.classificacoes) || ' ' || (select count(*) from public.classificacao_historico);
\echo '(esperado erro: outro órgão não reclassifica)'
select public.reclassificar_documento(:'doc_wf', :'cl_110', 'Tentativa de fora');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000e","aal":"aal2"}';
\echo '(esperado erro: auditor não reclassifica)'
select public.reclassificar_documento(:'doc_wf', :'cl_110', 'Auditor tentando');
reset role;

\echo '--- F6b: indicadores e pendências'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'indicadores do órgão (esperado t t t): ' || ((i -> 'quantitativos' ->> 'criados')::int > 0) || ' '
  || ((i -> 'quantitativos' ->> 'concluidos')::int >= 1) || ' ' || (jsonb_array_length(i -> 'evolucao') = extract(month from current_date)::int)
  from (select public.indicadores_gerenciais(:'P', date_trunc('year', now())::date, current_date) as i) x;
select 'filtro por tipo reduz (esperado t): ' || (
  (public.indicadores_gerenciais(:'P', current_date - 30, current_date, null, :'t_mem') -> 'quantitativos' ->> 'criados')::int
  <= (public.indicadores_gerenciais(:'P', current_date - 30, current_date) -> 'quantitativos' ->> 'criados')::int);
select 'assinaturas e estrutura presentes (esperado t t): ' || (i -> 'assinaturas' ? 'tempo_medio_horas') || ' ' || ((i -> 'estrutura' ->> 'servidores')::int >= 2)
  from (select public.indicadores_gerenciais(:'P', current_date - 30, current_date) as i) x;
\echo '(esperado erro: período invertido)'
select public.indicadores_gerenciais(:'P', current_date, current_date - 1);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000e","aal":"aal2"}';
select 'auditor vê indicadores (esperado t): ' || (public.indicadores_gerenciais(:'P', current_date - 30, current_date) is not null);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
\echo '(esperado erro: editor não vê indicadores consolidados)'
select public.indicadores_gerenciais(:'P', current_date - 30, current_date);
select 'pendências do editor só do que ele vê (esperado t): ' || not exists (
  select 1 from public.minhas_pendencias(:'P') p where not exists (select 1 from public.documentos d where d.id = p.id));
select 'contadores do menu (esperado t): ' || (c ? 'nao_lidos' and c ? 'assinaturas' and c ? 'prazos_vencidos' and c ? 'chamados') from (select public.contadores_painel(:'P') as c) x;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
\echo '(esperado erro: outro órgão não vê indicadores)'
select public.indicadores_gerenciais(:'P', current_date - 30, current_date);
select 'outro órgão sem pendências daqui (esperado 0): ' || count(*) from public.minhas_pendencias(:'P');
reset role;

\echo '--- Complementares: alertas de prazo, satisfação e lista da Central'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
-- documento que o editor e o administrador veem (escolha determinística)
select set_config('teste.doc_alerta', (select id::text from public.documentos where orgao_id = :'P' and publicado_em is null and arquivado_em is null
  and nivel_acesso <> 'sigiloso' and criado_por = '00000000-0000-0000-0000-00000000000a' order by criado_em, id limit 1), false);
insert into public.alertas_prazo (orgao_id, documento_id, dias_antes, forma)
  values (:'P', current_setting('teste.doc_alerta')::uuid, 3, 'ambos');
select 'editor vê o próprio alerta (esperado 1): ' || count(*) from public.meus_alertas_prazo(:'P');
\echo '(esperado erro: mesmo alerta duas vezes)'
insert into public.alertas_prazo (orgao_id, documento_id, dias_antes, forma)
  values (:'P', current_setting('teste.doc_alerta')::uuid, 5, 'painel');
\echo '(esperado erro: forma inválida)'
insert into public.alertas_prazo (orgao_id, documento_id, dias_antes, forma)
  values (:'P', current_setting('teste.doc_alerta')::uuid, 5, 'sms');
\echo '(esperado erro: alerta em nome de outra pessoa)'
insert into public.alertas_prazo (orgao_id, usuario_id, documento_id) values (:'P', '00000000-0000-0000-0000-00000000000a', current_setting('teste.doc_alerta')::uuid);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'admin não vê alerta alheio na tabela (esperado 0): ' || count(*) from public.alertas_prazo where usuario_id <> auth.uid();
select 'admin lista alertas do documento para reagendar (esperado 1): ' || count(*) from public.alertas_do_documento(current_setting('teste.doc_alerta')::uuid);
update public.alertas_prazo set dias_antes = 10 where usuario_id = '00000000-0000-0000-0000-00000000000b';
reset role;
select 'admin não altera alerta alheio (esperado 3): ' || dias_antes from public.alertas_prazo where usuario_id = '00000000-0000-0000-0000-00000000000b';
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
select 'outro órgão não lista alertas daqui (esperado 0): ' || count(*) from public.alertas_do_documento(current_setting('teste.doc_alerta')::uuid);
\echo '(esperado erro: outro órgão não registra agendamento)'
select public.registrar_agendamento_alerta((select id from public.alertas_prazo limit 1), 'x', now());
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'satisfação (esperado t t): ' || (s ? 'media') || ' ' || (jsonb_array_length(s -> 'distribuicao') = 5)
  from (select public.indicadores_satisfacao(:'P', current_date - 365, current_date) as s) x;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","aal":"aal2"}';
\echo '(esperado erro: editor não vê satisfação consolidada)'
select public.indicadores_satisfacao(:'P', current_date - 30, current_date);
reset role;

-- ===========================================================================
\echo '--- Signatário externo na Central (062, 139)'
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select set_config('teste.doc_ext', (select id::text from public.documentos where orgao_id = :'P' and id <> :'doc_of'
  and publicado_em is null and arquivado_em is null and not exists (select 1 from public.pdf_versoes v where v.documento_id = documentos.id) limit 1), false);
\echo '(esperado erro: externo sem cadastro na Central do órgão)'
select public.solicitar_assinaturas(current_setting('teste.doc_ext')::uuid, null, '[{"usuario_id":"00000000-0000-0000-0000-0000000000f2","externo":true}]'::jsonb);
select 'pedido externo criado (esperado 1): ' || public.solicitar_assinaturas(current_setting('teste.doc_ext')::uuid, null,
  '[{"usuario_id":"00000000-0000-0000-0000-0000000000f1","externo":true,"funcao":"Requerente"}]'::jsonb);
select set_config('teste.sol_ext', (select id::text from public.solicitacoes_assinatura where documento_id = current_setting('teste.doc_ext')::uuid and externo), false);
select 'externo não ganhou acesso ao documento (esperado 0): ' || count(*) from public.documento_acessos where documento_id = current_setting('teste.doc_ext')::uuid and usuario_id = '00000000-0000-0000-0000-0000000000f1';
\echo '(esperado erro: caminho de outro documento)'
select public.congelar_pdf_base(current_setting('teste.doc_ext')::uuid, null, 'x/y/assinados/v1.pdf', repeat('b', 64), 10);
select public.congelar_pdf_base(current_setting('teste.doc_ext')::uuid, null, :'P' || '/' || current_setting('teste.doc_ext') || '/assinados/base-v1.pdf', repeat('b', 64), 10) as ver_ext \gset
select 'congelar de novo devolve a mesma versão (esperado t): ' || (public.congelar_pdf_base(current_setting('teste.doc_ext')::uuid, null, :'P' || '/' || current_setting('teste.doc_ext') || '/assinados/outra.pdf', repeat('c', 64), 10) = :'ver_ext');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000c","aal":"aal2"}';
\echo '(esperado erro: outro órgão não congela o PDF)'
select public.congelar_pdf_base(current_setting('teste.doc_ext')::uuid, null, :'P' || '/' || current_setting('teste.doc_ext') || '/assinados/x.pdf', repeat('d', 64), 10);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal1"}';
select 'externo lista o pedido na Central (esperado 1 t): ' || count(*) || ' ' || bool_and(versao_id = :'ver_ext') from public.central_minhas_assinaturas(:'P');
select 'externo sem 2FA não está na vez (esperado f): ' || public.vez_de_assinar(current_setting('teste.sol_ext')::uuid);
select 'externo não lê o documento (esperado 0): ' || count(*) from public.documentos where id = current_setting('teste.doc_ext')::uuid;
select 'externo vê só a versão do seu pedido (esperado 1): ' || count(*) from public.pdf_versoes;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","aal":"aal2"}';
select 'externo com 2FA está na vez (esperado t): ' || public.vez_de_assinar(current_setting('teste.sol_ext')::uuid);
select public.registrar_assinatura(current_setting('teste.sol_ext')::uuid, 'avancada', :'ver_ext', repeat('e', 64), 11, null, null, '127.0.0.1', 'teste') is not null as assinou_ext \gset
select 'externo assinou com o CPF do cadastro (esperado assinada 52998224725): ' || s.situacao || ' ' || a.cpf
  from public.solicitacoes_assinatura s join public.assinaturas a on a.solicitacao_id = s.id where s.id = current_setting('teste.sol_ext')::uuid;
select 'avançada assina a própria versão base (esperado 1): ' || count(*) from public.pdf_versoes;
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","aal":"aal2"}';
select 'outro externo não vê o pedido (esperado 0 0): ' || (select count(*) from public.central_minhas_assinaturas(:'P')) || ' ' || (select count(*) from public.pdf_versoes);
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
select 'histórico marca o externo (esperado 1): ' || count(*) from public.tramitacoes where documento_id = current_setting('teste.doc_ext')::uuid and tipo = 'assinatura' and despacho like '%signatário externo%';
reset role;

-- ===========================================================================
\echo '--- Proteção dos arquivos assinados (146)'
insert into storage.objects (bucket_id, name) values
  ('protocolo', :'P' || '/' || current_setting('teste.doc_ext') || '/assinados/base-v1.pdf');
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
delete from storage.objects where name like '%' || current_setting('teste.doc_ext') || '/%';
reset role;
-- antes desta proteção, o editor apagava o PDF assinado enquanto o documento tramitava
select 'editor não apaga o PDF assinado (esperado assinados/base-v1.pdf): ' || string_agg(substr(name, length(name) - 20), ',')
  from storage.objects where name like '%' || current_setting('teste.doc_ext') || '/%';

-- ===========================================================================
\echo '--- Fila de e-mails agendados (SES na AWS)'
insert into public.email_fila (para, assunto, html, texto, enviar_em, idempotencia)
  values ('a@exemplo.gov.br', 'Lembrete', '<p>x</p>', 'x', now() + interval '1 day', 'teste-fila');
set role authenticated; set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","aal":"aal2"}';
\echo '(esperado erro: usuário comum não lê a fila de e-mails)'
select count(*) from public.email_fila;
reset role;
set role anon;
\echo '(esperado erro: visitante não lê a fila de e-mails)'
select count(*) from public.email_fila;
reset role;
