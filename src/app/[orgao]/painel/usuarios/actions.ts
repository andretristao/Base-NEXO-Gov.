"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Papel } from "@/lib/tipos";
import { origemAtual } from "@/lib/verificacao";

const PAPEIS: Papel[] = ["administrador", "gestor", "editor", "consulta", "auditor"];

function lerPapel(valor: FormDataEntryValue | null): Papel | null {
  return PAPEIS.includes(valor as Papel) ? (valor as Papel) : null;
}

export async function adicionarUsuario(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const email = String(dados.get("email") ?? "").trim().toLowerCase();
  const nome = String(dados.get("nome") ?? "").trim();
  const papel = lerPapel(dados.get("papel"));
  if (!email || !papel) return { erro: "Informe e-mail e perfil." };

  const supabase = await createClient();
  let { error } = await supabase.rpc("adicionar_membro", { p_orgao: orgao.id, p_email: email, p_papel: papel });

  // Conta ainda não existe: convida por e-mail e vincula em seguida.
  if (error?.code === "P0002") {
    let admin;
    try {
      admin = createAdminClient();
    } catch {
      return { erro: "Este e-mail ainda não tem conta. O convite automático não está disponível porque falta configurar a chave secreta do Supabase (SUPABASE_SECRET_KEY) no servidor. Peça à pessoa para criar a conta pela página Entrar e depois vincule o e-mail aqui." };
    }
    const convite = await admin.auth.admin.inviteUserByEmail(email, {
      data: { nome },
      redirectTo: `${await origemAtual()}/auth/confirmar?senha=1&proximo=${encodeURIComponent(`/${slug}/painel`)}`,
    });
    if (convite.error) return { erro: `Não foi possível convidar: ${convite.error.message}` };
    ({ error } = await supabase.rpc("adicionar_membro", { p_orgao: orgao.id, p_email: email, p_papel: papel }));
    if (!error) {
      await definirLotacao(orgao.id, email, dados);
      revalidatePath(`/${slug}/painel/usuarios`);
      return { ok: `Convite enviado para ${email}.` };
    }
  }

  if (error) return { erro: mensagemErro(error) };
  await definirLotacao(orgao.id, email, dados);
  revalidatePath(`/${slug}/painel/usuarios`);
  return { ok: `${email} vinculado como ${papel}.` };
}

export async function alterarMembro(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao, usuario } = await exigirAcessoOrgao(slug, ["administrador"]);
  const usuarioId = String(dados.get("usuario") ?? "");
  const acao = String(dados.get("acao") ?? "alterar");
  const supabase = await createClient();

  let resultado;
  if (acao === "remover") {
    resultado = await supabase.from("membros").delete({ count: "exact" }).eq("orgao_id", orgao.id).eq("usuario_id", usuarioId);
  } else if (acao === "ativar" || acao === "desativar") {
    if (usuarioId === usuario.id) return { erro: "Você não pode desativar a si mesmo." };
    resultado = await supabase.from("membros").update({ ativo: acao === "ativar" }, { count: "exact" })
      .eq("orgao_id", orgao.id).eq("usuario_id", usuarioId);
  } else {
    const papel = lerPapel(dados.get("papel"));
    if (!papel) return { erro: "Perfil inválido." };
    const setorPrincipal = String(dados.get("setor_id") ?? "") || null;
    resultado = await supabase.from("membros").update({
      papel,
      setor_id: setorPrincipal,
      cargo: String(dados.get("cargo") ?? "").trim() || null,
      acesso_total: dados.get("acesso_total") === "on",
      ver_dados_pessoais: dados.get("ver_dados_pessoais") === "on",
    }, { count: "exact" }).eq("orgao_id", orgao.id).eq("usuario_id", usuarioId);
    if (!resultado.error && resultado.count) {
      // Setores secundários: substitui a lista inteira.
      const secundarios = [...new Set(dados.getAll("secundarios").map(String))].filter((s) => s && s !== setorPrincipal);
      const apagar = await supabase.from("membro_setores").delete().eq("orgao_id", orgao.id).eq("usuario_id", usuarioId);
      if (apagar.error) return { erro: mensagemErro(apagar.error) };
      if (secundarios.length) {
        const incluir = await supabase.from("membro_setores").insert(
          secundarios.map((setor_id) => ({ orgao_id: orgao.id, usuario_id: usuarioId, setor_id })),
        );
        if (incluir.error) return { erro: mensagemErro(incluir.error) };
      }
    }
  }
  if (resultado.error) return { erro: mensagemErro(resultado.error) };
  if (!resultado.count) return { erro: "Nada foi alterado. Confira se a sessão está validada com 2FA." };

  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: acao === "remover" ? "Usuário removido do órgão." : acao === "ativar" ? "Usuário reativado." : acao === "desativar" ? "Usuário desativado." : "Alterações salvas." };
}

// Setor e cargo informados no cadastro.
async function definirLotacao(orgaoId: string, email: string, dados: FormData) {
  const setor = String(dados.get("setor_id") ?? "") || null;
  const cargo = String(dados.get("cargo") ?? "").trim() || null;
  if (!setor && !cargo) return;
  const supabase = await createClient();
  const { data } = await supabase.from("usuarios").select("id").eq("email", email).maybeSingle();
  if (data) await supabase.from("membros").update({ setor_id: setor, cargo }).eq("orgao_id", orgaoId).eq("usuario_id", data.id);
}

// Nome e CPF só mudam aqui, com justificativa (fica na auditoria com os valores anteriores).
export async function retificarIdentidade(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("retificar_identidade", {
    p_orgao: orgao.id,
    p_usuario: String(dados.get("usuario") ?? ""),
    p_nome: String(dados.get("nome") ?? "").trim(),
    p_cpf: String(dados.get("cpf") ?? "").trim(),
    p_justificativa: String(dados.get("justificativa") ?? "").trim(),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/usuarios`);
  return { ok: "Identidade retificada. A alteração ficou registrada na auditoria." };
}
