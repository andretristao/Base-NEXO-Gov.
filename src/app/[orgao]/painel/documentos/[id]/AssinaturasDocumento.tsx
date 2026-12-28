import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { formatarDataHora } from "@/lib/protocolo";
import { encerrarSolicitacao, solicitarAssinaturas } from "../../assinaturas/actions";

export type VersaoPdf = { id: string; anexo_id: string | null; versao: number; sha256: string; tamanho: number; origem: string; criado_em: string };
export type PedidoAssinatura = {
  id: string; anexo_id: string | null; usuario_id: string; nome: string; funcao: string; ordem: number; modalidade: string;
  situacao: "pendente" | "assinada" | "recusada" | "cancelada"; motivo: string | null; prazo: string | null; solicitado_em: string; concluido_em: string | null;
  externo?: boolean;
};
export type AssinaturaFeita = { id: string; solicitacao_id: string | null; anexo_id: string | null; nome: string; cpf: string | null; funcao: string | null; modalidade: string; criado_em: string; certificado: { emissor?: string } | null };

const rotuloSituacao = { pendente: "Pendente", assinada: "Assinada", recusada: "Recusada", cancelada: "Cancelada" } as const;
const rotuloModalidade: Record<string, string> = { qualquer: "Avançada ou qualificada", avancada: "Avançada", qualificada: "Qualificada (ICP-Brasil)" };
const LINHAS = 4;

