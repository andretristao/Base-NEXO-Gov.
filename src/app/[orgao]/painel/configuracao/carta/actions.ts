"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}

const FORMAS = ["digital", "presencial", "hibrida"];
const SITUACOES = ["ativo", "suspenso", "inativo"];

export async function salvarServico(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const id = texto(dados, "id");
  const prazo = Number(texto(dados, "prazo_dias"));
  const forma = texto(dados, "forma");
  const situacao = texto(dados, "situacao");
  const valores = {
    nome: texto(dados, "nome"),
    descricao: texto(dados, "descricao"),
    categoria_id: texto(dados, "categoria_id") || null,
    tipo_id: texto(dados, "tipo_id") || null,
    assunto_id: texto(dados, "assunto_id") || null,
    formulario_id: texto(dados, "formulario_id") || null,
    setor_id: texto(dados, "setor_id") || null,
    forma: FORMAS.includes(forma) ? forma : "digital",
    publicos: dados.getAll("publicos").map(String).filter(Boolean),
    requisitos: texto(dados, "requisitos") || null,
    documentos_necessarios: texto(dados, "documentos_necessarios") || null,
    etapas: texto(dados, "etapas").split("\n").map((l) => l.trim()).filter(Boolean),
    prazo_dias: Number.isInteger(prazo) && prazo > 0 ? prazo : null,
    prazo_uteis: texto(dados, "prazo_uteis") !== "corridos",
    atendimento_presencial: texto(dados, "atendimento_presencial") || null,
    custo: texto(dados, "custo") || null,
    palavras_chave: texto(dados, "palavras_chave") || null,
    ordem: Number(texto(dados, "ordem")) || 0,
    situacao: SITUACOES.includes(situacao) ? situacao : "ativo",
    publico_alvo: texto(dados, "publico_alvo") === "servidores" ? "servidores" : "todos",
    motivo_suspensao: texto(dados, "motivo_suspensao") || null,
  };
  if (!valores.nome) return { erro: "Informe o nome do serviço." };

  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("servicos").update(valores).eq("id", id).eq("orgao_id", orgao.id).select("id")
    : await supabase.from("servicos").insert({ ...valores, orgao_id: orgao.id }).select("id");
  if (error) return { erro: mensagemErro(error) };
  if (!data?.length) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA." };
  revalidatePath(`/${slug}`, "layout");
  if (!id) redirect(`/${slug}/painel/configuracao/carta/${data[0].id}?salvo=1`);
  return { ok: "Serviço salvo. A Carta de Serviços já mostra a versão nova." };
}

export async function excluirServico(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error, count } = await supabase.from("servicos").delete({ count: "exact" }).eq("id", texto(dados, "id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi excluído. Confira se a sessão está validada com 2FA." };
  revalidatePath(`/${slug}`, "layout");
  redirect(`/${slug}/painel/configuracao/carta`);
}

export async function salvarCentral(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const limite = Number(texto(dados, "central_limite_hora"));
  if (!Number.isInteger(limite) || limite < 1 || limite > 200) return { erro: "O limite por hora vai de 1 a 200." };
  const supabase = await createClient();
  const { error, count } = await supabase.from("orgaos")
    .update({ setor_distribuicao_id: texto(dados, "setor_distribuicao_id") || null, central_limite_hora: limite }, { count: "exact" })
    .eq("id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA." };
  revalidatePath(`/${slug}/painel/configuracao/carta`);
  return { ok: "Configuração da Central salva." };
}

// e-SIC: fluxo da LAI, tipo, assunto e serviço com prazo de 20 dias corridos (req. 088-091).
export async function configurarEsic(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("configurar_esic_padrao", { p_orgao: orgao.id });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/configuracao/carta`);
  return { ok: "e-SIC configurado: serviço na Carta, fluxo da LAI e prazo de 20 dias corridos." };
}

export async function carregarCartaPadrao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("configurar_carta_padrao", { p_orgao: orgao.id });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/configuracao/carta`);
  return { ok: "Categorias e públicos de um RPPS incluídos. Ajuste como quiser." };
}
