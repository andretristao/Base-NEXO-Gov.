import { Formulario } from "@/components/Formulario";
import { PreencherFormulario } from "@/components/formularios/PreencherFormulario";
import { RespostasFormulario } from "@/components/formularios/RespostasFormulario";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import type { Formulario as FormularioConfig, FormularioPreenchido } from "@/lib/formularios-dados";
import type { Contexto } from "@/lib/formularios";
import { formatarDataHora } from "@/lib/protocolo";
import { salvarFormularioDocumento } from "../actions";

// Respostas do formulário do documento e, para o setor onde ele está, a edição dos campos
// de uso interno (num protocolo do cidadão, as respostas dele ficam só para leitura).
export function FormularioDocumento({ slug, documento, preenchidos, novo, podeEditar, verCompleto, contexto }: {
  slug: string;
  documento: string;
  preenchidos: FormularioPreenchido[];
  novo: FormularioConfig | null;
  podeEditar: boolean;
  verCompleto: boolean;
  contexto: Contexto;
}) {
  const mascarar = (t: string) => mascararDocumentos(t, verCompleto);
  return (
    <section aria-labelledby="titulo-formulario" className="mt-8">
      <h2 id="titulo-formulario" className="text-xl font-semibold">Formulário</h2>
      {preenchidos.map((f) => {
        const travados = f.origem === "externo" ? f.campos.filter((c) => (c.visibilidade ?? "todos") !== "interno").map((c) => c.id) : [];
        const editaveis = f.campos.some((c) => !travados.includes(c.id) && c.tipo !== "titulo" && c.tipo !== "informativo"
          && (c.visibilidade ?? "todos") !== "externo");
        return (
          <div key={f.id} className="mt-3 rounded border border-borda p-4">
            <h3 className="font-semibold">{f.nome}</h3>
            <p className="mb-3 text-sm text-texto-suave">
              {f.origem === "externo" ? "Preenchido pelo requerente na Central" : "Preenchido pela equipe"} em {formatarDataHora(f.preenchido_em)}
              {f.atualizado_em !== f.preenchido_em ? ` · atualizado em ${formatarDataHora(f.atualizado_em)}` : ""} · versão {f.versao} do formulário
            </p>
            <RespostasFormulario campos={f.campos} respostas={f.respostas} mascarar={mascarar} />
            {podeEditar && editaveis && f.formulario_id && (
              <details className="mt-4">
                <summary className="cursor-pointer font-semibold">{f.origem === "externo" ? "Preencher os campos de uso interno" : "Editar respostas"}</summary>
                <Formulario acao={salvarFormularioDocumento} botao="Salvar formulário" className="mt-3 max-w-3xl space-y-4">
                  <input type="hidden" name="orgao" value={slug} />
                  <input type="hidden" name="documento" value={documento} />
                  <input type="hidden" name="formulario_id" value={f.formulario_id} />
                  <PreencherFormulario campos={f.campos} publico="interno" contexto={contexto} inicial={f.respostas} travados={travados} prefixo={`df-${f.id.slice(0, 8)}`} />
                </Formulario>
              </details>
            )}
          </div>
        );
      })}
      {novo && (
        <div className="mt-3 rounded border border-borda p-4">
          <p>O assunto ou o tipo deste documento tem o formulário <strong>{novo.nome}</strong>, ainda não preenchido.</p>
          {podeEditar && (
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Preencher agora</summary>
              <Formulario acao={salvarFormularioDocumento} botao="Salvar formulário" className="mt-3 max-w-3xl space-y-4">
                <input type="hidden" name="orgao" value={slug} />
                <input type="hidden" name="documento" value={documento} />
                <input type="hidden" name="formulario_id" value={novo.id} />
                <PreencherFormulario campos={novo.campos} publico="interno" contexto={contexto} prefixo="df-novo" />
              </Formulario>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
