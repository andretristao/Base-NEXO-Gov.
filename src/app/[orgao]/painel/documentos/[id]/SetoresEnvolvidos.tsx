import { CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { SeletorSetores, type SetorOpcao } from "@/components/SeletorSetores";
import { formatarDataHora } from "@/lib/protocolo";
import { arquivarNoSetor, darCiencia, encaminharSetores, movimentarNoSetor, responderCircular } from "../actions";

export type Envolvido = {
  setor_id: string; nome: string; sigla: string; papel: string; situacao: string;
  ciente_em: string | null; concluido_em: string | null; arquivado_em: string | null; destino_id: string | null;
};

export type Resposta = {
  id: string; setor_nome: string | null; autor_nome: string | null; texto: string; restrita: boolean; criado_em: string;
};

const rotuloPapel: Record<string, string> = {
  atual: "Setor atual", destino: "Destino", remetente: "Remetente", tramitou: "Tramitou",
};

// Setores envolvidos com situação individual, ações do setor de quem está vendo,
// encaminhamento simultâneo e (na circular) respostas abertas ou restritas.
export function SetoresEnvolvidos({
  slug, documentoId, envolvidos, meusSetores, setores, podeEditar, arquivado, privado, informativa, circular, respostas,
}: {
  slug: string; documentoId: string; envolvidos: Envolvido[]; meusSetores: string[]; setores: SetorOpcao[];
  podeEditar: boolean; arquivado: boolean; privado: boolean; informativa: boolean; circular: boolean; respostas: Resposta[];
}) {
  const meus = new Set(meusSetores);
  const ondeAtuo = envolvidos.filter((e) => meus.has(e.setor_id) && (e.destino_id || e.papel === "atual"));
  const pendentes = envolvidos.filter((e) => e.situacao === "pendente").length;
  const ocultos = (
    <>
      <input type="hidden" name="orgao" value={slug} />
      <input type="hidden" name="id" value={documentoId} />
    </>
  );

  return (
    <section aria-labelledby="titulo-envolvidos" className="mt-8">
      <h2 id="titulo-envolvidos" className="text-xl font-semibold">Setores envolvidos</h2>
      <p className="text-sm text-texto-suave">
        {pendentes > 0
          ? `${pendentes} setor(es) com providência pendente. O documento só é arquivado quando todos concluírem.`
          : "Nenhum setor com providência pendente."}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full max-w-4xl border-collapse text-left text-sm">
          <caption className="sr-only">Setores envolvidos no documento e situação de cada um</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Setor</th>
              <th scope="col" className="pr-3">Participação</th>
              <th scope="col" className="pr-3">Situação</th>
              <th scope="col" className="pr-3">Ciência</th>
              <th scope="col">Conclusão</th>
            </tr>
          </thead>
          <tbody>
            {envolvidos.map((e) => (
              <tr key={e.setor_id} className="border-b border-borda">
                <td className="py-2 pr-3">{e.nome} ({e.sigla})</td>
                <td className="pr-3">{rotuloPapel[e.papel] ?? e.papel}</td>
                <td className={`pr-3 font-semibold ${e.situacao === "pendente" ? "text-erro" : ""}`}>{e.situacao}</td>
                <td className="pr-3">{e.ciente_em ? formatarDataHora(e.ciente_em) : e.destino_id ? "Pendente" : "—"}</td>
                <td>{e.concluido_em ? formatarDataHora(e.concluido_em) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {podeEditar && !arquivado && ondeAtuo.map((e) => (
        <div key={e.setor_id} className="mt-4 max-w-3xl rounded border border-borda bg-fundo-suave p-4">
          <h3 className="font-semibold">Pelo setor {e.nome} ({e.sigla})</h3>
          <div className="mt-2 flex flex-wrap gap-4">
            {e.destino_id && !e.ciente_em && (
              <Formulario acao={darCiencia} botao="Dar ciência" classeBotao="rounded border border-borda px-3 py-1 font-semibold">
                <input type="hidden" name="orgao" value={slug} />
                <input type="hidden" name="destino" value={e.destino_id} />
              </Formulario>
            )}
            {e.destino_id && (
              <Formulario acao={arquivarNoSetor} botao={e.arquivado_em ? "Voltar para a caixa do setor" : "Arquivar na caixa do setor"}
                classeBotao="rounded border border-borda px-3 py-1 font-semibold">
                <input type="hidden" name="orgao" value={slug} />
                <input type="hidden" name="destino" value={e.destino_id} />
                <input type="hidden" name="arquivar" value={e.arquivado_em ? "nao" : "sim"} />
              </Formulario>
            )}
            {e.destino_id && e.concluido_em && (
              <Formulario acao={movimentarNoSetor} botao="Reabrir a parte do setor" classeBotao="underline">
                {ocultos}
                <input type="hidden" name="setor_id" value={e.setor_id} />
                <input type="hidden" name="acao" value="reabrir" />
              </Formulario>
            )}
          </div>
          {!informativa && !(e.destino_id && e.concluido_em) && (
            <Formulario acao={movimentarNoSetor} botao="Registrar" className="mt-3 space-y-3">
              {ocultos}
              <input type="hidden" name="setor_id" value={e.setor_id} />
              <CampoSelecao id={`acao-${e.setor_id}`} name="acao" rotulo="Tipo de movimentação" defaultValue="despacho"
                opcoes={[{ valor: "despacho", rotulo: "Despacho" }, { valor: "resposta", rotulo: "Resposta" }]} />
              <CampoTexto id={`texto-${e.setor_id}`} name="texto" rotulo="Texto" rows={3} />
              {e.destino_id && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="concluir" /> Concluir a parte deste setor
                </label>
              )}
            </Formulario>
          )}
        </div>
      ))}

      {podeEditar && !arquivado && !privado && !informativa && (
        <details className="mt-4 max-w-3xl rounded border border-borda p-4">
          <summary className="cursor-pointer font-semibold">Encaminhar também a outros setores</summary>
          <p className="mt-1 text-sm text-texto-suave">O documento continua no setor atual. Cada setor escolhido trata a sua parte e conclui individualmente.</p>
          <Formulario acao={encaminharSetores} botao="Encaminhar" className="mt-3 space-y-3">
            {ocultos}
            <SeletorSetores nome="setores" legenda="Setores" setores={setores} />
            <CampoTexto id="despacho-encaminhar" name="despacho" rotulo="Despacho" rows={3} />
          </Formulario>
        </details>
      )}

      {circular && (
        <div className="mt-6">
          <h3 className="text-lg font-semibold">Respostas à circular</h3>
          {informativa ? (
            <p className="text-sm text-texto-suave">Circular meramente informativa: não admite respostas nem encaminhamento.</p>
          ) : (
            <>
              <ul className="mt-2 space-y-3">
                {respostas.map((r) => (
                  <li key={r.id} className="rounded border border-borda p-3">
                    <p className="text-sm text-texto-suave">
                      {r.autor_nome ?? "—"}{r.setor_nome ? ` · ${r.setor_nome}` : ""} · {formatarDataHora(r.criado_em)}
                      {r.restrita && <span className="ml-2 rounded border border-borda px-1">restrita ao setor remetente</span>}
                    </p>
                    <p className="mt-1 whitespace-pre-line">{r.texto}</p>
                  </li>
                ))}
                {respostas.length === 0 && <li className="text-texto-suave">Nenhuma resposta visível para você.</li>}
              </ul>
              {podeEditar && !arquivado && (
                <Formulario acao={responderCircular} botao="Responder" className="mt-3 max-w-3xl space-y-3">
                  {ocultos}
                  <CampoTexto id="resposta" rotulo="Sua resposta" rows={3} required />
                  <CampoSelecao id="visibilidade" rotulo="Quem vê a resposta" defaultValue="aberta"
                    opcoes={[
                      { valor: "aberta", rotulo: "Aberta: todos os setores envolvidos" },
                      { valor: "restrita", rotulo: "Restrita: só eu e o setor remetente" },
                    ]} />
                </Formulario>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
