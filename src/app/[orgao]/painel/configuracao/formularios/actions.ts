"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { conferirEstrutura } from "@/lib/formularios";
import { createClient } from "@/lib/supabase/server";

const texto = (dados: FormData, campo: string) => String(dados.get(campo) ?? "").trim();

export async function criarFormulario(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const nome = texto(dados, "nome");
  if (!nome) return { erro: "Dê um nome ao formulário." };
  const supabase = await createClient();
  const copiar = texto(dados, "copiar_de");
  let campos: unknown = [];
  if (copiar) {
    const { data } = await supabase.from("formularios").select("campos").eq("id", copiar).eq("orgao_id", orgao.id).maybeSingle();
    campos = data?.campos ?? [];
  }
  const { data, error } = await supabase.from("formularios")
    .insert({ orgao_id: orgao.id, nome, descricao: texto(dados, "descricao") || null, campos }).select("id").single();
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/configuracao/formularios`);
  redirect(`/${slug}/painel/configuracao/formularios/${data.id}`);
}

export async function salvarFormulario(slug: string, id: string, entrada: { nome: string; descricao: string; ativo: boolean; campos: unknown }) {
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const nome = String(entrada.nome ?? "").trim().slice(0, 200);
  if (!nome) return { erro: "Dê um nome ao formulário.", problemas: [] as string[] };
  const { campos, problemas } = conferirEstrutura(entrada.campos);
  if (problemas.length) return { erro: "Corrija os pontos abaixo antes de salvar.", problemas };
  const supabase = await createClient();
  const { error, count } = await supabase.from("formularios")
    .update({ nome, descricao: String(entrada.descricao ?? "").trim() || null, ativo: !!entrada.ativo, campos }, { count: "exact" })
    .eq("id", id).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error), problemas: [] };
  if (!count) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA.", problemas: [] };
  revalidatePath(`/${slug}/painel/configuracao/formularios`, "layout");
  return { ok: "Formulário salvo. Os documentos já preenchidos guardam a versão que usaram.", problemas: [] };
}

export async function excluirFormulario(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error, count } = await supabase.from("formularios").delete({ count: "exact" }).eq("id", texto(dados, "id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi excluído. Confira se a sessão está validada com 2FA." };
  revalidatePath(`/${slug}/painel/configuracao/formularios`, "layout");
  redirect(`/${slug}/painel/configuracao/formularios`);
}
