import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { formatarData, identificacao, type TipoDocumento } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { desvincularDocumento, vincularDocumento } from "../actions";

const RELACOES = [
  { valor: "referencia", rotulo: "Referência" },
  { valor: "anterior", rotulo: "Processo anterior" },
  { valor: "apensado", rotulo: "Apensado" },
  { valor: "resposta", rotulo: "Em resposta a" },
] as const;
const rotuloRelacao: Record<string, string> = {
  ...Object.fromEntries(RELACOES.map((r) => [r.valor, r.rotulo])),
  complementar: "Documento complementar",
};

type Vinculo = { id: string; documento_id: string; vinculado_id: string; relacao: string; versao_id: string | null; observacao: string | null; criado_em: string };
type Doc = { id: string; protocolo: string; numero: number; ano: number; identificador: string | null; assunto: string; tipo_id: string };

// Vínculos com outros processos e documentos (req. 097) e geração de complementar (req. 096).
export async function VinculosDocumento({ slug, orgaoId, documentoId, tipos, podeEditar, termo }: {
  slug: string; orgaoId: string; documentoId: string; tipos: TipoDocumento[]; podeEditar: boolean; termo: string;
}) {
  const supabase = await createClient();
  const { data: vinculosBrutos } = await supabase.from("documento_vinculos")
    .select("id, documento_id, vinculado_id, relacao, versao_id, observacao, criado_em")
    .or(`documento_id.eq.${documentoId},vinculado_id.eq.${documentoId}`).order("criado_em");
  const vinculos = (vinculosBrutos ?? []) as Vinculo[];
  const { data: encontrados } = termo && podeEditar
    ? await supabase.rpc("buscar_para_vincular", { p_orgao: orgaoId, p_termo: termo })
    : { data: [] };
  const ligados = new Set(vinculos.flatMap((v) => [v.documento_id, v.vinculado_id]));
  const achados = (encontrados ?? []) as unknown[];
  const resultados = ((encontrados ?? []) as { id: string; rotulo: string; assunto: string; tipo: string }[])
    .filter((r) => r.id !== documentoId && !ligados.has(r.id));

  const outros = [...new Set(vinculos.map((v) => (v.documento_id === documentoId ? v.vinculado_id : v.documento_id)))];
  const [{ data: docs }, { data: versoes }] = await Promise.all([
    outros.length
      ? supabase.from("documentos").select("id, protocolo, numero, ano, identificador, assunto, tipo_id").in("id", outros)
      : Promise.resolve({ data: [] }),
    supabase.from("pdf_versoes").select("id, documento_id, versao, origem")
      .in("documento_id", [...outros, ...resultados.map((r) => r.id)].length ? [...outros, ...resultados.map((r) => r.id)] : ["00000000-0000-0000-0000-000000000000"])
      .is("anexo_id", null).order("versao"),
  ]);
  const porId = new Map(((docs ?? []) as Doc[]).map((d) => [d.id, d]));
  const sigla = new Map(tipos.map((t) => [t.id, t.sigla]));
  const versaoPorId = new Map((versoes ?? []).map((v) => [v.id as string, v.versao as number]));
  const versoesDe = (id: string) => (versoes ?? []).filter((v) => v.documento_id === id);

  return (
    <section id="vinculos" aria-labelledby="titulo-vinculos" className="mt-8">
      <h2 id="titulo-vinculos" className="text-xl font-semibold">Vínculos com outros processos e documentos</h2>
      {podeEditar && (
        <p className="mt-1">
          <Link href={`/${slug}/painel/documentos/novo?origem=${documentoId}`}>Gerar documento complementar</Link>
          <span className="text-sm text-texto-suave"> aproveitando os dados deste processo</span>
        </p>
      )}
      {vinculos.length ? (
        <ul className="mt-3 space-y-2">
          {vinculos.map((v) => {
            const saida = v.documento_id === documentoId;
            const outro = porId.get(saida ? v.vinculado_id : v.documento_id);
            const rotulo = outro ? `${identificacao(sigla.get(outro.tipo_id) ?? "", outro.numero, outro.ano, outro.identificador)} · protocolo ${outro.protocolo}` : "Documento sem acesso para você";
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-3 rounded border border-borda p-3">
                <span className="rounded border border-borda px-2 text-sm">
                  {saida ? rotuloRelacao[v.relacao] ?? v.relacao : `${rotuloRelacao[v.relacao] ?? v.relacao} (vínculo feito no outro documento)`}
                </span>
                {outro ? <Link href={`/${slug}/painel/documentos/${outro.id}`}>{rotulo}</Link> : <span>{rotulo}</span>}
                {outro && <span className="text-sm text-texto-suave">{outro.assunto}</span>}
                {v.versao_id && <span className="text-sm">Versão {versaoPorId.get(v.versao_id) ?? "—"} do PDF</span>}
                {v.observacao && <span className="text-sm">“{v.observacao}”</span>}
                <span className="text-sm text-texto-suave">{formatarData(v.criado_em)}</span>
                {podeEditar && saida && v.relacao !== "complementar" && (
                  <Formulario acao={desvincularDocumento} botao={<>Desfazer<span className="sr-only"> vínculo com {rotulo}</span></>} classeBotao="text-erro underline" className="">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="documento" value={documentoId} />
                    <input type="hidden" name="vinculo" value={v.id} />
                  </Formulario>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-2 text-texto-suave">Nenhum vínculo.</p>}

      {podeEditar && (
        <>
          <form method="get" action={`#vinculos`} className="mt-4 flex max-w-xl flex-wrap items-end gap-3">
            <div className="flex-1">
              <label htmlFor="vincular" className="block font-semibold">Procurar processo ou documento para vincular</label>
              <input id="vincular" name="vincular" defaultValue={termo} minLength={2} placeholder="Número, protocolo ou assunto"
                className="mt-1 w-full rounded border border-borda bg-fundo px-3 py-2" />
            </div>
            <button type="submit" className="rounded border border-borda px-4 py-2 font-semibold">Procurar</button>
          </form>
          {termo && (
            resultados.length ? (
              <ul className="mt-3 space-y-3" aria-label="Resultados para vincular">
                {resultados.map((r) => (
                  <li key={r.id} className="rounded border border-borda p-3">
                    <p><strong>{r.rotulo}</strong> · {r.tipo} · {r.assunto}</p>
                    <Formulario acao={vincularDocumento} botao={<>Vincular<span className="sr-only"> {r.rotulo}</span></>}
                      className="mt-2 grid items-end gap-3 sm:grid-cols-[1fr_1fr_2fr_auto]">
                      <input type="hidden" name="orgao" value={slug} />
                      <input type="hidden" name="documento" value={documentoId} />
                      <input type="hidden" name="vinculado_id" value={r.id} />
                      <CampoSelecao id={`relacao-${r.id}`} name="relacao" rotulo="Relação" opcoes={[...RELACOES]} defaultValue="referencia" />
                      <CampoSelecao id={`versao-${r.id}`} name="versao_id" rotulo="Versão referenciada" vazio="Como está agora"
                        opcoes={versoesDe(r.id).map((v) => ({ valor: v.id as string, rotulo: `Versão ${v.versao} do PDF${v.origem === "assinatura_qualificada" ? " (assinada)" : ""}` }))} />
                      <Campo id={`obs-${r.id}`} name="observacao" rotulo="Observação (opcional)" maxLength={500} />
                    </Formulario>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-texto-suave">{achados.length ? `Os documentos encontrados para “${termo}” já estão vinculados.` : `Nada encontrado para “${termo}” entre os documentos que você pode ver.`}</p>
          )}
        </>
      )}
    </section>
  );
}
