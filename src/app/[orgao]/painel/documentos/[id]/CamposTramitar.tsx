"use client";

import { useRef, useState } from "react";
import { Campo, CampoSelecao, CampoTexto } from "@/components/Formulario";

export type EtapaDestino = {
  id: string;
  rotulo: string;
  escolherSetor: boolean;
  pedeResultado: boolean;
  prazoDias: number | null;
  prazoUteis: boolean;
  // texto do modelo de despacho da etapa, sem marcação
  despacho: string | null;
};
type Opcao = { valor: string; rotulo: string };

// Campos do formulário de tramitação que mudam conforme a etapa escolhida:
// setor obrigatório, resultado do processo, prazo padrão e despacho a partir do modelo.
export function CamposTramitar({ etapas, setores, pessoas, resultados, sigiloso }: {
  etapas: EtapaDestino[]; setores: Opcao[]; pessoas: Opcao[]; resultados: Opcao[]; sigiloso: boolean;
}) {
  const [etapaId, setEtapaId] = useState("");
  const despacho = useRef<HTMLTextAreaElement>(null);
  const ultimoModelo = useRef<string>("");
  const etapa = etapas.find((e) => e.id === etapaId);

  function escolher(id: string) {
    setEtapaId(id);
    const nova = etapas.find((e) => e.id === id);
    const campo = despacho.current;
    // só troca o texto se a pessoa ainda não escreveu nada além do modelo anterior
    if (campo && (campo.value.trim() === "" || campo.value === ultimoModelo.current)) {
      campo.value = nova?.despacho ?? "";
      ultimoModelo.current = nova?.despacho ?? "";
    }
  }

  return (
    <>
      <CampoSelecao id="etapa_id" rotulo="Enviar para a etapa" vazio="Escolha a etapa" required
        opcoes={etapas.map((e) => ({ valor: e.id, rotulo: e.rotulo }))} value={etapaId} onChange={(ev) => escolher(ev.target.value)} />
      {etapa?.prazoDias && (
        <p className="text-sm text-texto-suave">
          Prazo da etapa: {etapa.prazoDias} dia(s) {etapa.prazoUteis ? "úteis" : "corridos"} a partir do envio, se você não informar outro.
        </p>
      )}
      <CampoSelecao id="setor_id" rotulo={etapa?.escolherSetor ? "Setor de destino (obrigatório nesta etapa)" : "Setor de destino"}
        vazio={etapa?.escolherSetor ? "Escolha o setor" : "Setor padrão da etapa"} required={etapa?.escolherSetor} opcoes={setores} />
      {(etapa?.pedeResultado || resultados.length > 0) && (
        <CampoSelecao id="resultado_id" rotulo={etapa?.pedeResultado ? "Resultado do processo (obrigatório nesta etapa)" : "Resultado do processo"}
          vazio={etapa?.pedeResultado ? "Escolha o resultado" : "Sem resultado agora"} required={etapa?.pedeResultado} opcoes={resultados}
          ajuda={resultados.length === 0 ? "Cadastre os resultados em Configuração > Fluxos e etapas." : undefined} />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <CampoSelecao id="usuario_id" rotulo="Responsável" vazio="Qualquer pessoa do setor" opcoes={pessoas}
          ajuda={sigiloso ? "Em documento sigiloso, o responsável passa a ter acesso." : undefined} />
        <Campo id="prazo" rotulo="Prazo para esta etapa" type="date" />
      </div>
      <CampoTexto id="despacho" ref={despacho} rotulo="Despacho" rows={4}
        ajuda="Fica no histórico interno. Não aparece na consulta pública. Etapas com modelo já trazem o texto." />
    </>
  );
}
