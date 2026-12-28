import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { EditorTexto } from "@/components/EditorTexto";
import { TextoRico } from "@/components/TextoRico";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import { exigirAcessoOrgao } from "@/lib/dal";
import { emailConfigurado } from "@/lib/email";
import {
  arvoreSetores, formatarData, formatarDataHora, formatarTamanho, identificacao, rotuloNatureza, rotuloNivel,
  rotuloMovimentacao, rotuloPrazo, situacaoDocumento, situacaoPrazo, type NivelAcesso,
} from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao, carregarResultados, carregarEtiquetas, carregarPermissoes, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import {
  alterarPrazo, alternarSilencio, aplicarEtiqueta, concederAcesso, concluirPrazo, criarPrazo, enviarAnexo, excluirDocumento,
  removerAnexo, retirarEtiqueta, revogarAcesso, salvarDocumento, tramitarDocumento, avaliarAnexo, moverAnexo, registrarNota,
  vincularDocumento, desvincularDocumento,
} from "../actions";
import { AtendimentoRequerente, type Interacao } from "./AtendimentoRequerente";
import { PrepararPdfExterno } from "./PrepararPdfExterno";
import { AssinaturasDocumento, type AssinaturaFeita, type PedidoAssinatura, type VersaoPdf } from "./AssinaturasDocumento";
import { EnvioExterno, type ContatoEnvio, type EnvioOficio, type RespostaOficio } from "./EnvioExterno";
import { GestaoProtocolo, type Representacao } from "./GestaoProtocolo";
import { RecebimentosLai, type Prorrogacao, type Recebimento } from "./RecebimentosLai";
import { SetoresEnvolvidos, type Envolvido, type Resposta } from "./SetoresEnvolvidos";
import type { FormaAbertura, PerfilExterno } from "@/lib/central";
import { FormularioDocumento } from "./FormularioDocumento";
import { CamposTramitar } from "./CamposTramitar";
import { ArquivosOrdenaveis } from "@/components/ArquivosOrdenaveis";
import { VinculosDocumento } from "./VinculosDocumento";
import { AlertasPrazo } from "./AlertasPrazo";
import { ClassificacaoDocumento } from "./ClassificacaoDocumento";
import { GENEROS as GENEROS_ARVORE } from "@/lib/pdf/arvore-generos";
import { carregarFormulario, carregarPreenchidos } from "@/lib/formularios-dados";

export const metadata: Metadata = { title: "Documento" };

