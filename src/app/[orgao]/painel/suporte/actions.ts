"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { lerArquivos, nomeSeguro } from "@/lib/arquivos";
import { exigirAcessoOrgao } from "@/lib/dal";
import { enviarEmail, escaparHtml } from "@/lib/email";
import { mensagemErro } from "@/lib/erros";
import { COLUNAS_CHAMADO, canalAlternativo, numeroChamado, type AnexoChamado, type Chamado } from "@/lib/suporte";
import { createClient } from "@/lib/supabase/server";
import { origemAtual } from "@/lib/verificacao";

const BUCKET = "suporte";

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}

async function enviarArquivos(orgaoId: string, chamadoId: string, dados: FormData): Promise<AnexoChamado[] | string> {
  const arquivos = lerArquivos(dados, "arquivo");
  if (typeof arquivos === "string") return arquivos;
  const supabase = await createClient();
  const enviados: AnexoChamado[] = [];
  for (const arquivo of arquivos) {
    const caminho = `${orgaoId}/${chamadoId}/${crypto.randomUUID()}-${nomeSeguro(arquivo.name)}`;
    const envio = await supabase.storage.from(BUCKET).upload(caminho, arquivo, { contentType: arquivo.type || "application/octet-stream" });
    if (envio.error) return `Não foi possível enviar ${arquivo.name}: ${envio.error.message}`;
    enviados.push({ caminho, nome: arquivo.name, tamanho: arquivo.size, tipo: arquivo.type });
  }
  return enviados;
}

// Avisa por e-mail quem precisa saber da novidade: o solicitante, quando o suporte age; a equipe
// de suporte (SUPORTE_EMAIL), quando o usuário abre, responde ou reabre. Falha de e-mail não
// desfaz a ação, que já está no histórico do chamado.
async function avisar(slug: string, chamadoId: string, assunto: string, corpo: string, paraSuporte: boolean) {
  const supabase = await createClient();
  const { data } = await supabase.from("chamados").select(COLUNAS_CHAMADO).eq("id", chamadoId).maybeSingle();
  const c = data as Chamado | null;
  if (!c) return;
  let para = "";
  if (paraSuporte) para = canalAlternativo().email;
  else {
    const { data: u } = await supabase.from("usuarios").select("email").eq("id", c.solicitante_id).maybeSingle();
    para = u?.email ?? "";
  }
  if (!para) return;
  const link = `${await origemAtual()}/${slug}/painel/suporte/${c.id}`;
  const titulo = `Chamado ${numeroChamado(c)}: ${c.titulo}`;
  await enviarEmail({
    para,
    assunto: `[Suporte] ${titulo} (${assunto})`,
    texto: `${titulo}\n\n${corpo}\n\nAcompanhe: ${link}`,
    html: `<p><strong>${escaparHtml(titulo)}</strong></p><p>${escaparHtml(corpo).replace(/\n/g, "<br>")}</p><p><a href="${link}">Abrir o chamado</a></p>`,
    idempotencia: `chamado-${c.id}-${c.ultima_mensagem_em}-${paraSuporte ? "s" : "u"}`,
  });
}

export async function abrirChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug);
  const titulo = texto(dados, "titulo");
  const descricao = texto(dados, "descricao");
  if (titulo.length < 3) return { erro: "Dê um título ao chamado." };
  if (descricao.length < 5) return { erro: "Descreva a demanda." };
  const id = crypto.randomUUID();
  const anexos = await enviarArquivos(orgao.id, id, dados);
  if (typeof anexos === "string") return { erro: anexos };
  const supabase = await createClient();
  const { error } = await supabase.rpc("abrir_chamado", {
    p_orgao: orgao.id, p_titulo: titulo, p_categoria: texto(dados, "categoria") || "duvida",
    p_prioridade: texto(dados, "prioridade") || "normal", p_texto: descricao, p_anexos: anexos, p_id: id,
  });
  if (error) return { erro: mensagemErro(error) };
  await avisar(slug, id, "novo chamado", `${orgao.nome}\n\n${descricao}`, true);
  revalidatePath(`/${slug}/painel/suporte`);
  redirect(`/${slug}/painel/suporte/${id}?aberto=1`);
}

async function contexto(dados: FormData) {
  const slug = texto(dados, "orgao");
  const acesso = await exigirAcessoOrgao(slug);
  return { slug, ...acesso, id: texto(dados, "chamado") };
}

