// Estatísticas públicas do e-SIC (req. 092): só contagens agregadas, sem dados pessoais.
import { createClient } from "@/lib/supabase/server";

export type LinhaEsic = {
  mes: string; assunto: string; setor: string; situacao: string; total: number;
  respondidos_no_prazo: number; respondidos_fora_prazo: number; prorrogados: number;
  dias_resposta_soma: number; dias_resposta_qtd: number;
};

export type FiltroEsic = { de?: string; ate?: string; assunto?: string; setor?: string; situacao?: string };

const DATA = /^\d{4}-\d{2}-\d{2}$/;

export function lerFiltroEsic(busca: Record<string, string | string[] | undefined>): FiltroEsic {
  const v = (k: string) => (typeof busca[k] === "string" ? (busca[k] as string).trim() : "");
  return {
    de: DATA.test(v("de")) ? v("de") : undefined,
    ate: DATA.test(v("ate")) ? v("ate") : undefined,
    assunto: v("assunto") || undefined,
    setor: v("setor") || undefined,
    situacao: v("situacao") || undefined,
  };
}

export async function carregarEsic(orgaoId: string, filtro: FiltroEsic) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("esic_estatisticas", { p_orgao: orgaoId, p_de: filtro.de ?? null, p_ate: filtro.ate ?? null });
  const todas = (data ?? []) as LinhaEsic[];
  const linhas = todas.filter((l) =>
    (!filtro.assunto || l.assunto === filtro.assunto) && (!filtro.setor || l.setor === filtro.setor) && (!filtro.situacao || l.situacao === filtro.situacao));
  return {
    linhas,
    opcoes: {
      assuntos: [...new Set(todas.map((l) => l.assunto))].sort(),
      setores: [...new Set(todas.map((l) => l.setor))].sort(),
      situacoes: [...new Set(todas.map((l) => l.situacao))].sort(),
    },
  };
}

// Soma por uma dimensão (assunto, setor, situação ou mês).
export function agrupar(linhas: LinhaEsic[], chave: "assunto" | "setor" | "situacao" | "mes") {
  const mapa = new Map<string, { total: number; noPrazo: number; foraPrazo: number; prorrogados: number; dias: number; respondidos: number }>();
  for (const l of linhas) {
    const g = mapa.get(l[chave]) ?? { total: 0, noPrazo: 0, foraPrazo: 0, prorrogados: 0, dias: 0, respondidos: 0 };
    g.total += l.total; g.noPrazo += l.respondidos_no_prazo; g.foraPrazo += l.respondidos_fora_prazo;
    g.prorrogados += l.prorrogados; g.dias += l.dias_resposta_soma; g.respondidos += l.dias_resposta_qtd;
    mapa.set(l[chave], g);
  }
  return [...mapa.entries()].map(([nome, g]) => ({ nome, ...g, media: g.respondidos ? g.dias / g.respondidos : null }))
    .sort((a, b) => (chave === "mes" ? b.nome.localeCompare(a.nome) : b.total - a.total));
}

export function nomeMes(iso: string) {
  const [a, m] = iso.split("-");
  const nomes = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  return `${nomes[Number(m) - 1]}/${a}`;
}