export default async function Documento({ params, searchParams }: PageProps<"/[orgao]/painel/documentos/[id]">) {
  const { orgao: slug, id } = await params;
  const busca = await searchParams;
  const termoVinculo = typeof busca.vincular === "string" ? busca.vincular : "";
  const { orgao, papel, usuario } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();

  // Registra a leitura antes de ler (a própria abertura já conta).
  await supabase.rpc("registrar_leitura", { p_documento: id });

  const [{ data: doc }, { data: historico }, { data: anexos }, { data: destinosCirc }, { data: acessos }, { data: leituras }, config, equipe,
    { data: prazos }, { data: etiquetasDoc }, etiquetas, assuntos, permissoes] =
    await Promise.all([
      supabase.from("documentos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
      supabase.from("tramitacoes")
        .select("id, numero, tipo, etapa_nome, setor_nome, despacho, usuario_id, usuario_destino_nome, prazo, criado_em, setor_usuario_nome")
        .eq("documento_id", id).order("id"),
      supabase.from("anexos").select("id, nome_arquivo, tamanho, tipo_mime, criado_em, tramitacao_id, interacao_id, externo, ordem, situacao, avaliacao_motivo, avaliado_por, avaliado_em")
        .eq("documento_id", id).order("ordem").order("criado_em"),
      supabase.from("documento_destinos").select("id, setor_id, ciente_em, ciente_por").eq("documento_id", id),
      supabase.from("documento_acessos").select("usuario_id, criado_em").eq("documento_id", id),
      supabase.from("leituras").select("usuario_id, primeira_em, ultima_em").eq("documento_id", id).order("primeira_em"),
      carregarConfiguracao(orgao.id),
      carregarPessoas(orgao.id),
      supabase.from("documento_prazos")
        .select("id, descricao, vence_em, setor_id, responsavel_id, justificativa, concluido_em, concluido_por, criado_por, criado_em")
        .eq("documento_id", id).order("vence_em"),
      supabase.from("documento_etiquetas").select("etiqueta_id").eq("documento_id", id),
      carregarEtiquetas(orgao.id),
      carregarAssuntos(orgao.id),
      carregarPermissoes(orgao.id, usuario.id, papel),
    ]);
  if (!doc) notFound();
  const externo = !!doc.perfil_externo_id;
  const [{ data: envolvidos }, { data: meusSetores }, { data: respostas }, { data: silencio }, { data: perfilExterno }, { data: interacoes }, { data: avaliacao }, { data: representacoes }, { data: recebimentos }, { data: prorrogacao }, { data: envios }, { data: respostasOficio }, { data: contatos }, { data: versoesPdf }, { data: pedidosAssin }, { data: assinaturasFeitas }] = await Promise.all([
    supabase.rpc("setores_envolvidos", { p_documento: id }),
    supabase.rpc("meus_setores", { p_orgao: orgao.id }),
    supabase.from("documento_respostas").select("id, setor_nome, autor_nome, texto, restrita, criado_em").eq("documento_id", id).order("criado_em"),
    supabase.from("documento_silenciados").select("documento_id").eq("documento_id", id).eq("usuario_id", usuario.id).maybeSingle(),
    externo
      ? supabase.from("perfis_externos").select("id, tipo, nome, documento, email, telefone, publico_id, cep, logradouro, numero, complemento, bairro, municipio, uf").eq("id", doc.perfil_externo_id).maybeSingle()
      : Promise.resolve({ data: null }),
    externo
      ? supabase.from("documento_interacoes").select("id, lado, autor_nome, setor_nome, texto, criado_em, lida_requerente_em").eq("documento_id", id).order("id")
      : Promise.resolve({ data: [] }),
    externo
      ? supabase.from("documento_avaliacoes").select("nota, comentario, criado_em").eq("documento_id", id).maybeSingle()
      : Promise.resolve({ data: null }),
    externo
      ? supabase.from("representacoes")
        .select("id, papel, documento_id, poderes, origem, comprovante, valido_ate, revogado_em, motivo_revogacao, criado_em, representante:perfis_externos!representacoes_representante_id_fkey(nome, documento)")
        .eq("representado_id", doc.perfil_externo_id).or(`documento_id.is.null,documento_id.eq.${id}`).order("criado_em")
      : Promise.resolve({ data: [] }),
    supabase.from("recebimentos_fisicos")
      .select("id, numero, descricao, quantidade, entregue_por, recebido_por_nome, setor_nome, recebido_em, observacao").eq("documento_id", id).order("numero"),
    doc.tipo_id === orgao.tipo_esic_id
      ? supabase.from("esic_prorrogacoes").select("dias, justificativa, vencimento_anterior, novo_vencimento, criado_em").eq("documento_id", id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("oficio_envios")
      .select("id, destinatario_nome, destinatario_email, situacao, erro, enviado_em, expira_em, primeiro_acesso_em, ultimo_acesso_em, acessos, respondido_em, criado_em")
      .eq("documento_id", id).order("criado_em"),
    supabase.from("oficio_respostas").select("id, envio_id, autor_nome, texto, criado_em").eq("documento_id", id).order("criado_em"),
    supabase.from("contatos").select("id, nome, email, organizacao").eq("orgao_id", orgao.id).eq("ativo", true).not("email", "is", null).order("nome").limit(500),
    supabase.from("pdf_versoes").select("id, anexo_id, versao, sha256, tamanho, origem, criado_em").eq("documento_id", id).order("versao"),
    supabase.from("solicitacoes_assinatura")
      .select("id, anexo_id, usuario_id, funcao, ordem, modalidade, situacao, motivo, prazo, solicitado_em, concluido_em, externo").eq("documento_id", id).order("ordem").order("solicitado_em"),
    supabase.from("assinaturas").select("id, solicitacao_id, anexo_id, nome, cpf, funcao, modalidade, criado_em, certificado").eq("documento_id", id).order("criado_em"),
  ]);

  // Signatários externos possíveis (req. 139): usuários com cadastro na Central; o requerente primeiro.
  const { data: perfisCentral } = await supabase.from("perfis_externos").select("usuario_id, nome, documento")
    .eq("orgao_id", orgao.id).order("nome").limit(500);
  const mascararDoc = (d: string) => d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : `${d.slice(0, 2)}.***.***/${d.slice(8, 12)}-**`;
  const externosAssinatura = (perfisCentral ?? [])
    .sort((a, b) => Number(b.usuario_id === doc.requerente_id) - Number(a.usuario_id === doc.requerente_id))
    .map((p) => ({
      valor: `ext:${p.usuario_id}`, grupo: "Usuários externos (Central de Atendimento)",
      rotulo: `${p.nome} · ${mascararDoc(p.documento)}${p.usuario_id === doc.requerente_id ? " · requerente" : ""}`,
    }));
  const nomeExterno = new Map((perfisCentral ?? []).map((p) => [p.usuario_id, p.nome]));

  const tipo = config.tipos.find((t) => t.id === doc.tipo_id)!;
  const preenchidos = await carregarPreenchidos(id);
  const { data: formularioEsperado } = preenchidos.length ? { data: null }
    : await supabase.rpc("formulario_para", { p_servico: doc.servico_id ?? null, p_assunto: doc.assunto_id ?? null, p_tipo: doc.tipo_id });
  const formularioNovo = formularioEsperado ? await carregarFormulario(orgao.id, formularioEsperado as string) : null;
  const { data: euMesmo } = await supabase.from("usuarios").select("nome, email, cpf").eq("id", usuario.id).maybeSingle();
  const etapaAtual = config.etapas.find((e) => e.id === doc.etapa_id);
  const setorAtual = config.setores.find((s) => s.id === doc.setor_id);
  const fluxoDoc = (doc.fluxo_id as string | null) ?? tipo.fluxo_id;
  const etapasFluxo = config.etapas.filter((e) => e.fluxo_id === fluxoDoc);
  const [{ data: permitidas }, resultados, { data: modelosEtapa }] = await Promise.all([
    supabase.rpc("etapas_permitidas", { p_documento: id }),
    carregarResultados(orgao.id),
    supabase.from("modelos_documento").select("id, texto").in("id", etapasFluxo.map((e) => e.modelo_id).filter(Boolean) as string[]),
  ]);
  const bloqueio = new Map(((permitidas ?? []) as { etapa_id: string; motivo: string | null }[]).map((p) => [p.etapa_id, p.motivo]));
  const textoModelo = new Map((modelosEtapa ?? []).map((m) => [m.id as string, textoSimples(m.texto as string | null)]));
  const resultadoAtual = resultados.find((r) => r.id === doc.resultado_id);

  const ids = [...new Set([
    doc.criado_por, doc.responsavel_id,
    ...(historico ?? []).map((h) => h.usuario_id),
    ...(destinosCirc ?? []).map((d) => d.ciente_por),
    ...(acessos ?? []).map((a) => a.usuario_id),
    ...(leituras ?? []).map((l) => l.usuario_id),
    ...(prazos ?? []).flatMap((p) => [p.responsavel_id, p.concluido_por, p.criado_por]),
    doc.encerrado_por,
    ...(anexos ?? []).map((a) => a.avaliado_por),
  ].filter(Boolean))] as string[];
  const { data: pessoas } = ids.length
    ? await supabase.from("usuarios").select("id, nome, email").in("id", ids)
    : { data: [] };
  const nomes = new Map((pessoas ?? []).map((p) => [p.id, p.nome || p.email]));

  const podeEditar = papel !== "consulta" && papel !== "auditor";
  const completo = permissoes.verDadosPessoais;
  const mascarar = (t: string | null) => mascararDocumentos(t, completo);
  const anexosSoltos = (anexos ?? []).filter((a) => !a.tramitacao_id && !a.interacao_id);
  const anexosDespacho = new Map<number, typeof anexosSoltos>();
  for (const a of anexos ?? []) if (a.tramitacao_id) anexosDespacho.set(a.tramitacao_id, [...(anexosDespacho.get(a.tramitacao_id) ?? []), a]);
  const minhasEtiquetas = new Set((etiquetasDoc ?? []).map((e) => e.etiqueta_id as string));
  const assuntoAtual = assuntos.find((a) => a.id === doc.assunto_id);
  const podePublicar = papel === "superadmin" || papel === "administrador" || papel === "gestor";
  const emTramitacao = !doc.publicado_em && !doc.arquivado_em;
  const destinosFluxo = etapasFluxo.filter((e) =>
    doc.publicado_em ? e.natureza === "arquivamento" : podePublicar || e.natureza !== "conclusao",
  );
  // regras do fluxo sequencial: etapas obrigatórias e retornos previstos
  const destinos = destinosFluxo.filter((e) => !bloqueio.get(e.id));
  const bloqueadas = destinosFluxo.filter((e) => bloqueio.get(e.id));
  const titulo = identificacao(tipo.sigla, doc.numero, doc.ano, doc.identificador);
  const nivel = doc.nivel_acesso as NivelAcesso;
  const prazo = situacaoPrazo(doc.prazo);
  const setoresArvore = arvoreSetores(config.setores.filter((s) => s.ativo));
  const siglaSetor = new Map(config.setores.map((s) => [s.id, s.sigla]));
  const opcoesPessoa = equipe.map((p) => ({
    valor: p.usuario_id,
    rotulo: `${p.nome}${p.setor_id ? ` · ${siglaSetor.get(p.setor_id) ?? ""}` : ""}${p.cargo ? ` · ${p.cargo}` : ""}${p.afastado_ate ? ` · afastado até ${formatarData(`${p.afastado_ate}T12:00:00-03:00`)}` : ""}`,
  }));
  const autorizados = new Set((acessos ?? []).map((a) => a.usuario_id as string));
  const ocultos = (
    <>
      <input type="hidden" name="orgao" value={slug} />
      <input type="hidden" name="id" value={doc.id} />
    </>
  );

  return (
    <>
      <p><Link href={`/${slug}/painel/documentos`}>Voltar para documentos</Link></p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{tipo.nome} · {titulo}</h1>
        {doc.prioridade === "urgente" && <span className="rounded border border-erro px-2 text-sm font-semibold text-erro">Urgente</span>}
        <span className="rounded border border-borda px-2 text-sm">{rotuloNivel[nivel]}</span>
        {doc.privado && <span className="rounded border border-erro px-2 text-sm font-semibold">Comunicação privada</span>}
        {doc.informativa && <span className="rounded border border-borda px-2 text-sm">Meramente informativa</span>}
        <span className="ml-auto flex flex-wrap gap-4">
          <a href={`/${slug}/pdf/documento/${doc.id}`}>PDF/A</a>
          <a href="#arvore">Árvore do processo</a>
          <Link href={`/${slug}/imprimir/documento/${doc.id}`}>Imprimir</Link>
          <Link href={`/${slug}/imprimir/documento/${doc.id}?folha=rosto`}>Folha de rosto</Link>
        </span>
      </div>
      <dl className="mt-4 grid gap-3 rounded border border-borda p-4 sm:grid-cols-3">
        <div><dt className="text-sm text-texto-suave">Protocolo</dt><dd className="font-semibold">{doc.protocolo}</dd></div>
        <div><dt className="text-sm text-texto-suave">Situação</dt><dd className="font-semibold">{situacaoDocumento(doc)}</dd></div>
        <div>
          <dt className="text-sm text-texto-suave">Etapa atual</dt>
          <dd className="font-semibold">{etapaAtual?.nome ?? "—"}</dd>
          {doc.etapa_desde && (
            <dd className={`text-sm ${doc.etapa_vence && situacaoPrazo(doc.etapa_vence) === "vencido" && emTramitacao ? "font-semibold text-erro" : "text-texto-suave"}`}>
              Desde {formatarData(doc.etapa_desde)} ({diasDesde(doc.etapa_desde)})
              {doc.etapa_vence && emTramitacao ? ` · prazo da etapa ${formatarData(`${doc.etapa_vence}T12:00:00-03:00`)}` : ""}
            </dd>
          )}
        </div>
        {resultadoAtual && (
          <div><dt className="text-sm text-texto-suave">Resultado</dt><dd className="font-semibold">{resultadoAtual.nome}{doc.resultado_em ? ` em ${formatarData(doc.resultado_em)}` : ""}</dd></div>
        )}
        <div><dt className="text-sm text-texto-suave">Setor atual</dt><dd>{setorAtual ? `${setorAtual.nome} (${setorAtual.sigla})` : "—"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Responsável</dt><dd>{doc.responsavel_id ? nomes.get(doc.responsavel_id) ?? "—" : "Qualquer pessoa do setor"}</dd></div>
        <div>
          <dt className="text-sm text-texto-suave">Prazo</dt>
          <dd className={prazo === "vencido" ? "font-semibold text-erro" : ""}>
            {doc.prazo ? `${formatarData(`${doc.prazo}T12:00:00-03:00`)} · ${rotuloPrazo[prazo!]}` : "Sem prazo"}
          </dd>
        </div>
        {externo && <div><dt className="text-sm text-texto-suave">Requerente externo</dt><dd>{(perfilExterno as PerfilExterno | null)?.nome ?? "—"} · {doc.forma_abertura === "central" ? "aberto pela Central" : "aberto por atendente"}</dd></div>}
        {doc.destinatario && <div><dt className="text-sm text-texto-suave">Destinatário externo</dt><dd>{mascarar(doc.destinatario)}</dd></div>}
        {assuntoAtual && <div><dt className="text-sm text-texto-suave">Classificação do assunto</dt><dd>{assuntoAtual.nome}</dd></div>}
        {doc.codigo_verificador && (
          <div>
            <dt className="text-sm text-texto-suave">Código verificador</dt>
            <dd><Link href={`/verificar?codigo=${doc.codigo_verificador}`} className="font-mono">{doc.codigo_verificador}</Link></dd>
          </div>
        )}
        {doc.arquivar_em && <div><dt className="text-sm text-texto-suave">Arquivamento automático</dt><dd>{formatarData(`${doc.arquivar_em}T12:00:00-03:00`)}</dd></div>}
        <div><dt className="text-sm text-texto-suave">Protocolado em</dt><dd>{formatarDataHora(doc.criado_em)}{doc.criado_por ? ` por ${nomes.get(doc.criado_por) ?? "—"}` : ""}</dd></div>
        <div>
          <dt className="text-sm text-texto-suave">Publicação</dt>
          <dd>
            {doc.publicado_em ? formatarDataHora(doc.publicado_em) : "Não publicado"}
            {doc.publicado_em && tipo.publico && (
              <> · <Link href={`/${slug}/documentos/${doc.id}`}>ver no portal</Link></>
            )}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="titulo-dados" className="mt-8">
        <h2 id="titulo-dados" className="text-xl font-semibold">Conteúdo</h2>
        {podeEditar && emTramitacao ? (
          <Formulario acao={salvarDocumento} botao="Salvar alterações" className="mt-3 max-w-3xl space-y-4">
            {ocultos}
            <Campo id="assunto" rotulo="Assunto ou ementa" defaultValue={doc.assunto} required maxLength={500} />
            {(tipo.destinatario_externo || doc.destinatario) && (
              <Campo id="destinatario" rotulo="Destinatário externo" defaultValue={doc.destinatario ?? ""} />
            )}
            <Campo id="interessado" rotulo="Autor ou interessado" defaultValue={completo ? doc.interessado ?? "" : mascarar(doc.interessado)}
              readOnly={!completo && mascarar(doc.interessado) !== (doc.interessado ?? "")}
              ajuda={!completo && mascarar(doc.interessado) !== (doc.interessado ?? "") ? "CPF/CNPJ mascarado: seu perfil não vê dados pessoais completos." : undefined} />
            {!doc.assunto_id && (
              <CampoSelecao id="assunto_id" rotulo="Classificação do assunto" vazio="Sem classificação" defaultValue=""
                opcoes={assuntos.filter((a) => a.ativo).map((a) => ({ valor: a.id, rotulo: a.pai_id ? `— ${a.nome}` : a.nome }))} />
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo id="prazo" rotulo="Prazo" type="date" defaultValue={doc.prazo ?? ""} />
              <CampoSelecao id="prioridade" rotulo="Prioridade" defaultValue={doc.prioridade}
                opcoes={[{ valor: "normal", rotulo: "Normal" }, { valor: "urgente", rotulo: "Urgente" }]} />
              <CampoSelecao id="nivel_acesso" rotulo="Nível de acesso" defaultValue={nivel}
                opcoes={Object.entries(rotuloNivel).map(([valor, rotulo]) => ({ valor, rotulo }))} />
            </div>
            {completo || mascarar(doc.texto) === (doc.texto ?? "") ? (
              <EditorTexto nome="texto" rotulo="Texto" valorInicial={doc.texto ?? ""} />
            ) : (
              <>
                <input type="hidden" name="texto" value={doc.texto ?? ""} />
                <p className="font-semibold">Texto</p>
                <p className="text-sm text-texto-suave">O texto tem CPF/CNPJ e seu perfil não vê dados pessoais completos, por isso não pode editá-lo.</p>
                <TextoRico texto={mascarar(doc.texto)} className="rounded border border-borda p-4" />
              </>
            )}
          </Formulario>
        ) : (
          <div className="mt-3 max-w-3xl space-y-3">
            <p><strong>Assunto:</strong> {doc.assunto}</p>
            {doc.interessado && <p><strong>Autor ou interessado:</strong> {mascarar(doc.interessado)}</p>}
            {doc.texto && <TextoRico texto={mascarar(doc.texto)} className="rounded border border-borda p-4" />}
            {!emTramitacao && <p className="text-texto-suave">Documento concluído ou arquivado: o conteúdo não pode mais ser alterado.</p>}
          </div>
        )}
      </section>

      {(preenchidos.length > 0 || formularioNovo) && (
        <FormularioDocumento slug={slug} documento={doc.id} preenchidos={preenchidos} novo={formularioNovo}
          podeEditar={podeEditar && emTramitacao && !(versoesPdf ?? []).some((v) => !v.anexo_id)} verCompleto={completo}
          contexto={{ nome: euMesmo?.nome ?? "", email: euMesmo?.email ?? "", documento: euMesmo?.cpf ?? "",
            hoje: new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) }} />
      )}

      <section aria-labelledby="titulo-anexos" className="mt-8">
        <h2 id="titulo-anexos" className="text-xl font-semibold">Anexos</h2>
        {(anexos ?? []).length > 0 && (
          <p className="mt-1">
            <a href={`/${slug}/painel/documentos/${doc.id}/anexos.zip`}>Baixar todos os anexos (ZIP, {(anexos ?? []).length} arquivo(s))</a>
          </p>
        )}
        {anexosSoltos.length ? (
          <ol className="mt-3 space-y-3">
            {anexosSoltos.map((a, i) => (
              <li key={a.id} className="rounded border border-borda p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm text-texto-suave">{i + 1}.</span>
                  <a href={`/${slug}/anexos/${a.id}`}>{a.nome_arquivo}</a>
                  <span className="text-sm text-texto-suave">{formatarTamanho(a.tamanho)}{a.externo ? " · enviado pelo requerente" : ""}</span>
                  <span className={`rounded border px-2 text-sm font-semibold ${a.situacao === "reprovado" ? "border-erro text-erro" : a.situacao === "aprovado" ? "border-sucesso text-sucesso" : "border-borda"}`}>
                    {rotuloSituacaoAnexo[a.situacao as keyof typeof rotuloSituacaoAnexo] ?? a.situacao}
                  </span>
                  {podeEditar && anexosSoltos.length > 1 && (
                    <span className="flex gap-2">
                      {(["subir", "descer"] as const).map((direcao) => (
                        (direcao === "subir" ? i > 0 : i < anexosSoltos.length - 1) && (
                          <Formulario key={direcao} acao={moverAnexo} classeBotao="underline" className="inline"
                            botao={<>{direcao === "subir" ? "Subir" : "Descer"}<span className="sr-only"> {a.nome_arquivo}</span></>}>
                            {ocultos}
                            <input type="hidden" name="anexo" value={a.id} />
                            <input type="hidden" name="direcao" value={direcao} />
                            {anexosSoltos.map((x) => <input key={x.id} type="hidden" name="ordem" value={x.id} />)}
                          </Formulario>
                        )
                      ))}
                    </span>
                  )}
                </div>
                {a.situacao !== "pendente" && (
                  <p className="mt-1 text-sm">
                    {a.situacao === "aprovado" ? "Aprovado" : "Reprovado"} por {a.avaliado_por ? nomes.get(a.avaliado_por) ?? "—" : "—"}
                    {a.avaliado_em ? ` em ${formatarDataHora(a.avaliado_em)}` : ""}{a.avaliacao_motivo ? `. Motivo: ${a.avaliacao_motivo}` : ""}
                  </p>
                )}
                {(a.tipo_mime === "application/pdf" || a.tipo_mime?.startsWith("image/")) && (
                  <details className="mt-1 w-full">
                    <summary className="cursor-pointer underline">Visualizar<span className="sr-only"> {a.nome_arquivo}</span></summary>
                    {a.tipo_mime === "application/pdf" ? (
                      <iframe src={`/${slug}/anexos/${a.id}?ver=1`} title={`Prévia de ${a.nome_arquivo}`}
                        className="mt-2 h-[70vh] w-full rounded border border-borda" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/${slug}/anexos/${a.id}?ver=1`} alt={`Prévia de ${a.nome_arquivo}`}
                        className="mt-2 max-h-[70vh] rounded border border-borda" />
                    )}
                  </details>
                )}
                {podeEditar && (
                  <details className="mt-1">
                    <summary className="cursor-pointer underline">Avaliar<span className="sr-only"> {a.nome_arquivo}</span></summary>
                    <div className="mt-2 flex flex-wrap items-end gap-4">
                      <Formulario acao={avaliarAnexo} botao={<>Aprovar<span className="sr-only"> {a.nome_arquivo}</span></>} className="">
                        {ocultos}
                        <input type="hidden" name="anexo" value={a.id} />
                        <input type="hidden" name="situacao" value="aprovado" />
                      </Formulario>
                      <Formulario acao={avaliarAnexo} botao={<>Reprovar<span className="sr-only"> {a.nome_arquivo}</span></>}
                        className="flex flex-wrap items-end gap-2">
                        {ocultos}
                        <input type="hidden" name="anexo" value={a.id} />
                        <input type="hidden" name="situacao" value="reprovado" />
                        <Campo id={`motivo-${a.id}`} name="motivo" rotulo="Motivo da reprovação" required minLength={3} maxLength={1000} />
                      </Formulario>
                      {a.situacao !== "pendente" && (
                        <Formulario acao={avaliarAnexo} botao={<>Voltar a pendente<span className="sr-only"> {a.nome_arquivo}</span></>} classeBotao="underline" className="">
                          {ocultos}
                          <input type="hidden" name="anexo" value={a.id} />
                          <input type="hidden" name="situacao" value="pendente" />
                        </Formulario>
                      )}
                    </div>
                  </details>
                )}
                {podeEditar && emTramitacao && (
                  <Formulario acao={removerAnexo} botao={<>Remover<span className="sr-only"> {a.nome_arquivo}</span></>}
                    classeBotao="text-erro underline" className="mt-1 flex items-center gap-2">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="anexo" value={a.id} />
                  </Formulario>
                )}
              </li>
            ))}
          </ol>
        ) : <p className="mt-2 text-texto-suave">Nenhum anexo.</p>}
        {podeEditar && emTramitacao && (
          <Formulario acao={enviarAnexo} botao="Anexar" className="mt-4 max-w-xl space-y-3">
            {ocultos}
            <ArquivosOrdenaveis id="arquivo" rotulo="Arquivos" required accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.odt,.xls,.xlsx,.ods"
              ajuda="Um ou mais arquivos (PDF, imagem ou documento), até 4 MB cada. Com mais de um, ajuste a ordem antes de anexar." />
          </Formulario>
        )}
      </section>

      <section aria-labelledby="titulo-etiquetas" className="mt-8">
        <h2 id="titulo-etiquetas" className="text-xl font-semibold">Etiquetas</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {etiquetas.filter((e) => minhasEtiquetas.has(e.id)).map((e) => (
            <li key={e.id} className="flex items-center gap-2 rounded-full border-2 px-3 py-0.5 text-sm font-semibold" style={{ borderColor: e.cor }}>
              <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: e.cor }} />
              {e.nome}
              {podeEditar && (
                <Formulario acao={retirarEtiqueta} botao={<>×<span className="sr-only"> Retirar etiqueta {e.nome}</span></>}
                  classeBotao="font-bold text-erro" className="flex items-center">
                  {ocultos}
                  <input type="hidden" name="etiqueta_id" value={e.id} />
                </Formulario>
              )}
            </li>
          ))}
          {minhasEtiquetas.size === 0 && <li className="text-texto-suave">Sem etiquetas.</li>}
        </ul>
        {podeEditar && etiquetas.some((e) => !minhasEtiquetas.has(e.id)) && (
          <Formulario acao={aplicarEtiqueta} botao="Aplicar" className="mt-3 flex max-w-xl flex-wrap items-end gap-3">
            {ocultos}
            <div className="min-w-64 flex-1">
              <CampoSelecao id="etiqueta_id" rotulo="Aplicar etiqueta" vazio="Escolha" required
                opcoes={etiquetas.filter((e) => !minhasEtiquetas.has(e.id)).map((e) => ({ valor: e.id, rotulo: e.nome }))} />
            </div>
          </Formulario>
        )}
      </section>

      <section aria-labelledby="titulo-prazos" className="mt-8">
        <h2 id="titulo-prazos" className="text-xl font-semibold">Prazos e atividades</h2>
        {(prazos ?? []).length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Prazos e atividades do documento {titulo}</caption>
              <thead>
                <tr className="border-b border-borda">
                  <th scope="col" className="py-2 pr-3">Atividade</th>
                  <th scope="col" className="pr-3">Vencimento</th>
                  <th scope="col" className="pr-3">Responsável</th>
                  <th scope="col" className="pr-3">Situação</th>
                  <th scope="col"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {prazos!.map((p) => {
                  const sit = p.concluido_em ? null : situacaoPrazo(p.vence_em);
                  const setorP = config.setores.find((x) => x.id === p.setor_id);
                  return (
                    <tr key={p.id} className="border-b border-borda align-top">
                      <td className="py-2 pr-3">
                        {p.descricao}
                        <span className="block text-texto-suave">incluído por {p.criado_por ? nomes.get(p.criado_por) ?? "—" : "—"} em {formatarDataHora(p.criado_em)}</span>
                        {p.justificativa && <span className="block text-texto-suave">Última alteração: {p.justificativa}</span>}
                      </td>
                      <td className={`pr-3 whitespace-nowrap ${sit === "vencido" ? "font-semibold text-erro" : ""}`}>
                        {formatarData(`${p.vence_em}T12:00:00-03:00`)}{sit ? ` · ${rotuloPrazo[sit]}` : ""}
                      </td>
                      <td className="pr-3">
                        {p.responsavel_id ? nomes.get(p.responsavel_id) ?? "—" : "—"}
                        {setorP && <span className="block text-texto-suave">{setorP.sigla}</span>}
                      </td>
                      <td className="pr-3">
                        {p.concluido_em ? `Realizado em ${formatarDataHora(p.concluido_em)} por ${p.concluido_por ? nomes.get(p.concluido_por) ?? "—" : "—"}` : "Pendente"}
                      </td>
                      <td>
                        {podeEditar && (
                          <div className="space-y-2">
                            <Formulario acao={concluirPrazo} classeBotao="underline" className="flex items-center"
                              botao={<>{p.concluido_em ? "Reabrir" : "Marcar como realizado"}<span className="sr-only">: {p.descricao}</span></>}>
                              <input type="hidden" name="orgao" value={slug} />
                              <input type="hidden" name="prazo" value={p.id} />
                              {p.concluido_em && <input type="hidden" name="reabrir" value="1" />}
                            </Formulario>
                            {!p.concluido_em && (
                              <details>
                                <summary className="cursor-pointer underline">Alterar data<span className="sr-only">: {p.descricao}</span></summary>
                                <Formulario acao={alterarPrazo} botao="Salvar nova data" className="mt-2 space-y-2">
                                  <input type="hidden" name="orgao" value={slug} />
                                  <input type="hidden" name="prazo" value={p.id} />
                                  <Campo id={`vence-${p.id}`} name="vence_em" rotulo="Nova data" type="date" defaultValue={p.vence_em} required />
                                  <Campo id={`just-${p.id}`} name="justificativa" rotulo="Justificativa" required minLength={3} />
                                </Formulario>
                              </details>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-2 text-texto-suave">Nenhum prazo ou atividade além do prazo principal.</p>}
        {!doc.publicado_em && !doc.arquivado_em && (
          <AlertasPrazo slug={slug} documentoId={id} usuarioId={usuario.id} prazoPrincipal={doc.prazo} atividades={prazos ?? []} />
        )}
        {podeEditar && (
          <details className="mt-3 max-w-3xl rounded border border-borda p-4">
            <summary className="cursor-pointer font-semibold">Incluir prazo ou atividade</summary>
            <Formulario acao={criarPrazo} botao="Incluir" className="mt-3 space-y-3">
              {ocultos}
              <Campo id="descricao" rotulo="Atividade" required maxLength={300} />
              <div className="grid gap-3 sm:grid-cols-3">
                <Campo id="prazo-ativ" name="prazo" rotulo="Vencimento" type="date" />
                <Campo id="prazo-dias-ativ" name="prazo_dias" rotulo="ou em quantos dias" type="number" min={1} max={365} />
                <CampoSelecao id="prazo-contagem-ativ" name="prazo_contagem" rotulo="Contagem" defaultValue="uteis"
                  opcoes={[{ valor: "uteis", rotulo: "Dias úteis" }, { valor: "corridos", rotulo: "Dias corridos" }]} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <CampoSelecao id="responsavel-ativ" name="responsavel_id" rotulo="Responsável" vazio="Sem responsável" opcoes={opcoesPessoa} />
                <CampoSelecao id="setor-ativ" name="setor_id" rotulo="Setor" vazio="Sem setor"
                  opcoes={setoresArvore.map((x) => ({ valor: x.id, rotulo: `${"— ".repeat(x.nivel)}${x.nome} (${x.sigla})` }))} />
              </div>
            </Formulario>
          </details>
        )}
      </section>

      {podeEditar && !doc.arquivado_em && destinos.length > 0 && (
        <section aria-labelledby="titulo-tramitar" className="mt-8 rounded border border-borda bg-fundo-suave p-5">
          <h2 id="titulo-tramitar" className="text-xl font-semibold">Tramitar</h2>
          {!podePublicar && (
            <p className="mt-1 text-sm text-texto-suave">Etapas de conclusão (publicação) ficam com gestores e administradores.</p>
          )}
          {bloqueadas.length > 0 && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer">Etapas indisponíveis agora ({bloqueadas.length})</summary>
              <ul className="mt-1 list-disc pl-5">
                {bloqueadas.map((e) => <li key={e.id}>{e.nome}: {bloqueio.get(e.id)}</li>)}
              </ul>
            </details>
          )}
          <Formulario acao={tramitarDocumento} botao="Tramitar" className="mt-3 max-w-2xl space-y-4">
            {ocultos}
            <CamposTramitar sigiloso={nivel === "sigiloso"} pessoas={opcoesPessoa}
              setores={setoresArvore.map((x) => ({ valor: x.id, rotulo: `${"— ".repeat(x.nivel)}${x.nome} (${x.sigla})` }))}
              resultados={resultados.filter((x) => x.ativo).map((x) => ({ valor: x.id, rotulo: x.nome }))}
              etapas={destinos.map((e) => ({
                id: e.id,
                rotulo: `${e.ordem}. ${e.nome}${e.natureza !== "andamento" ? ` · ${rotuloNatureza[e.natureza]}` : ""}${e.obrigatoria ? " · obrigatória" : ""}`,
                escolherSetor: !!e.escolher_setor, pedeResultado: !!e.pede_resultado,
                prazoDias: e.prazo_dias ?? null, prazoUteis: e.prazo_uteis ?? true,
                despacho: e.modelo_id ? textoModelo.get(e.modelo_id) ?? null : null,
              }))} />
            <ArquivosOrdenaveis id="arquivo-despacho" rotulo="Anexos do despacho (opcional)" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.odt,.xls,.xlsx,.ods"
              ajuda="Ficam ligados a esta movimentação no histórico, na ordem da lista. Até 4 MB cada." />
          </Formulario>
        </section>
      )}

      {podeEditar && (
        <GestaoProtocolo slug={slug} documentoId={doc.id} externo={externo}
          assuntoAtual={assuntoAtual?.nome ?? null} assuntoAtualId={doc.assunto_id}
          assuntos={assuntos.filter((a) => a.ativo).map((a) => ({ valor: a.id, rotulo: a.pai_id ? `— ${a.nome}` : a.nome }))}
          encerradoEm={doc.encerrado_em} encerradoPor={doc.encerrado_por ? nomes.get(doc.encerrado_por) ?? null : null}
          concluido={!!doc.publicado_em || !!doc.arquivado_em}
          representacoes={(representacoes ?? []) as unknown as Representacao[]} verCompleto={completo} />
      )}

      {externo && (
        <AtendimentoRequerente slug={slug} documentoId={doc.id} forma={doc.forma_abertura as FormaAbertura}
          perfil={perfilExterno as PerfilExterno | null} interacoes={(interacoes ?? []) as Interacao[]}
          anexos={(anexos ?? []).filter((a) => a.interacao_id)} avaliacao={avaliacao}
          podeResponder={podeEditar && !doc.arquivado_em} verCompleto={completo} />
      )}

      {(() => {
        // pedidos externos pendentes sem PDF congelado (a versão base vem logo após o pedido)
        const alvos = [...new Set((pedidosAssin ?? []).filter((p) => p.externo && p.situacao === "pendente"
          && !(versoesPdf ?? []).some((v) => v.anexo_id === p.anexo_id)).map((p) => p.anexo_id as string | null))];
        return alvos.length > 0 && podeEditar ? <PrepararPdfExterno slug={slug} documentoId={doc.id} alvos={alvos} /> : null;
      })()}
      <AssinaturasDocumento slug={slug} documentoId={doc.id} usuarioId={usuario.id} versoes={(versoesPdf ?? []) as VersaoPdf[]}
        pedidos={((pedidosAssin ?? []) as Omit<PedidoAssinatura, "nome">[]).map((p) => ({
          ...p, nome: p.externo ? `${nomeExterno.get(p.usuario_id) ?? "Usuário externo"} (externo)` : equipe.find((e) => e.usuario_id === p.usuario_id)?.nome ?? "Usuário",
        }))}
        assinaturas={(assinaturasFeitas ?? []) as AssinaturaFeita[]}
        anexosPdf={(anexos ?? []).filter((a) => !a.interacao_id && (a.tipo_mime === "application/pdf" || a.nome_arquivo.toLowerCase().endsWith(".pdf")))}
        pessoas={[...opcoesPessoa.map((o) => ({ ...o, grupo: "Servidores" })), ...externosAssinatura]} podePedir={podeEditar && !doc.arquivado_em} />

      {(tipo.destinatario_externo || (envios ?? []).length > 0) && (
        <EnvioExterno slug={slug} documentoId={doc.id} envios={(envios ?? []) as EnvioOficio[]} respostas={(respostasOficio ?? []) as RespostaOficio[]}
          contatos={(contatos ?? []) as ContatoEnvio[]} emailPronto={emailConfigurado()}
          podeEnviar={podeEditar && tipo.destinatario_externo && !doc.arquivado_em && !doc.privado && doc.nivel_acesso !== "sigiloso"} />
      )}

      <RecebimentosLai slug={slug} documentoId={doc.id} esic={!!orgao.tipo_esic_id && doc.tipo_id === orgao.tipo_esic_id}
        prorrogacao={prorrogacao as Prorrogacao | null} recebimentos={(recebimentos ?? []) as Recebimento[]}
        podeEditar={podeEditar && !doc.arquivado_em} aberto={!doc.publicado_em && !doc.arquivado_em && !doc.encerrado_em} />

      <SetoresEnvolvidos slug={slug} documentoId={doc.id} envolvidos={(envolvidos ?? []) as Envolvido[]}
        meusSetores={permissoes.acessoTotal ? config.setores.map((x) => x.id) : ((meusSetores ?? []) as string[])}
        setores={setoresArvore} podeEditar={podeEditar} arquivado={!!doc.arquivado_em} privado={doc.privado}
        informativa={doc.informativa} circular={tipo.destinos_multiplos} respostas={(respostas ?? []) as Resposta[]} />

      <Formulario acao={alternarSilencio} classeBotao="underline text-sm" className="mt-4"
        botao={silencio ? "Voltar a receber avisos deste documento" : "Não receber avisos de novas movimentações deste documento"}>
        {ocultos}
        <input type="hidden" name="silenciar" value={silencio ? "nao" : "sim"} />
      </Formulario>

      {nivel === "sigiloso" && (
        <section aria-labelledby="titulo-acesso" className="mt-8 rounded border border-borda p-5">
          <h2 id="titulo-acesso" className="text-xl font-semibold">Quem pode ver este documento</h2>
          <p className="text-sm text-texto-suave">
            Documento sigiloso: além das pessoas abaixo, só o autor ({doc.criado_por ? nomes.get(doc.criado_por) ?? "—" : "sistema"}) e o responsável atual.
          </p>
          <ul className="mt-3 space-y-2">
            {(acessos ?? []).map((a) => (
              <li key={a.usuario_id} className="flex flex-wrap items-center gap-3">
                {nomes.get(a.usuario_id) ?? "—"}
                <span className="text-sm text-texto-suave">desde {formatarDataHora(a.criado_em)}</span>
                {podeEditar && a.usuario_id !== usuario.id && (
                  <Formulario acao={revogarAcesso} botao={<>Revogar<span className="sr-only"> acesso de {nomes.get(a.usuario_id)}</span></>}
                    classeBotao="text-erro underline" className="flex items-center gap-2">
                    {ocultos}
                    <input type="hidden" name="usuario_id" value={a.usuario_id} />
                  </Formulario>
                )}
              </li>
            ))}
            {(acessos ?? []).length === 0 && <li className="text-texto-suave">Nenhuma pessoa autorizada além do autor e do responsável.</li>}
          </ul>
          {doc.privado && <p className="mt-3 text-sm">Comunicação privada: a lista de acesso não pode ser ampliada.</p>}
          {podeEditar && !doc.privado && (
            <Formulario acao={concederAcesso} botao="Autorizar" className="mt-4 flex max-w-xl flex-wrap items-end gap-3">
              {ocultos}
              <div className="min-w-64 flex-1">
                <CampoSelecao id="acesso_usuario" name="usuario_id" rotulo="Autorizar pessoa" vazio="Escolha"
                  opcoes={opcoesPessoa.filter((p) => !autorizados.has(p.valor) && p.valor !== doc.criado_por)} required />
              </div>
            </Formulario>
          )}
        </section>
      )}

      <section id="arvore" aria-labelledby="titulo-arvore" className="mt-8">
        <h2 id="titulo-arvore" className="text-xl font-semibold">Árvore do processo</h2>
        <p className="mt-1 max-w-3xl text-texto-suave">
          PDF único, paginado e em ordem cronológica, com o documento (na versão assinada, quando houver), despachos, manifestações,
          anexos, notas e referências. Arquivos que não viram PDF ficam listados com o link do original.
        </p>
        <form method="get" action={`/${slug}/pdf/processo/${doc.id}`} target="_blank" className="mt-3 max-w-3xl space-y-3">
          <fieldset>
            <legend className="font-semibold">Gêneros incluídos</legend>
            <div className="mt-1 grid gap-1 sm:grid-cols-2">
              {Object.entries(GENEROS_ARVORE).map(([valor, rotulo]) => (
                <label key={valor} className="flex items-center gap-2"><input type="checkbox" name="genero" value={valor} defaultChecked /> {rotulo}</label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2"><input type="checkbox" name="comprimido" value="1" /> Versão comprimida (imagens reduzidas, arquivo menor)</label>
          <button type="submit" className="rounded border border-borda px-4 py-2 font-semibold">Gerar árvore em PDF</button>
        </form>
      </section>

      <ClassificacaoDocumento slug={slug} orgaoId={orgao.id} documentoId={doc.id} classificacaoId={doc.classificacao_id ?? null} origem={doc.classificacao_origem ?? null} />
      <VinculosDocumento slug={slug} orgaoId={orgao.id} documentoId={doc.id} tipos={config.tipos} podeEditar={podeEditar} termo={termoVinculo} />

      <section aria-labelledby="titulo-historico" className="mt-8">
        <h2 id="titulo-historico" className="text-xl font-semibold">Histórico de tramitação</h2>
        {podeEditar && (
          <details className="mt-2">
            <summary className="cursor-pointer underline">Registrar nota interna</summary>
            <Formulario acao={registrarNota} botao="Registrar nota" className="mt-2 max-w-2xl space-y-3">
              {ocultos}
              <CampoTexto id="nota" rotulo="Nota interna" rows={3} required minLength={2}
                ajuda="Fica no histórico e na árvore do processo, sem tramitar. Não aparece na consulta pública nem para o requerente." />
            </Formulario>
          </details>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Movimentações do documento {titulo}, da mais antiga para a mais recente</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Nº</th>
                <th scope="col" className="pr-3">Data e hora</th>
                <th scope="col" className="pr-3">Movimentação e etapa</th>
                <th scope="col" className="pr-3">Setor e responsável</th>
                <th scope="col" className="pr-3">Despacho</th>
                <th scope="col">Quem movimentou</th>
              </tr>
            </thead>
            <tbody>
              {(historico ?? []).map((h) => (
                <tr key={h.id} className="border-b border-borda align-top">
                  <td className="py-2 pr-3 font-semibold">{h.numero}</td>
                  <td className="pr-3 whitespace-nowrap">{formatarDataHora(h.criado_em)}</td>
                  <td className="pr-3"><span className="font-semibold">{rotuloMovimentacao[h.tipo] ?? h.tipo}</span><span className="block">{h.etapa_nome}</span></td>
                  <td className="pr-3">
                    {h.setor_nome ?? "—"}
                    {h.usuario_destino_nome && <span className="block">{h.usuario_destino_nome}</span>}
                    {h.prazo && <span className="block text-texto-suave">prazo {formatarData(`${h.prazo}T12:00:00-03:00`)}</span>}
                  </td>
                  <td className="pr-3 whitespace-pre-line">
                    {h.despacho ?? "—"}
                    {(anexosDespacho.get(h.id) ?? []).map((a) => (
                      <a key={a.id} href={`/${slug}/anexos/${a.id}`} className="block">📎 {a.nome_arquivo}</a>
                    ))}
                  </td>
                  <td>
                    {h.usuario_id ? nomes.get(h.usuario_id) ?? "—" : "Sistema"}
                    {h.setor_usuario_nome && <span className="block text-texto-suave">{h.setor_usuario_nome}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="titulo-leituras" className="mt-8">
        <h2 id="titulo-leituras" className="text-xl font-semibold">Leituras</h2>
        {(leituras ?? []).length ? (
          <table className="mt-3 w-full max-w-3xl border-collapse text-left text-sm">
            <caption className="sr-only">Quem abriu o documento e quando</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Pessoa</th>
                <th scope="col" className="pr-3">Primeira leitura</th>
                <th scope="col">Última leitura</th>
              </tr>
            </thead>
            <tbody>
              {leituras!.map((l) => (
                <tr key={l.usuario_id} className="border-b border-borda">
                  <td className="py-2 pr-3">{nomes.get(l.usuario_id) ?? "—"}</td>
                  <td className="pr-3">{formatarDataHora(l.primeira_em)}</td>
                  <td>{formatarDataHora(l.ultima_em)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-2 text-texto-suave">Ninguém abriu ainda.</p>}
      </section>

      {(papel === "administrador" || papel === "superadmin") && !doc.publicado_em && (
        <section aria-labelledby="titulo-excluir" className="mt-10 border-t border-borda pt-6">
          <h2 id="titulo-excluir" className="text-lg font-semibold">Excluir documento</h2>
          <p className="text-sm text-texto-suave">O número de protocolo não é reaproveitado e a exclusão fica na auditoria.</p>
          <Formulario acao={excluirDocumento} botao="Excluir definitivamente" classeBotao="mt-2 rounded border border-erro px-4 py-2 font-semibold text-erro" className="mt-2">
            {ocultos}
          </Formulario>
        </section>
      )}
    </>
  );
}

// Texto puro do modelo (o despacho é texto simples).
function textoSimples(html: string | null) {
  if (!html) return null;
  return html.replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim() || null;
}

function diasDesde(quando: string) {
  const dias = Math.floor((Date.now() - new Date(quando).getTime()) / 86_400_000);
  return dias <= 0 ? "hoje" : dias === 1 ? "há 1 dia" : `há ${dias} dias`;
}

const rotuloSituacaoAnexo = { pendente: "Pendente de avaliação", aprovado: "Aprovado", reprovado: "Reprovado" } as const;
