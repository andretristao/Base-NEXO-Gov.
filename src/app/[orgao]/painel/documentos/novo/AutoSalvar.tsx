"use client";

import { useEffect, useRef, useState } from "react";
import { salvarRascunho } from "../actions";

const CAMPOS_LISTA = ["destinos"];
const INTERVALO = 4000;

// Salvamento automático do rascunho enquanto o documento é redigido. Fica dentro do
// formulário: observa as alterações, grava a cada poucos segundos e guarda o id do
// rascunho num campo oculto (apagado quando o documento é protocolado).
export function AutoSalvar({ slug, tipoId, rascunhoInicial, versaoInicial, compartilhadoInicial, bloqueadoPor }: {
  slug: string;
  tipoId: string;
  rascunhoInicial?: string;
  versaoInicial?: number;
  compartilhadoInicial?: boolean;
  bloqueadoPor?: string | null;
}) {
  const marcador = useRef<HTMLSpanElement>(null);
  const [id, setId] = useState(rascunhoInicial ?? "");
  const [situacao, setSituacao] = useState(bloqueadoPor
    ? `Em edição por ${bloqueadoPor}. Suas alterações não serão salvas como rascunho até a outra pessoa sair.`
    : rascunhoInicial ? "Rascunho recuperado." : "O rascunho é salvo automaticamente enquanto você escreve.");
  const estado = useRef({ id: rascunhoInicial ?? "", versao: versaoInicial ?? 0, sujo: false, salvando: false, bloqueado: !!bloqueadoPor });

  useEffect(() => {
    const form = marcador.current?.closest("form");
    if (!form) return;

    function coletar(f: HTMLFormElement) {
      const dados: Record<string, unknown> = {};
      const fd = new FormData(f);
      for (const [k, v] of fd.entries()) {
        if (typeof v !== "string" || ["orgao", "tipo_id", "rascunho_id", "compartilhar"].includes(k) || k.startsWith("$")) continue;
        if (CAMPOS_LISTA.includes(k)) dados[k] = [...((dados[k] as string[]) ?? []), v];
        else dados[k] = v;
      }
      return { dados, compartilhar: fd.get("compartilhar") === "on" };
    }

    async function salvar() {
      const s = estado.current;
      if (!s.sujo || s.salvando || s.bloqueado || !form) return;
      s.salvando = true;
      s.sujo = false;
      const { dados, compartilhar } = coletar(form);
      const r = await salvarRascunho(slug, s.id || null, s.id ? s.versao : null, tipoId, String(dados.assunto ?? ""), dados, compartilhar);
      s.salvando = false;
      if (r.erro) {
        s.sujo = true;
        setSituacao(`Não foi possível salvar o rascunho: ${r.erro}`);
      } else if (r.conflito) {
        s.bloqueado = true;
        setSituacao(r.conflito === "em_edicao"
          ? `Em edição por ${r.editandoPor}. Suas alterações não foram salvas como rascunho.`
          : "Este rascunho foi alterado em outra janela. Recarregue a página para não sobrescrever.");
      } else if (r.id) {
        s.id = r.id;
        s.versao = r.versao ?? s.versao + 1;
        setId(r.id);
        setSituacao(`Rascunho salvo às ${new Intl.DateTimeFormat("pt-BR", { timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date())}.`);
      }
    }

    const marcar = () => { estado.current.sujo = true; };
    form.addEventListener("input", marcar);
    form.addEventListener("change", marcar);
    const relogio = window.setInterval(salvar, INTERVALO);
    return () => {
      form.removeEventListener("input", marcar);
      form.removeEventListener("change", marcar);
      window.clearInterval(relogio);
    };
  }, [slug, tipoId]);

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded border border-borda bg-fundo-suave px-4 py-2 text-sm">
      <span ref={marcador} role="status" aria-live="polite" className="font-semibold">{situacao}</span>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="compartilhar" defaultChecked={compartilhadoInicial} />
        Permitir que meu setor continue este rascunho
      </label>
      <input type="hidden" name="rascunho_id" value={id} />
    </div>
  );
}