// Assinaturas do documento e dos anexos PDF (req. 139-145): pedidos com ordem e função,
// situação de cada um, versões assinadas para baixar e elementos de verificação.
export function AssinaturasDocumento({ slug, documentoId, usuarioId, versoes, pedidos, assinaturas, anexosPdf, pessoas, podePedir }: {
  slug: string; documentoId: string; usuarioId: string; versoes: VersaoPdf[]; pedidos: PedidoAssinatura[]; assinaturas: AssinaturaFeita[];
  anexosPdf: { id: string; nome_arquivo: string }[]; pessoas: { valor: string; rotulo: string; grupo?: string }[]; podePedir: boolean;
}) {
  const nomeAlvo = (anexo: string | null) => anexo ? `Anexo ${anexosPdf.find((a) => a.id === anexo)?.nome_arquivo ?? ""}` : "Documento";
  const alvos = [null, ...new Set([...versoes, ...pedidos].map((x) => x.anexo_id).filter(Boolean))] as (string | null)[];
  const minhaVez = pedidos.some((p) => p.usuario_id === usuarioId && p.situacao === "pendente");
  const ocultos = (
    <>
      <input type="hidden" name="orgao" value={slug} />
      <input type="hidden" name="id" value={documentoId} />
    </>
  );

  return (
    <section aria-labelledby="titulo-assinaturas" className="mt-8 rounded border border-borda p-5">
      <h2 id="titulo-assinaturas" className="text-xl font-semibold">Assinaturas</h2>
      {minhaVez && (
        <p className="mt-2 font-semibold">Há assinatura sua pendente aqui. <Link href={`/${slug}/painel/assinaturas`}>Assinar em Minhas assinaturas</Link></p>
      )}

      {alvos.map((alvo) => {
        const doAlvo = pedidos.filter((p) => p.anexo_id === alvo);
        const vs = versoes.filter((v) => v.anexo_id === alvo);
        const feitas = assinaturas.filter((a) => a.anexo_id === alvo);
        if (!doAlvo.length && !vs.length) return null;
        const ultima = vs[vs.length - 1];
        return (
          <div key={alvo ?? "doc"} className="mt-4">
            <h3 className="font-semibold">{nomeAlvo(alvo)}</h3>
            {doAlvo.length > 0 && (
              <table className="mt-2 w-full border-collapse text-left text-sm">
                <caption className="sr-only">Pedidos de assinatura: {nomeAlvo(alvo)}</caption>
                <thead>
                  <tr className="border-b border-borda">
                    <th scope="col" className="py-2 pr-3">Ordem</th>
                    <th scope="col" className="pr-3">Signatário e função</th>
                    <th scope="col" className="pr-3">Modalidade</th>
                    <th scope="col" className="pr-3">Situação</th>
                    <th scope="col"><span className="sr-only">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  {doAlvo.map((p) => {
                    const feita = feitas.find((a) => a.solicitacao_id === p.id);
                    return (
                      <tr key={p.id} className="border-b border-borda align-top">
                        <td className="py-2 pr-3">{p.ordem}º</td>
                        <td className="pr-3">{p.nome}<span className="block text-texto-suave">{p.funcao}</span></td>
                        <td className="pr-3">{rotuloModalidade[p.modalidade]}</td>
                        <td className="pr-3">
                          <strong>{rotuloSituacao[p.situacao]}</strong>
                          {p.concluido_em && <span className="block text-texto-suave">{formatarDataHora(p.concluido_em)}</span>}
                          {feita && <span className="block text-texto-suave">{feita.modalidade === "qualificada" ? `Certificado ICP-Brasil${feita.certificado?.emissor ? ` (${feita.certificado.emissor})` : ""}` : "Assinatura avançada"}</span>}
                          {p.motivo && <span className="block">Motivo: {p.motivo}</span>}
                          {p.situacao === "pendente" && p.prazo && <span className="block text-texto-suave">Prazo {p.prazo.split("-").reverse().join("/")}</span>}
                        </td>
                        <td>
                          {p.situacao === "pendente" && podePedir && (
                            <details>
                              <summary className="cursor-pointer underline">Cancelar<span className="sr-only"> pedido de {p.nome}</span></summary>
                              <Formulario acao={encerrarSolicitacao} botao="Cancelar pedido" className="mt-2 space-y-2">
                                {ocultos}
                                <input type="hidden" name="solicitacao" value={p.id} />
                                <input type="hidden" name="situacao" value="cancelada" />
                                <Campo id={`motivo-${p.id}`} name="motivo" rotulo="Motivo" required minLength={3} />
                              </Formulario>
                            </details>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {ultima && (
              <p className="mt-2 text-sm">
                Versão assinada {ultima.versao} ({formatarDataHora(ultima.criado_em)}):{" "}
                <a href={`/${slug}/assinados/${ultima.id}?ver=1`}>abrir PDF</a> · <a href={`/${slug}/assinados/${ultima.id}`}>baixar</a> ·{" "}
                <a href={`/${slug}/assinados/${ultima.id}/evidencias`}>elementos de verificação (JSON)</a>
                <span className="block break-all text-texto-suave">SHA-256 {ultima.sha256}</span>
              </p>
            )}
          </div>
        );
      })}
      {!pedidos.length && !versoes.length && <p className="mt-2 text-texto-suave">Nenhuma assinatura pedida.</p>}
      {versoes.some((v) => v.anexo_id === null) && (
        <p className="mt-2 text-sm text-texto-suave">O conteúdo do documento está congelado desde a primeira assinatura; alterações exigem novo documento.</p>
      )}

      {podePedir && (
        <details className="mt-4">
          <summary className="cursor-pointer font-semibold">Pedir assinaturas</summary>
          <Formulario acao={solicitarAssinaturas} botao="Pedir assinaturas" className="mt-3 max-w-4xl space-y-4">
            {ocultos}
            <div className="grid gap-4 sm:grid-cols-2">
              <CampoSelecao id="assin-alvo" name="anexo_id" rotulo="O que será assinado" defaultValue=""
                opcoes={[{ valor: "", rotulo: "O documento (PDF/A gerado pelo sistema)" }, ...anexosPdf.map((a) => ({ valor: a.id, rotulo: `Anexo PDF: ${a.nome_arquivo}` }))]} />
              <Campo id="assin-prazo" name="prazo" rotulo="Prazo (opcional)" type="date" />
            </div>
            <fieldset>
              <legend className="font-semibold">Signatários</legend>
              <p className="text-sm text-texto-suave">Mesma ordem = assinam em qualquer sequência; ordens diferentes = cada um só assina depois dos anteriores.
                Usuários externos assinam pela Central de Atendimento, com 2FA ou certificado ICP-Brasil, e recebem só o PDF a assinar.</p>
              <div className="mt-2 space-y-3">
                {Array.from({ length: LINHAS }, (_, i) => (
                  <div key={i} className="grid gap-3 rounded border border-borda p-3 sm:grid-cols-[2fr_1.5fr_6rem_1.5fr]">
                    <CampoSelecao id={`assin-pessoa-${i}`} name="signatario" rotulo={`Signatário ${i + 1}`} vazio={i === 0 ? undefined : "Nenhum"}
                      defaultValue={i === 0 ? pessoas[0]?.valor ?? "" : ""} opcoes={pessoas} required={i === 0} />
                    <Campo id={`assin-funcao-${i}`} name="funcao" rotulo="Função ou condição" placeholder="Ex.: Diretor-Presidente" />
                    <Campo id={`assin-ordem-${i}`} name="ordem" rotulo="Ordem" type="number" min={1} max={50} defaultValue={i + 1} />
                    <CampoSelecao id={`assin-modalidade-${i}`} name="modalidade" rotulo="Modalidade" defaultValue="qualquer"
                      opcoes={Object.entries(rotuloModalidade).map(([valor, rotulo]) => ({ valor, rotulo }))} />
                  </div>
                ))}
              </div>
            </fieldset>
          </Formulario>
        </details>
      )}
    </section>
  );
}
