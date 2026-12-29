import type { Metadata } from "next";
import { configuracaoPsc } from "@/lib/assinatura/psc";
import Link from "next/link";
import { Campo, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { encerrarSolicitacao } from "./actions";
import { PainelAssinaturas, type ItemFila } from "./PainelAssinaturas";

export const metadata: Metadata = { title: "Minhas assinaturas" };

const FILTROS = { pendente: "Pendentes", assinada: "Assinadas", recusada: "Recusadas", cancelada: "Canceladas" } as const;
type Filtro = keyof typeof FILTROS;
type Linha = {
  id: string; documento_id: string; anexo_id: string | null; funcao: string; ordem: number; modalidade: ItemFila["modalidade"];
  situacao: Filtro; motivo: string | null; prazo: string | null; solicitado_em: string; concluido_em: string | null;
  documentos: { numero: number; ano: number; assunto: string; tipos_documento: { sigla: string } } | null; anexos: { nome_arquivo: string } | null;
};

// Fila de assinaturas do usuário (req. 144, 148-151): pendentes na vez dele, em lote, e histórico.
export default async function MinhasAssinaturas({ params, searchParams }: PageProps<"/[orgao]/painel/assinaturas">) {
  const { orgao: slug } = await params;
  const bruto = String((await searchParams).situacao ?? "pendente");
  const filtro: Filtro = bruto in FILTROS ? (bruto as Filtro) : "pendente";
  const { orgao, usuario } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const { data } = await supabase.from("solicitacoes_assinatura")
    .select("id, documento_id, anexo_id, funcao, ordem, modalidade, situacao, motivo, prazo, solicitado_em, concluido_em, documentos(numero, ano, assunto, tipos_documento(sigla)), anexos(nome_arquivo)")
    .eq("orgao_id", orgao.id).eq("usuario_id", usuario.id).eq("situacao", filtro)
    .order(filtro === "pendente" ? "solicitado_em" : "concluido_em", { ascending: filtro === "pendente" }).limit(200);
  const linhas = (data ?? []) as unknown as Linha[];

  // Na vez: nenhum pedido de ordem menor ainda pendente no mesmo documento/anexo.
  let anteriores: { documento_id: string; anexo_id: string | null; ordem: number }[] = [];
  if (filtro === "pendente" && linhas.length) {
    const { data: outros } = await supabase.from("solicitacoes_assinatura").select("documento_id, anexo_id, ordem")
      .in("documento_id", [...new Set(linhas.map((l) => l.documento_id))]).eq("situacao", "pendente");
    anteriores = outros ?? [];
  }
  const naVez = (l: Linha) => !anteriores.some((o) => o.documento_id === l.documento_id && o.anexo_id === l.anexo_id && o.ordem < l.ordem);
  const rotulo = (l: Linha) => `${l.documentos ? `${l.documentos.tipos_documento.sigla} nº ${l.documentos.numero}/${l.documentos.ano} · ${l.documentos.assunto}` : "Documento"}${l.anexos ? ` (anexo ${l.anexos.nome_arquivo})` : ""} · ${l.funcao}`;

  return (
    <>
      <h1 className="text-2xl font-bold">Minhas assinaturas</h1>
      <nav aria-label="Filtrar assinaturas" className="mt-4 flex flex-wrap gap-2">
        {Object.entries(FILTROS).map(([valor, nome]) => (
          <Link key={valor} href={`?situacao=${valor}`} aria-current={valor === filtro ? "page" : undefined}
            className={`rounded border px-3 py-1 no-underline ${valor === filtro ? "border-primaria bg-primaria text-white" : "border-borda"}`}>{nome}</Link>
        ))}
      </nav>

      {filtro === "pendente" ? (
        <>
            <PainelAssinaturas slug={slug} nuvem={configuracaoPsc().ativo} itens={linhas.map((l) => ({ id: l.id, rotulo: rotulo(l), modalidade: l.modalidade, naVez: naVez(l) }))} />
            {linhas.length > 0 && <section aria-labelledby="titulo-pendentes" className="mt-8">
              <h2 id="titulo-pendentes" className="text-xl font-semibold">Conferir antes de assinar</h2>
              <table className="mt-2 w-full border-collapse text-left text-sm">
                <caption className="sr-only">Pedidos de assinatura pendentes</caption>
                <thead>
                  <tr className="border-b border-borda">
                    <th scope="col" className="py-2 pr-3">Documento</th>
                    <th scope="col" className="pr-3">Pedido em</th>
                    <th scope="col" className="pr-3">Prazo</th>
                    <th scope="col">Recusar</th>
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l) => (
                    <tr key={l.id} className="border-b border-borda align-top">
                      <td className="py-2 pr-3"><Link href={`/${slug}/painel/documentos/${l.documento_id}`}>{rotulo(l)}</Link>
                        {!l.anexo_id && <span className="block"><a href={`/${slug}/pdf/documento/${l.documento_id}`}>Ver o PDF que será assinado</a></span>}</td>
                      <td className="pr-3">{formatarDataHora(l.solicitado_em)}</td>
                      <td className="pr-3">{l.prazo ? l.prazo.split("-").reverse().join("/") : "—"}</td>
                      <td>
                        <details>
                          <summary className="cursor-pointer underline">Recusar<span className="sr-only"> {rotulo(l)}</span></summary>
                          <Formulario acao={encerrarSolicitacao} botao="Recusar assinatura" className="mt-2 space-y-2">
                            <input type="hidden" name="orgao" value={slug} />
                            <input type="hidden" name="id" value={l.documento_id} />
                            <input type="hidden" name="solicitacao" value={l.id} />
                            <input type="hidden" name="situacao" value="recusada" />
                            <Campo id={`motivo-${l.id}`} name="motivo" rotulo="Motivo" required minLength={3} />
                          </Formulario>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>}
          </>
      ) : (
        <table className="mt-4 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Pedidos de assinatura: {FILTROS[filtro].toLowerCase()}</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Documento</th>
              <th scope="col" className="pr-3">Data</th>
              <th scope="col">Observação</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.id} className="border-b border-borda">
                <td className="py-2 pr-3"><Link href={`/${slug}/painel/documentos/${l.documento_id}`}>{rotulo(l)}</Link></td>
                <td className="pr-3">{formatarDataHora(l.concluido_em ?? l.solicitado_em)}</td>
                <td>{l.motivo ?? "—"}</td>
              </tr>
            ))}
            {!linhas.length && <tr><td colSpan={3} className="py-3 text-texto-suave">Nada por aqui.</td></tr>}
          </tbody>
        </table>
      )}
    </>
  );
}
