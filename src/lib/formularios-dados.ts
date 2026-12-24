import "server-only";
import { cache } from "react";
import type { CampoFormulario, Respostas } from "@/lib/formularios";
import { createClient } from "@/lib/supabase/server";

export type Formulario = {
  id: string; nome: string; descricao: string | null; campos: CampoFormulario[]; versao: number; ativo: boolean; atualizado_em: string;
};

export type FormularioPreenchido = {
  id: string; formulario_id: string | null; nome: string; versao: number; campos: CampoFormulario[]; respostas: Respostas;
  origem: "interno" | "externo"; preenchido_em: string; atualizado_em: string;
};

export const carregarFormularios = cache(async (orgaoId: string): Promise<Formulario[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("formularios").select("id, nome, descricao, campos, versao, ativo, atualizado_em").eq("orgao_id", orgaoId).order("nome");
  return (data ?? []) as Formulario[];
});

export const carregarFormulario = cache(async (orgaoId: string, id: string): Promise<Formulario | null> => {
  const supabase = await createClient();
  const { data } = await supabase.from("formularios").select("id, nome, descricao, campos, versao, ativo, atualizado_em")
    .eq("orgao_id", orgaoId).eq("id", id).maybeSingle();
  return (data as Formulario | null) ?? null;
});

export async function carregarPreenchidos(documentoId: string): Promise<FormularioPreenchido[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("documento_formularios")
    .select("id, formulario_id, nome, versao, campos, respostas, origem, preenchido_em, atualizado_em")
    .eq("documento_id", documentoId).order("preenchido_em");
  return (data ?? []) as FormularioPreenchido[];
}