export async function responderChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const { slug, orgao, id, papel } = await contexto(dados);
  const mensagem = texto(dados, "mensagem");
  if (!mensagem) return { erro: "Escreva a mensagem." };
  const anexos = await enviarArquivos(orgao.id, id, dados);
  if (typeof anexos === "string") return { erro: anexos };
  const supabase = await createClient();
  const { error } = await supabase.rpc("responder_chamado", {
    p_chamado: id, p_texto: mensagem, p_anexos: anexos, p_aguardar: dados.get("aguardar") === "on",
  });
  if (error) return { erro: mensagemErro(error) };
  const suporte = papel === "superadmin";
  await avisar(slug, id, suporte ? "resposta do suporte" : "nova mensagem do usuário", mensagem, !suporte);
  revalidatePath(`/${slug}/painel/suporte/${id}`);
  return { ok: "Mensagem enviada." };
}

type Aviso = (dados: FormData) => [assunto: string, corpo: string, paraSuporte: boolean];

async function acaoChamado(dados: FormData, rpc: string, args: Record<string, unknown>, ok: string, aviso?: Aviso): Promise<EstadoFormulario> {
  const { slug, id } = await contexto(dados);
  const supabase = await createClient();
  const { error } = await supabase.rpc(rpc, { p_chamado: id, ...args });
  if (error) return { erro: mensagemErro(error) };
  if (aviso) await avisar(slug, id, ...aviso(dados));
  revalidatePath(`/${slug}/painel/suporte/${id}`);
  revalidatePath(`/${slug}/painel/suporte`);
  return { ok };
}

export async function assumirChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoChamado(dados, "assumir_chamado", {}, "Chamado assumido.",
    () => ["em atendimento", "Seu chamado está em atendimento pela equipe de suporte.", false]);
}

export async function encaminharChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoChamado(dados, "encaminhar_chamado", {
    p_nivel: Number(texto(dados, "nivel")) || 2, p_atendente: texto(dados, "atendente") || null, p_motivo: texto(dados, "motivo"),
  }, "Chamado encaminhado. O usuário vê o encaminhamento no histórico.",
  (d) => ["encaminhado", `Seu chamado foi encaminhado ao nível ${texto(d, "nivel")} de suporte. Motivo: ${texto(d, "motivo")}`, false]);
}

export async function encerrarChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const { slug, id, papel } = await contexto(dados);
  const supabase = await createClient();
  const { error } = await supabase.rpc("encerrar_chamado", { p_chamado: id, p_resumo: texto(dados, "resumo") });
  if (error) return { erro: mensagemErro(error) };
  // Comunicação de encerramento (req. 160): resumo, atendente e datas de abertura e encerramento.
  const { data } = await supabase.from("chamados").select(COLUNAS_CHAMADO).eq("id", id).maybeSingle();
  const c = data as Chamado | null;
  if (c) {
    const fmt = (v: string | null) => (v ? new Date(v).toLocaleString("pt-BR", { timeZone: "America/Campo_Grande" }) : "");
    await avisar(slug, id, "encerrado", [
      `Resumo do atendimento: ${c.resumo}`,
      `Atendente responsável: ${c.atendente_nome ?? c.encerrado_por_nome ?? "equipe de suporte"}`,
      `Aberto em: ${fmt(c.criado_em)} (horário de MS)`,
      `Encerrado em: ${fmt(c.encerrado_em)} (horário de MS)`,
      "Na página do chamado você pode avaliar o atendimento ou reabri-lo, se a demanda não foi resolvida.",
    ].join("\n"), papel !== "superadmin");
  }
  revalidatePath(`/${slug}/painel/suporte/${id}`);
  revalidatePath(`/${slug}/painel/suporte`);
  return { ok: "Chamado encerrado." };
}

export async function avaliarChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoChamado(dados, "avaliar_chamado", { p_nota: Number(texto(dados, "nota")) || null, p_comentario: texto(dados, "comentario") || null },
    "Obrigado pela avaliação.");
}

export async function reabrirChamado(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoChamado(dados, "reabrir_chamado", { p_motivo: texto(dados, "motivo") }, "Chamado reaberto. O histórico anterior foi mantido.",
    (d) => ["reaberto", `O chamado foi reaberto: ${texto(d, "motivo")}`, true]);
}
