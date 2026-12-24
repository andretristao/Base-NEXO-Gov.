import { NextResponse, type NextRequest } from "next/server";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarCpf } from "@/lib/dados-pessoais";
import { createClient } from "@/lib/supabase/server";
import { rotuloPapel, type Papel } from "@/lib/tipos";

function celula(v: unknown) {
  const s = v == null ? "" : String(v);
  // aspas e proteção contra fórmula em planilhas
  const seguro = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

// CSV com a base de usuários (ativos e inativos). Só administrador; a exportação fica na auditoria.
export async function GET(_req: NextRequest, ctx: RouteContext<"/[orgao]/painel/usuarios/exportar">) {
  const { orgao: slug } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const [{ data: membros }, { data: setores }] = await Promise.all([
    supabase.rpc("usuarios_do_orgao", { p_orgao: orgao.id }),
    supabase.from("setores").select("id, nome, sigla").eq("orgao_id", orgao.id),
  ]);
  const nomeSetor = new Map((setores ?? []).map((s) => [s.id, `${s.nome} (${s.sigla})`]));
  type M = {
    nome: string; email: string; cpf: string | null; papel: Papel; ativo: boolean; setor_id: string | null; cargo: string | null;
    setores_secundarios: string[]; criado_em: string; ultimo_acesso: string | null; acesso_total: boolean;
  };
  const linhas = ((membros ?? []) as M[]).map((m) => [
    m.nome, m.email, m.cpf?.includes("*") ? m.cpf : formatarCpf(m.cpf), m.ativo ? "Ativo" : "Inativo", rotuloPapel[m.papel] ?? m.papel,
    m.setor_id ? nomeSetor.get(m.setor_id) ?? "" : "", m.setores_secundarios.map((s) => nomeSetor.get(s) ?? "").join("; "),
    m.cargo ?? "", m.acesso_total ? "Todos os setores" : "Setores em que atua", m.criado_em, m.ultimo_acesso ?? "",
  ]);
  const cabecalho = ["Nome", "E-mail", "CPF", "Situação", "Perfil", "Setor principal", "Setores secundários", "Cargo", "Alcance", "Cadastro", "Último acesso"];
  const csv = "\uFEFF" + [cabecalho, ...linhas].map((l) => l.map(celula).join(";")).join("\r\n");

  await supabase.rpc("registrar_evento", { p_orgao: orgao.id, p_acao: "exportacao_usuarios", p_detalhes: { linhas: linhas.length } });
  const data = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="usuarios-${slug}-${data}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
