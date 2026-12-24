import { CampoTexto, Formulario } from "@/components/Formulario";
import { tamanhoLegivel } from "@/lib/arquivos";
import { formatarDocumentoPessoa, ROTULO_ABERTURA, type FormaAbertura, type PerfilExterno } from "@/lib/central";
import { mascararCpf } from "@/lib/dados-pessoais";
import { formatarDataHora } from "@/lib/protocolo";
import { responderRequerente } from "../actions";

export type Interacao = {
  id: number; lado: "externo" | "interno"; autor_nome: string; setor_nome: string | null; texto: string; criado_em: string; lida_requerente_em: string | null;
};
type Anexo = { id: string; nome_arquivo: string; tamanho: number | null; interacao_id: number | null };

// Atendimento ao usuário externo dentro do documento: quem pediu, mensagens trocadas com
// anexos, resposta direta ao requerente (req. 124, 132) e a avaliação recebida (req. 061).
export function AtendimentoRequerente({ slug, documentoId, forma, perfil, interacoes, anexos, avaliacao, podeResponder, verCompleto }: {
  slug: string;
  documentoId: string;
  forma: FormaAbertura;
  perfil: PerfilExterno | null;
  interacoes: Interacao[];
  anexos: Anexo[];
  avaliacao: { nota: number; comentario: string | null; criado_em: string } | null;
  podeResponder: boolean;
  verCompleto: boolean;
}) {
  const documento = perfil
    ? (verCompleto ? formatarDocumentoPessoa(perfil.documento) : perfil.tipo === "pf" ? mascararCpf(perfil.documento) : formatarDocumentoPessoa(perfil.documento))
    : "";
  return (
    <section aria-labelledby="titulo-requerente" className="mt-8 rounded border border-orgao p-5">
      <h2 id="titulo-requerente" className="text-xl font-semibold">Atendimento ao requerente</h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        <div><dt className="text-sm text-texto-suave">Requerente</dt><dd className="font-semibold">{perfil?.nome ?? "—"}</dd></div>
        <div><dt className="text-sm text-texto-suave">{perfil?.tipo === "pj" ? "CNPJ" : "CPF"}</dt><dd>{documento || "—"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Forma de abertura</dt><dd>{ROTULO_ABERTURA[forma]}</dd></div>
        {perfil && <div><dt className="text-sm text-texto-suave">Contato</dt><dd>{perfil.email}{perfil.telefone ? ` · ${perfil.telefone}` : ""}</dd></div>}
        {perfil?.municipio && <div><dt className="text-sm text-texto-suave">Município</dt><dd>{perfil.municipio}/{perfil.uf}</dd></div>}
        {avaliacao && (
          <div><dt className="text-sm text-texto-suave">Avaliação do atendimento</dt>
            <dd><strong>{avaliacao.nota} de 5</strong>{avaliacao.comentario ? ` · “${avaliacao.comentario}”` : ""}</dd></div>
        )}
      </dl>

      <h3 className="mt-5 font-semibold">Mensagens com o requerente</h3>
      {interacoes.length ? (
        <ol className="mt-2 space-y-3">
          {interacoes.map((i) => {
            const arquivos = anexos.filter((a) => a.interacao_id === i.id);
            return (
              <li key={i.id} className={`rounded border p-3 ${i.lado === "externo" ? "border-borda bg-fundo-suave" : "border-borda sm:ml-12"}`}>
                <p className="text-sm">
                  <strong>{i.lado === "externo" ? `${i.autor_nome} (requerente)` : `${i.autor_nome}${i.setor_nome ? ` · ${i.setor_nome}` : ""}`}</strong>
                  <span className="text-texto-suave"> · {formatarDataHora(i.criado_em)}</span>
                  {i.lado === "interno" && <span className="text-texto-suave"> · {i.lida_requerente_em ? `lida em ${formatarDataHora(i.lida_requerente_em)}` : "ainda não lida"}</span>}
                </p>
                <p className="mt-1 whitespace-pre-line">{i.texto}</p>
                {arquivos.length > 0 && (
                  <ul className="mt-2 text-sm">
                    {arquivos.map((a) => (
                      <li key={a.id}><a href={`/${slug}/anexos/${a.id}`}>{a.nome_arquivo}</a> <span className="text-texto-suave">{tamanhoLegivel(a.tamanho)}</span></li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      ) : <p className="mt-1 text-texto-suave">Nenhuma mensagem trocada.</p>}

      {podeResponder && (
        <Formulario acao={responderRequerente} botao="Enviar resposta ao requerente" className="mt-4 max-w-3xl space-y-3">
          <input type="hidden" name="orgao" value={slug} />
          <input type="hidden" name="id" value={documentoId} />
          <CampoTexto id="resposta-requerente" name="resposta" rotulo="Resposta ou exigência ao requerente" rows={4} required
            ajuda="O requerente vê esta mensagem na Central de Atendimento. Despachos internos ficam no histórico e não aparecem para ele." />
          <div>
            <label htmlFor="arquivo-requerente" className="block font-semibold">Anexos para o requerente</label>
            <input id="arquivo-requerente" name="arquivo" type="file" multiple className="mt-1 block" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.odt" />
          </div>
        </Formulario>
      )}
    </section>
  );
}
