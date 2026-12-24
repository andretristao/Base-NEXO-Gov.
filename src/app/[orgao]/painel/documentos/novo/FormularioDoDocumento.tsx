"use client";

import { useEffect, useState } from "react";
import { PreencherFormulario } from "@/components/formularios/PreencherFormulario";
import type { CampoFormulario, Contexto } from "@/lib/formularios";

// Mostra o formulário que vale para o documento: o do assunto escolhido ou, sem ele, o do tipo.
// Acompanha a troca do campo "Classificação do assunto" sem recarregar a página.
export function FormularioDoDocumento({ formularios, porAssunto, doTipo, contexto, campoAssunto = "assunto_id" }: {
  formularios: Record<string, { nome: string; descricao: string | null; campos: CampoFormulario[] }>;
  porAssunto: Record<string, string>;
  doTipo: string | null;
  contexto: Contexto;
  campoAssunto?: string;
}) {
  const [assunto, setAssunto] = useState("");
  useEffect(() => {
    const seletor = document.getElementById(campoAssunto) as HTMLSelectElement | null;
    if (!seletor) return;
    const ler = () => setAssunto(seletor.value);
    ler();
    seletor.addEventListener("change", ler);
    return () => seletor.removeEventListener("change", ler);
  }, [campoAssunto]);

  const id = (assunto && porAssunto[assunto]) || doTipo;
  const f = id ? formularios[id] : null;
  if (!id || !f) return null;
  return (
    <fieldset className="rounded border border-borda p-4">
      <legend className="px-1 text-lg font-semibold">{f.nome}</legend>
      {f.descricao && <p className="mb-3 text-texto-suave">{f.descricao}</p>}
      <PreencherFormulario key={id} campos={f.campos} publico="interno" contexto={contexto} />
    </fieldset>
  );
}
