import { CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { carregarClassificacoes, opcoesClassificacao, rotuloClassificacao } from "@/lib/classificacao";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { reclassificarDocumento } from "../actions";

type Historico = {
  id: number; anterior_rotulo: string | null; nova_rotulo: string | null; origem: string; justificativa: string;
  usuario_nome: string | null; criado_em: string;
};

const rotuloOrigem: Record<string, string> = {
  manual: "escolhida no registro", regra: "aplicada por regra no registro", reclassificacao: "reclassificação", lote: "aplicada aos documentos anteriores",
};

// Classificação documental do documento e reclassificação com justificativa (req. 164).
export async function ClassificacaoDocumento({ slug, orgaoId, documentoId, classificacaoId, origem }: {
  slug: string; orgaoId: string; documentoId: string; classificacaoId: string | null; origem: string | null;
}) {
  const supabase = await createClient();
  const [plano, { data: hist }, { data: pode }] = await Promise.all([
    carregarClassificacoes(orgaoId),
    supabase.from("classificacao_historico")
      .select("id, anterior_rotulo, nova_rotulo, origem, justificativa, usuario_nome, criado_em").eq("documento_id", documentoId).order("id"),
    supabase.rpc("pode_reclassificar", { p_documento: documentoId }),
  ]);
  if (!plano.length && !classificacaoId) return null;
  const atual = plano.find((c) => c.id === classificacaoId);
  const historico = (hist ?? []) as Historico[];
  const opcoes = opcoesClassificacao(plano).filter((o) => o.valor !== classificacaoId);

  return (
    <section aria-labelledby="titulo-classificacao" className="mt-8">
      <h2 id="titulo-classificacao" className="text-xl font-semibold">Classificação documental</h2>
      <p className="mt-2">
        {atual ? <><strong>{rotuloClassificacao(atual)}</strong>{!atual.ativo && " (código desativado)"}</> : "Sem classificação."}
        {atual && origem && <span className="text-texto-suave"> · {rotuloOrigem[origem] ?? origem}</span>}
      </p>
      {historico.length > 0 && (
        <table className="mt-3 w-full border-collapse text-left text-sm">
          <caption className="text-left font-semibold">Alterações da classificação</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-1 pr-3">Data e hora</th>
              <th scope="col" className="py-1 pr-3">Anterior</th>
              <th scope="col" className="py-1 pr-3">Nova</th>
              <th scope="col" className="py-1 pr-3">Responsável</th>
              <th scope="col" className="py-1">Justificativa</th>
            </tr>
          </thead>
          <tbody>
            {historico.map((h) => (
              <tr key={h.id} className="border-b border-borda align-top">
                <td className="py-1 pr-3">{formatarDataHora(h.criado_em)}</td>
                <td className="py-1 pr-3">{h.anterior_rotulo ?? "Sem classificação"}</td>
                <td className="py-1 pr-3">{h.nova_rotulo}{h.origem === "lote" && " (procedimento em lote)"}</td>
                <td className="py-1 pr-3">{h.usuario_nome}</td>
                <td className="py-1">{h.justificativa}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pode && opcoes.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer underline">Reclassificar</summary>
          <Formulario acao={reclassificarDocumento} botao="Reclassificar" className="mt-2 max-w-2xl space-y-3">
            <input type="hidden" name="orgao" value={slug} />
            <input type="hidden" name="documento" value={documentoId} />
            <CampoSelecao id="classificacao_id" rotulo="Nova classificação" vazio="Escolha" opcoes={opcoes} required />
            <CampoTexto id="justificativa" rotulo="Justificativa" required minLength={5} rows={2} />
          </Formulario>
        </details>
      )}
    </section>
  );
}
