"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

type TipoCampo = "texto" | "opcional" | "numero" | "booleano" | "lista" | "ids" | "inteiro_opcional" | "csv";

// Tabelas de configuração editáveis pelo administrador e os campos aceitos de cada uma.
const TABELAS: Record<string, Record<string, TipoCampo>> = {
  setores: {
    nome: "texto", sigla: "texto", ativo: "booleano", pai_id: "opcional", responsavel_id: "opcional", ramal: "opcional", email: "opcional",
  },
  fluxos: { nome: "texto", descricao: "opcional", sequencial: "booleano" },
  etapas: {
    fluxo_id: "texto", nome: "texto", ordem: "numero", natureza: "texto", setor_id: "opcional",
    obrigatoria: "booleano", escolher_setor: "booleano", pede_resultado: "booleano", retornos: "ids",
    setores_recebem: "ids", setores_avancam: "ids", modelo_id: "opcional", prazo_dias: "inteiro_opcional", prazo_uteis: "booleano",
  },
  tipos_documento: {
    nome: "texto", sigla: "texto", categoria: "texto", fluxo_id: "texto", publico: "booleano", ativo: "booleano",
    destinos_multiplos: "booleano", destinatario_externo: "booleano", numeracao: "texto", setores_emissores: "lista", formulario_id: "opcional", mascara: "opcional",
  },
  fases_sessao: { nome: "texto", ordem: "numero", ativo: "booleano" },
  assuntos: {
    nome: "texto", pai_id: "opcional", setor_id: "opcional", ativo: "booleano",
    prazo_dias: "inteiro_opcional", prazo_uteis: "booleano", descricao: "opcional", formulario_id: "opcional",
    fluxo_id: "opcional", setores_abertura: "lista",
  },
  resultados_processo: { nome: "texto", sentido: "texto", ordem: "numero", ativo: "booleano" },
  assunto_anexos: { assunto_id: "texto", nome: "texto", orientacao: "opcional", obrigatorio: "booleano", extensoes: "csv", ordem: "numero" },
  feriados: { data: "texto", descricao: "texto", tipo: "texto" },
  carta_categorias: { nome: "texto", descricao: "opcional", icone: "texto", ordem: "numero", ativo: "booleano" },
  carta_publicos: { nome: "texto", ordem: "numero", ativo: "booleano" },
  classificacoes: {
    codigo: "texto", descricao: "texto", pai_id: "opcional", observacao: "opcional", ativo: "booleano", desativado_motivo: "opcional",
  },
  classificacao_regras: {
    classificacao_id: "texto", assunto_id: "opcional", tipo_id: "opcional", servico_id: "opcional", prioridade: "numero", ativo: "booleano",
  },
};

function lerCampos(tabela: string, dados: FormData) {
  const valores: Record<string, string | number | boolean | string[] | null> = {};
  for (const [campo, tipo] of Object.entries(TABELAS[tabela])) {
    const bruto = String(dados.get(campo) ?? "").trim();
    if (tipo === "booleano") valores[campo] = dados.get(campo) === "on";
    // lista de ids (checkboxes); vazia = sem restrição (null)
    else if (tipo === "lista") {
      const itens = dados.getAll(campo).map(String).filter(Boolean);
      valores[campo] = itens.length ? itens : null;
    }
    // lista de ids que nunca é nula (vazia = nenhum)
    else if (tipo === "ids") valores[campo] = dados.getAll(campo).map(String).filter(Boolean);
    else if (tipo === "numero") valores[campo] = Number(bruto) || 0;
    else if (tipo === "inteiro_opcional") valores[campo] = Number.isInteger(Number(bruto)) && Number(bruto) > 0 ? Number(bruto) : null;
    // lista digitada separada por vírgula (ex.: extensões "pdf, jpg")
    else if (tipo === "csv") valores[campo] = bruto.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    else if (tipo === "opcional") valores[campo] = bruto || null;
    else valores[campo] = campo === "sigla" ? bruto.toUpperCase() : bruto;
  }
  return valores;
}

async function contexto(dados: FormData) {
  const slug = String(dados.get("orgao") ?? "");
  const tabela = String(dados.get("tabela") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  if (!(tabela in TABELAS)) throw new Error("tabela inválida");
  return { slug, tabela, orgao, id: String(dados.get("id") ?? "") };
}

export async function salvarConfiguracao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const { slug, tabela, orgao, id } = await contexto(dados);
  const valores = lerCampos(tabela, dados);
  const supabase = await createClient();

  const { error, count } = id
    ? await supabase.from(tabela).update(valores, { count: "exact" }).eq("id", id).eq("orgao_id", orgao.id)
    : await supabase.from(tabela).insert({ ...valores, orgao_id: orgao.id }, { count: "exact" });
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA." };

  revalidatePath(`/${slug}/painel/configuracao`, "layout");
  return { ok: id ? "Alterações salvas." : "Incluído." };
}

export async function excluirConfiguracao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const { slug, tabela, orgao, id } = await contexto(dados);
  const supabase = await createClient();
  const { error, count } = await supabase
    .from(tabela)
    .delete({ count: "exact" })
    .eq("id", id)
    .eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi excluído. Confira se a sessão está validada com 2FA." };

  revalidatePath(`/${slug}/painel/configuracao`, "layout");
  return { ok: "Excluído." };
}

export async function carregarModeloPadrao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("configurar_protocolo_padrao", { p_orgao: orgao.id });
  if (error) return { erro: mensagemErro(error) };

  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Modelo carregado. Ajuste setores, fluxos e tipos como quiser." };
}

export async function ativarComunicacao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("configurar_comunicacao", { p_orgao: orgao.id });
  if (error) return { erro: mensagemErro(error) };

  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Comunicação institucional pronta: memorando, ofício, circular, despacho e parecer, com modelos de texto." };
}

export async function salvarExpediente(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const inicio = String(dados.get("expediente_inicio") ?? "");
  const fim = String(dados.get("expediente_fim") ?? "");
  const dias = dados.getAll("dias_expediente").map(Number).filter((d) => d >= 1 && d <= 7);
  if (!/^\d{2}:\d{2}$/.test(inicio) || !/^\d{2}:\d{2}$/.test(fim) || inicio >= fim) return { erro: "Confira o horário de funcionamento." };
  if (!dias.length) return { erro: "Marque ao menos um dia de expediente." };
  const supabase = await createClient();
  const { error, count } = await supabase.from("orgaos")
    .update({ expediente_inicio: inicio, expediente_fim: fim, dias_expediente: dias }, { count: "exact" }).eq("id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA." };
  revalidatePath(`/${slug}/painel/configuracao/calendario`);
  return { ok: "Expediente salvo. Os próximos prazos em dias úteis já usam esta configuração." };
}

export async function carregarFeriadosNacionais(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const ano = Number(dados.get("ano"));
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) return { erro: "Ano inválido." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("carregar_feriados_nacionais", { p_orgao: orgao.id, p_ano: ano });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/configuracao/calendario`);
  return { ok: `${data ?? 0} data(s) de ${ano} incluída(s). Inclua também os feriados municipais e estaduais.` };
}

// Aplica as regras do plano aos documentos registrados antes dele (req. 163d).
export async function classificarAnteriores(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("classificar_documentos_anteriores", {
    p_orgao: orgao.id, p_justificativa: String(dados.get("justificativa") ?? ""),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/configuracao/classificacao`);
  return { ok: `${data ?? 0} documento(s) classificado(s). Cada um registra a operação no histórico.` };
}
