import "server-only";
import { createClient } from "@/lib/supabase/server";
import { arvoreSetores } from "@/lib/protocolo";

// Plano de Classificação de Documentos (req. 161-164).
export type Classificacao = {
  id: string; pai_id: string | null; codigo: string; descricao: string; observacao: string | null;
  ativo: boolean; desativado_em: string | null; desativado_motivo: string | null;
};

export async function carregarClassificacoes(orgaoId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("classificacoes")
    .select("id, pai_id, codigo, descricao, observacao, ativo, desativado_em, desativado_motivo")
    .eq("orgao_id", orgaoId).order("codigo");
  return (data ?? []) as Classificacao[];
}

// Ordena em árvore pelo código (o "nome" da árvore é o código, que já define a ordem).
export function arvoreClassificacao(lista: Classificacao[]) {
  return arvoreSetores(lista.map((c) => ({ ...c, nome: c.codigo })));
}

export const rotuloClassificacao = (c: Pick<Classificacao, "codigo" | "descricao">) => `${c.codigo} – ${c.descricao}`;

export function opcoesClassificacao(lista: Classificacao[], somenteAtivas = true) {
  return arvoreClassificacao(lista)
    .filter((c) => !somenteAtivas || c.ativo)
    .map((c) => ({ valor: c.id, rotulo: `${"— ".repeat(c.nivel)}${rotuloClassificacao(c)}${c.ativo ? "" : " (desativada)"}` }));
}
