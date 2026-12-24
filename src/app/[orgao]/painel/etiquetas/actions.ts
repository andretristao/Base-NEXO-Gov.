"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

export async function salvarEtiqueta(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor"]);
  const id = String(dados.get("id") ?? "");
  const nome = String(dados.get("nome") ?? "").trim();
  const cor = String(dados.get("cor") ?? "#1f4e79");
  if (!nome) return { erro: "Informe o nome." };
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("etiquetas").update({ nome, cor }).eq("id", id).eq("orgao_id", orgao.id)
    : await supabase.from("etiquetas").insert({ orgao_id: orgao.id, nome, cor });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: id ? "Etiqueta salva." : "Etiqueta criada." };
}

export async function excluirEtiqueta(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor"]);
  const supabase = await createClient();
  const { error } = await supabase.from("etiquetas").delete().eq("id", String(dados.get("id") ?? "")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Etiqueta excluída." };
}
