import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import {
  arvoreSetores, formatarData, formatarDataHora, formatarTamanho, identificacao, rotuloNatureza, rotuloNivel,
  rotuloPrazo, situacaoDocumento, situacaoPrazo, type NivelAcesso,
} from "@/lib/protocolo";
import { carregarConfiguracao, carregarLotacao, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import {
  concederAcesso, darCiencia, enviarAnexo, excluirDocumento, removerAnexo, revogarAcesso, salvarDocumento, tramitarDocumento,
} from "../actions";

export const metadata: Metadata = { title: "Documento" };

export default async function Documento({ params }: PageProps<"/[orgao]/painel/documentos/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao, papel, usuario } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();

  // Registra a leitura antes de ler (a própria abertura já conta).
  await supabase.rpc("registrar_leitura", { p_documento: id });

  const [{ data: doc }, { data: historico }, { data: anexos }, { data: destinosCirc }, { data: acessos }, { data: leituras }, config, equipe, lotacao] =
    await Promise.all([
      supabase.from("documentos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
      supabase.from("tramitacoes")
        .select("id, etapa_nome, setor_nome, despacho, usuario_id, usuario_destino_nome, prazo, criado_em")
        .eq("documento_id", id).order("id"),
      supabase.from("anexos").select("id, nome_arquivo, tamanho, tipo_mime, criado_em").eq("documento_id", id).order("criado_em"),
      supabase.from("documento_destinos").select("id, setor_id, ciente_em, ciente_por").eq("documento_id", id),
      supabase.from("documento_acessos").select("usuario_id, criado_em").eq("documento_id", id),
      supabase.from("leituras").select("usuario_id, primeira_em, ultima_em").eq("documento_id", id).order("primeira_em"),
      carregarConfiguracao(orgao.id),
      carregarPessoas(orgao.id),
      carregarLotacao(orgao.id, usuario.id),
    ]);
  if (!doc) notFound();

  const tipo = config.tipos.find((t) => t.id === doc.tipo_id)!;
  const etapaAtual = config.etapas.find((e) => e.id === doc.etapa_id);
  const setorAtual = config.setores.find((s) => s.id === doc.setor_id);
  const etapasFluxo = config.etapas.filter((e) => e.fluxo_id === tipo.fluxo_id);

  const ids = [...new Set([
    doc.criado_por, doc.responsavel_id,
    ...(historico ?? []).map((h) => h.usuario_id),
    ...(destinosCirc ?? []).map((d) => d.ciente_por),
    ...(acessos ?? []).map((a) => a.usuario_id),
    ...(leituras ?? []).map((l) => l.usuario_id),
  ].filter(Boolean))] as string[];
  const { data: pessoas } = ids.length
    ? await supabase.from("usuarios").select("id, nome, email").in("id", ids)
    : { data: [] };
  const nomes = new Map((pessoas ?? []).map((p) => [p.id, p.nome || p.email]));

  const podeEditar = papel !== "consulta";
  const podePublicar = papel === "superadmin" || papel === "administrador" || papel === "gestor";
  const emTramitacao = !doc.publicado_em && !doc.arquivado_em;
  const destinos = etapasFluxo.filter((e) =>
    doc.publicado_em ? e.natureza === "arquivamento" : podePublicar || e.natureza !== "conclusao",
  );
  const titulo = identificacao(tipo.sigla, doc.numero, doc.ano);
  const nivel = doc.nivel_acesso as NivelAcesso;
  const prazo = situacaoPrazo(doc.prazo);
  const gestao = papel === "superadmin" || papel === "administrador" || papel === "gestor";
  const setoresArvore = arvoreSetores(config.setores.filter((s) => s.ativo));
  const siglaSetor = new Map(config.setores.map((s) => [s.id, s.sigla]));
  const opcoesPessoa = equipe.map((p) => ({
    valor: p.usuario_id,
    rotulo: `${p.nome}${p.setor_id ? ` · ${siglaSetor.get(p.setor_id) ?? ""}` : ""}${p.cargo ? ` · ${p.cargo}` : ""}`,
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
        <Link href={`/${slug}/imprimir/documento/${doc.id}`} className="ml-auto">Imprimir ou salvar em PDF</Link>
      </div>
      <dl className="mt-4 grid gap-3 rounded border border-borda p-4 sm:grid-cols-3">
        <div><dt className="text-sm text-texto-suave">Protocolo</dt><dd className="font-semibold">{doc.protocolo}</dd></div>
        <div><dt className="text-sm text-texto-suave">Situação</dt><dd className="font-semibold">{situacaoDocumento(doc)}</dd></div>
        <div><dt className="text-sm text-texto-suave">Etapa atual</dt><dd className="font-semibold">{etapaAtual?.nome ?? "—"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Setor atual</dt><dd>{setorAtual ? `${setorAtual.nome} (${setorAtual.sigla})` : "—"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Responsável</dt><dd>{doc.responsavel_id ? nomes.get(doc.responsavel_id) ?? "—" : "Qualquer pessoa do setor"}</dd></div>
        <div>
          <dt className="text-sm text-texto-suave">Prazo</dt>
          <dd className={prazo === "vencido" ? "font-semibold text-erro" : ""}>
            {doc.prazo ? `${formatarData(`${doc.prazo}T12:00:00-03:00`)} · ${rotuloPrazo[prazo!]}` : "Sem prazo"}
          </dd>
        </div>
        {doc.destinatario && <div><dt className="text-sm text-texto-suave">Destinatário externo</dt><dd>{doc.destinatario}</dd></div>}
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
            <Campo id="interessado" rotulo="Autor ou interessado" defaultValue={doc.interessado ?? ""} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo id="prazo" rotulo="Prazo" type="date" defaultValue={doc.prazo ?? ""} />
              <CampoSelecao id="prioridade" rotulo="Prioridade" defaultValue={doc.prioridade}
                opcoes={[{ valor: "normal", rotulo: "Normal" }, { valor: "urgente", rotulo: "Urgente" }]} />
              <CampoSelecao id="nivel_acesso" rotulo="Nível de acesso" defaultValue={nivel}
                opcoes={Object.entries(rotuloNivel).map(([valor, rotulo]) => ({ valor, rotulo }))} />
            </div>
            <CampoTexto id="texto" rotulo="Texto" rows={14} defaultValue={doc.texto ?? ""} />
          </Formulario>
        ) : (
          <div className="mt-3 max-w-3xl space-y-3">
            <p><strong>Assunto:</strong> {doc.assunto}</p>
            {doc.interessado && <p><strong>Autor ou interessado:</strong> {doc.interessado}</p>}
            {doc.texto && <div className="whitespace-pre-line rounded border border-borda p-4">{doc.texto}</div>}
            {!emTramitacao && <p className="text-texto-suave">Documento concluído ou arquivado: o conteúdo não pode mais ser alterado.</p>}
          </div>
        )}
      </section>

      <section aria-labelledby="titulo-anexos" className="mt-8">
        <h2 id="titulo-anexos" className="text-xl font-semibold">Anexos</h2>
        {anexos?.length ? (
          <ul className="mt-3 space-y-2">
            {anexos.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3">
                <a href={`/${slug}/anexos/${a.id}`}>{a.nome_arquivo}</a>
                <span className="text-sm text-texto-suave">{formatarTamanho(a.tamanho)}</span>
                {(a.tipo_mime === "application/pdf" || a.tipo_mime?.startsWith("image/")) && (
                  <details className="w-full">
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
                {podeEditar && emTramitacao && (
                  <Formulario acao={removerAnexo} botao={<>Remover<span className="sr-only"> {a.nome_arquivo}</span></>}
                    classeBotao="text-erro underline" className="flex items-center gap-2">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="anexo" value={a.id} />
                  </Formulario>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-texto-suave">Nenhum anexo.</p>}
        {podeEditar && emTramitacao && (
          <Formulario acao={enviarAnexo} botao="Anexar" className="mt-4 max-w-xl space-y-3">
            {ocultos}
            <Campo id="arquivo" rotulo="Arquivo" type="file" ajuda="PDF, imagem ou documento de até 4 MB." required
              accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.odt,.xls,.xlsx,.ods" />
          </Formulario>
        )}
      </section>

      {podeEditar && !doc.arquivado_em && destinos.length > 0 && (
        <section aria-labelledby="titulo-tramitar" className="mt-8 rounded border border-borda bg-fundo-suave p-5">
          <h2 id="titulo-tramitar" className="text-xl font-semibold">Tramitar</h2>
          {!podePublicar && (
            <p className="mt-1 text-sm text-texto-suave">Etapas de conclusão (publicação) ficam com gestores e administradores.</p>
          )}
          <Formulario acao={tramitarDocumento} botao="Tramitar" className="mt-3 max-w-2xl space-y-4">
            {ocultos}
            <CampoSelecao id="etapa_id" rotulo="Enviar para a etapa" vazio="Escolha a etapa" required
              opcoes={destinos.map((e) => ({
                valor: e.id,
                rotulo: `${e.ordem}. ${e.nome}${e.natureza !== "andamento" ? ` · ${rotuloNatureza[e.natureza]}` : ""}`,
              }))} />
            <CampoSelecao id="setor_id" rotulo="Setor de destino" vazio="Setor padrão da etapa"
              opcoes={setoresArvore.map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }))} />
            <div className="grid gap-4 sm:grid-cols-2">
              <CampoSelecao id="usuario_id" rotulo="Responsável" vazio="Qualquer pessoa do setor" opcoes={opcoesPessoa}
                ajuda={nivel === "sigiloso" ? "Em documento sigiloso, o responsável passa a ter acesso." : undefined} />
              <Campo id="prazo" rotulo="Prazo para esta etapa" type="date" />
            </div>
            <CampoTexto id="despacho" rotulo="Despacho" rows={3} ajuda="Fica no histórico interno. Não aparece na consulta pública." />
          </Formulario>
        </section>
      )}

      {(destinosCirc?.length ?? 0) > 0 && (
        <section aria-labelledby="titulo-destinos" className="mt-8">
          <h2 id="titulo-destinos" className="text-xl font-semibold">Setores de destino e ciência</h2>
          <table className="mt-3 w-full max-w-3xl border-collapse text-left text-sm">
            <caption className="sr-only">Ciência de cada setor de destino</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Setor</th>
                <th scope="col" className="pr-3">Ciência</th>
                <th scope="col"><span className="sr-only">Ação</span></th>
              </tr>
            </thead>
            <tbody>
              {destinosCirc!.map((d) => {
                const setor = config.setores.find((s) => s.id === d.setor_id);
                const meu = lotacao.setor_id === d.setor_id || gestao;
                return (
                  <tr key={d.id} className="border-b border-borda">
                    <td className="py-2 pr-3">{setor ? `${setor.nome} (${setor.sigla})` : "—"}</td>
                    <td className="pr-3">
                      {d.ciente_em ? `${formatarDataHora(d.ciente_em)} por ${d.ciente_por ? nomes.get(d.ciente_por) ?? "—" : "—"}` : "Pendente"}
                    </td>
                    <td>
                      {!d.ciente_em && meu && (
                        <Formulario acao={darCiencia} botao={<>Dar ciência<span className="sr-only"> pelo setor {setor?.sigla}</span></>}
                          classeBotao="underline" className="flex items-center gap-2">
                          <input type="hidden" name="orgao" value={slug} />
                          <input type="hidden" name="destino" value={d.id} />
                        </Formulario>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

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
          {podeEditar && (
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

      <section aria-labelledby="titulo-historico" className="mt-8">
        <h2 id="titulo-historico" className="text-xl font-semibold">Histórico de tramitação</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Movimentações do documento {titulo}, da mais antiga para a mais recente</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Data e hora</th>
                <th scope="col" className="pr-3">Etapa</th>
                <th scope="col" className="pr-3">Setor e responsável</th>
                <th scope="col" className="pr-3">Despacho</th>
                <th scope="col">Responsável</th>
              </tr>
            </thead>
            <tbody>
              {(historico ?? []).map((h) => (
                <tr key={h.id} className="border-b border-borda align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatarDataHora(h.criado_em)}</td>
                  <td className="pr-3">{h.etapa_nome}</td>
                  <td className="pr-3">
                    {h.setor_nome ?? "—"}
                    {h.usuario_destino_nome && <span className="block">{h.usuario_destino_nome}</span>}
                    {h.prazo && <span className="block text-texto-suave">prazo {formatarData(`${h.prazo}T12:00:00-03:00`)}</span>}
                  </td>
                  <td className="pr-3 whitespace-pre-line">{h.despacho ?? "—"}</td>
                  <td>{h.usuario_id ? nomes.get(h.usuario_id) ?? "—" : "Sistema"}</td>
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
