import { Campo, CampoTexto, Formulario } from "@/components/Formulario";
import { formatarDia } from "@/lib/central";
import { formatarDataHora } from "@/lib/protocolo";
import { prorrogarEsic, registrarRecebimento } from "../actions";

export type Recebimento = {
  id: string; numero: number; descricao: string; quantidade: number; entregue_por: string;
  recebido_por_nome: string | null; setor_nome: string | null; recebido_em: string; observacao: string | null;
};
export type Prorrogacao = { dias: number; justificativa: string; vencimento_anterior: string; novo_vencimento: string; criado_em: string };

// Prorrogação da LAI no e-SIC (req. 090) e recebimento de documentos ou itens físicos (req. 189).
export function RecebimentosLai({ slug, documentoId, esic, prorrogacao, recebimentos, podeEditar, aberto }: {
  slug: string; documentoId: string; esic: boolean; prorrogacao: Prorrogacao | null;
  recebimentos: Recebimento[]; podeEditar: boolean; aberto: boolean;
}) {
  const ocultos = (
    <>
      <input type="hidden" name="orgao" value={slug} />
      <input type="hidden" name="id" value={documentoId} />
    </>
  );
  return (
    <>
      {esic && (
        <section aria-labelledby="titulo-lai" className="mt-8 rounded border border-borda p-5">
          <h2 id="titulo-lai" className="text-xl font-semibold">Prazo da Lei de Acesso à Informação</h2>
          <p className="mt-1 text-sm text-texto-suave">
            Resposta em até 20 dias corridos, prorrogáveis uma vez por até 10 dias com justificativa comunicada ao requerente (art. 11).
          </p>
          {prorrogacao ? (
            <p className="mt-2">
              Prorrogado em {formatarDataHora(prorrogacao.criado_em)} por {prorrogacao.dias} dias: de {formatarDia(prorrogacao.vencimento_anterior)} para{" "}
              <strong>{formatarDia(prorrogacao.novo_vencimento)}</strong>. Justificativa: {prorrogacao.justificativa}
            </p>
          ) : podeEditar && aberto ? (
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Prorrogar prazo</summary>
              <Formulario acao={prorrogarEsic} botao="Prorrogar prazo" className="mt-2 grid max-w-2xl gap-3 sm:grid-cols-[8rem_1fr]">
                {ocultos}
                <Campo id="lai-dias" name="dias" rotulo="Dias" type="number" min={1} max={10} defaultValue={10} required />
                <CampoTexto id="lai-justificativa" name="justificativa" rotulo="Justificativa ao requerente" rows={2} required minLength={10} />
              </Formulario>
            </details>
          ) : <p className="mt-2 text-texto-suave">Sem prorrogação.</p>}
        </section>
      )}

      <section aria-labelledby="titulo-recebimentos" className="mt-8">
        <h2 id="titulo-recebimentos" className="text-xl font-semibold">Recebimento de documentos e itens físicos</h2>
        {recebimentos.length ? (
          <table className="mt-3 w-full border-collapse text-left text-sm">
            <caption className="sr-only">Itens físicos recebidos neste protocolo</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Nº</th>
                <th scope="col" className="pr-3">Item</th>
                <th scope="col" className="pr-3">Entregue por</th>
                <th scope="col" className="pr-3">Recebido por</th>
                <th scope="col">Comprovante</th>
              </tr>
            </thead>
            <tbody>
              {recebimentos.map((r) => (
                <tr key={r.id} className="border-b border-borda">
                  <td className="py-2 pr-3">{r.numero}</td>
                  <td className="pr-3">{r.quantidade} × {r.descricao}{r.observacao ? <span className="block text-texto-suave">{r.observacao}</span> : null}</td>
                  <td className="pr-3">{r.entregue_por}</td>
                  <td className="pr-3">{r.recebido_por_nome ?? "—"}{r.setor_nome ? ` · ${r.setor_nome}` : ""}<span className="block text-texto-suave">{formatarDataHora(r.recebido_em)}</span></td>
                  <td><a href={`/${slug}/imprimir/recebimento/${r.id}`}>Imprimir<span className="sr-only"> comprovante nº {r.numero}</span></a></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-1 text-texto-suave">Nenhum item físico recebido.</p>}
        {podeEditar && (
          <details className="mt-3">
            <summary className="cursor-pointer font-semibold">Registrar recebimento</summary>
            <Formulario acao={registrarRecebimento} botao="Registrar recebimento" className="mt-2 grid max-w-3xl gap-3 sm:grid-cols-[2fr_6rem]">
              {ocultos}
              <Campo id="rec-descricao" name="descricao" rotulo="O que foi recebido" required placeholder="Ex.: original da certidão de casamento" />
              <Campo id="rec-quantidade" name="quantidade" rotulo="Quantidade" type="number" min={1} defaultValue={1} />
              <Campo id="rec-entregue" name="entregue_por" rotulo="Entregue por" required />
              <Campo id="rec-doc" name="entregue_por_documento" rotulo="CPF/CNPJ de quem entregou (opcional)" inputMode="numeric" />
              <Campo id="rec-obs" name="observacao" rotulo="Observação (opcional)" />
            </Formulario>
          </details>
        )}
      </section>
    </>
  );
}
