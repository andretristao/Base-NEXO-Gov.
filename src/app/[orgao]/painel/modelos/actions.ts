"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

const GESTAO = ["administrador", "gestor"] as const;

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}

export async function salvarModelo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...GESTAO]);
  const id = texto(dados, "id");
  const nome = texto(dados, "nome");
  if (!nome) return { erro: "Informe o nome do modelo." };
  const valores = {
    nome,
    tipo_id: texto(dados, "tipo_id") || null,
    setor_id: texto(dados, "setor_id") || null,
    assunto: texto(dados, "assunto") || null,
    // o texto guarda as quebras de linha como digitadas
    texto: String(dados.get("texto") ?? ""),
    ativo: dados.get("ativo") === "on",
  };

  const supabase = await createClient();
  const { error, count } = id
    ? await supabase.from("modelos_documento").update(valores, { count: "exact" }).eq("id", id).eq("orgao_id", orgao.id)
    : await supabase.from("modelos_documento").insert({ ...valores, orgao_id: orgao.id }, { count: "exact" });
  if (error) return { erro: error.code === "23505" ? "Já existe um modelo com esse nome." : mensagemErro(error) };
  if (!count) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA." };

  revalidatePath(`/${slug}/painel/modelos`);
  return { ok: id ? "Modelo salvo." : "Modelo incluído." };
}

export async function excluirModelo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...GESTAO]);
  const supabase = await createClient();
  const { error, count } = await supabase.from("modelos_documento").delete({ count: "exact" })
    .eq("id", texto(dados, "id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi excluído." };
  revalidatePath(`/${slug}/painel/modelos`);
  return { ok: "Modelo excluído." };
}
