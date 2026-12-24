import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { formatarDia, formatarDocumentoPessoa } from "@/lib/central";
import { mascararCpf } from "@/lib/dados-pessoais";
import { formatarDataHora } from "@/lib/protocolo";
import { alterarAssunto, encerrarProtocolo, registrarRepresentacao, revogarRepresentacaoEquipe } from "../actions";

export type Representacao = {
  id: string; papel: "procurador" | "representante_legal" | "interessado"; documento_id: string | null; poderes: string | null;
  origem: "central" | "atendente"; comprovante: string | null; valido_ate: string | null; revogado_em: string | null;
  motivo_revogacao: string | null; criado_em: string; representante: { nome: string; documento: string } | null;
};

export const ROTULO_PAPEL: Record<Representacao["papel"], string> = {
  procurador: "Procurador",
  representante_legal: "Representante legal",
  interessado: "Terceiro interessado (só acompanha)",
};

// Ações de gestão do protocolo: troca de assunto com justificativa (req. 133), encerramento e
// reabertura (req. 125) e procuradores, representantes e interessados (req. 131).
export function GestaoProtocolo({ slug, documentoId, externo, assuntoAtual, assuntoAtualId, assuntos, encerradoEm, encerradoPor, concluido, representacoes, verCompleto }: {
  slug: string;
  documentoId: string;
  externo: boolean;
  assuntoAtual: string | null;
  assuntoAtualId: string | null;
  assuntos: { valor: string; rotulo: string }[];
  encerradoEm: string | null;
  encerradoPor: string | null;
  concluido: boolean;
  representacoes: Representacao[];
  verCompleto: boolean;
}) {
  const ocultos = (
    <>
      <input type="hidden" name="orgao" value={slug} />
      <input type="hidden" name="id" value={documentoId} />
    </>
  );
  const doc = (d: string) => (verCompleto || d.length > 11 ? formatarDocumentoPessoa(d) : mascararCpf(d));

  return (
    <section aria-labelledby="titulo-gestao" className="mt-8 rounded border border-borda p-5">
      <h2 id="titulo-gestao" className="text-xl font-semibold">Gestão do protocolo</h2>

      {encerradoEm && (
        <p className="mt-2 rounded border border-erro p-3">
          <strong>Protocolo encerrado</strong> em {formatarDataHora(encerradoEm)}{encerradoPor ? ` por ${encerradoPor}` : ""}.
          {externo ? " O requerente vê a situação, mas não pode enviar mensagens nem anexos." : ""}
        </p>
      )}

      {assuntoAtualId && !concluido && (
        <details className="mt-4">
          <summary className="cursor-pointer font-semibold">Alterar assunto</summary>
          <p className="mt-1 text-sm text-texto-suave">Assunto atual: {assuntoAtual ?? "—"}. A troca fica no histórico com a justificativa.</p>
          <Formulario acao={alterarAssunto} botao="Alterar assunto" className="mt-2 max-w-2xl space-y-3">
            {ocultos}
            <CampoSelecao id="novo_assunto" rotulo="Novo assunto" vazio="Sem classificação" required={false}
              opcoes={assuntos.filter((a) => a.valor !== assuntoAtualId)} />
            <CampoTexto id="justificativa-assunto" name="justificativa" rotulo="Justificativa" rows={2} required minLength={5} />
          </Formulario>
        </details>
      )}

      {!concluido && (
        <details className="mt-4">
          <summary className="cursor-pointer font-semibold">{encerradoEm ? "Reabrir protocolo" : "Encerrar protocolo"}</summary>
          <p className="mt-1 text-sm text-texto-suave">
            {encerradoEm
              ? "A reabertura devolve o protocolo à tramitação e libera as interações do requerente."
              : "O encerramento é definitivo até alguém reabrir com justificativa. Requerente e equipe deixam de interagir."}
          </p>
          <Formulario acao={encerrarProtocolo} botao={encerradoEm ? "Reabrir protocolo" : "Encerrar protocolo"} className="mt-2 max-w-2xl space-y-3">
            {ocultos}
            <input type="hidden" name="acao" value={encerradoEm ? "reabrir" : "encerrar"} />
            <CampoTexto id="justificativa-encerrar" name="justificativa" rotulo="Justificativa" rows={2} required minLength={5} />
          </Formulario>
        </details>
      )}

      {externo && (
        <>
          <h3 className="mt-6 font-semibold">Procuradores, representantes e interessados</h3>
          {representacoes.length ? (
            <ul className="mt-2 space-y-2">
              {representacoes.map((r) => {
                const vencida = r.valido_ate && r.valido_ate < new Date().toISOString().slice(0, 10);
                return (
                  <li key={r.id} className="rounded border border-borda p-3">
                    <p>
                      <strong>{r.representante?.nome ?? "—"}</strong>
                      {r.representante ? ` · ${doc(r.representante.documento)}` : ""} · {ROTULO_PAPEL[r.papel]}
                      {" · "}{r.documento_id ? "só este protocolo" : "todos os protocolos do requerente"}
                    </p>
                    <p className="text-sm text-texto-suave">
                      {r.origem === "central" ? "Autorizado pelo requerente na Central" : `Registrado pela equipe: ${r.comprovante}`}
                      {" · "}{formatarDataHora(r.criado_em)}
                      {r.valido_ate ? ` · válido até ${formatarDia(r.valido_ate)}` : ""}
                      {r.poderes ? ` · Poderes: ${r.poderes}` : ""}
                    </p>
                    {r.revogado_em ? (
                      <p className="text-sm font-semibold">Revogada em {formatarDataHora(r.revogado_em)}{r.motivo_revogacao ? ` · ${r.motivo_revogacao}` : ""}</p>
                    ) : vencida ? (
                      <p className="text-sm font-semibold">Vencida</p>
                    ) : (
                      <Formulario acao={revogarRepresentacaoEquipe} botao={<>Revogar<span className="sr-only"> representação de {r.representante?.nome}</span></>}
                        classeBotao="text-erro underline" className="mt-2 flex flex-wrap items-end gap-3">
                        {ocultos}
                        <input type="hidden" name="representacao" value={r.id} />
                        <Campo id={`motivo-${r.id}`} name="motivo" rotulo="Motivo da revogação" />
                      </Formulario>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : <p className="mt-1 text-texto-suave">Nenhuma representação cadastrada.</p>}

          {!concluido && (
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Registrar representação</summary>
              <p className="mt-1 text-sm text-texto-suave">
                O representante precisa ter conta na Central. Confira a procuração, contrato social ou termo antes de registrar.
              </p>
              <Formulario acao={registrarRepresentacao} botao="Registrar representação" className="mt-2 grid max-w-3xl gap-3 sm:grid-cols-2">
                {ocultos}
                <Campo id="rep-cpf" name="representante" rotulo="CPF/CNPJ do representante" required inputMode="numeric" />
                <CampoSelecao id="rep-papel" name="papel" rotulo="Tipo" required vazio="Escolha"
                  opcoes={Object.entries(ROTULO_PAPEL).map(([valor, rotulo]) => ({ valor, rotulo }))} />
                <CampoSelecao id="rep-abrangencia" name="abrangencia" rotulo="Vale para" defaultValue="este"
                  opcoes={[{ valor: "este", rotulo: "Só este protocolo" }, { valor: "todos", rotulo: "Todos os protocolos do requerente" }]} />
                <Campo id="rep-validade" name="valido_ate" rotulo="Válido até (opcional)" type="date" />
                <Campo id="rep-comprovante" name="comprovante" rotulo="Instrumento apresentado" required
                  ajuda="Ex.: procuração particular com firma reconhecida, anexada em 24/12." />
                <Campo id="rep-poderes" name="poderes" rotulo="Poderes (opcional)" />
              </Formulario>
            </details>
          )}
        </>
      )}
    </section>
  );
}
