"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { emailConfigurado, enviarEmail, escaparHtml } from "@/lib/email";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";
import { origemAtual } from "@/lib/verificacao";

const EDITORES = ["administrador", "gestor", "editor"] as const;

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}

function revalidar(slug: string, documentoId?: string) {
  revalidatePath(`/${slug}/painel/assinaturas`);
  if (documentoId) revalidatePath(`/${slug}/painel/documentos/${documentoId}`);
}

// Pedido de assinatura (req. 139, 140, 143): signatários com ordem, função e modalidade;
// aviso por e-mail e na fila "Minhas assinaturas" do painel.
export async function solicitarAssinaturas(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const documentoId = texto(dados, "id");
  const anexoId = texto(dados, "anexo_id") || null;
  const usuarios = dados.getAll("signatario").map(String);
  // "ext:<id>" = signatário externo com cadastro na Central (req. 139)
  const signatarios = usuarios.map((u, i) => ({
    usuario_id: u.replace(/^ext:/, ""), externo: u.startsWith("ext:"), funcao: String(dados.getAll("funcao")[i] ?? "").trim(),
    ordem: Number(dados.getAll("ordem")[i]) || 1, modalidade: String(dados.getAll("modalidade")[i] ?? "qualquer"),
  })).filter((s) => s.usuario_id);
  if (!signatarios.length) return { erro: "Escolha ao menos um signatário." };
  if (new Set(signatarios.map((s) => s.usuario_id)).size !== signatarios.length) return { erro: "O mesmo signatário aparece duas vezes." };
  const supabase = await createClient();
  const { data: total, error } = await supabase.rpc("solicitar_assinaturas", {
    p_documento: documentoId, p_anexo: anexoId, p_signatarios: signatarios, p_prazo: texto(dados, "prazo") || null,
  });
  if (error) return { erro: mensagemErro(error) };
  // O PDF para o signatário externo é preparado em seguida pela tela do documento
  // (PrepararPdfExterno), que chama a rota de assinatura.

  let avisados = 0;
  if (emailConfigurado()) {
    const [{ data: pessoas }, { data: doc }] = await Promise.all([
      supabase.from("usuarios").select("id, nome, email").in("id", signatarios.map((s) => s.usuario_id)),
      supabase.from("documentos").select("numero, ano, assunto, tipos_documento(nome)").eq("id", documentoId).single(),
    ]);
    const tipo = (doc?.tipos_documento as unknown as { nome: string } | null)?.nome ?? "Documento";
    const origem = await origemAtual();
    const externos = new Set(signatarios.filter((x) => x.externo).map((x) => x.usuario_id));
    const { data: perfis } = externos.size
      ? await supabase.from("perfis_externos").select("usuario_id, nome, email").eq("orgao_id", orgao.id).in("usuario_id", [...externos])
      : { data: [] };
    const destinatarios = [
      ...(pessoas ?? []).filter((p) => !externos.has(p.id)),
      ...(perfis ?? []).map((p) => ({ id: p.usuario_id as string, nome: p.nome as string, email: p.email as string })),
    ];
    for (const p of destinatarios) {
      const link = externos.has(p.id) ? `${origem}/${slug}/central/assinaturas` : `${origem}/${slug}/painel/assinaturas`;
      const r = await enviarEmail({
        para: p.email, assunto: `Assinatura pendente: ${tipo} nº ${doc?.numero}/${doc?.ano}`,
        html: `<p>Olá, ${escaparHtml(p.nome || p.email)}.</p><p>Há um documento aguardando a sua assinatura em ${escaparHtml(orgao.nome)}: <strong>${escaparHtml(tipo)} nº ${doc?.numero}/${doc?.ano}</strong>${doc?.assunto ? `, ${escaparHtml(doc.assunto)}` : ""}.</p><p><a href="${link}">Abrir minhas assinaturas</a></p>`,
        texto: `Olá, ${p.nome || p.email}.\n\nHá um documento aguardando a sua assinatura em ${orgao.nome}: ${tipo} nº ${doc?.numero}/${doc?.ano}${doc?.assunto ? `, ${doc.assunto}` : ""}.\n\nAbra: ${link}`,
      });
      if (r.ok) avisados++;
    }
  }
  revalidar(slug, documentoId);
  return { ok: `${total} ${total === 1 ? "pedido de assinatura criado" : "pedidos de assinatura criados"}${avisados ? `, ${avisados} avisado(s) por e-mail` : ""}. Os servidores veem o pedido em "Minhas assinaturas"${signatarios.some((x) => x.externo) ? " e os externos, na Central de Atendimento" : ""}.` };
}

export async function encerrarSolicitacao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const situacao = texto(dados, "situacao") === "cancelada" ? "cancelada" : "recusada";
  const { error } = await supabase.rpc("encerrar_solicitacao_assinatura", {
    p_solicitacao: texto(dados, "solicitacao"), p_situacao: situacao, p_motivo: texto(dados, "motivo"),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidar(slug, texto(dados, "id") || undefined);
  return { ok: situacao === "recusada" ? "Assinatura recusada. Quem pediu foi avisado no histórico do documento." : "Pedido cancelado." };
}
