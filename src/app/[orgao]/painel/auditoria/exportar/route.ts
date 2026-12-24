import { NextResponse, type NextRequest } from "next/server";
import { lerAgente } from "@/lib/agente";
import { consultarAuditoria, documentoDaLinha, rotuloAcao, rotuloTabela } from "@/lib/auditoria-dados";
import { exigirAcessoOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

function celula(v: unknown) {
  const s = v == null ? "" : String(v);
  const seguro = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

// CSV dos eventos do filtro atual (até 10 mil). A própria exportação é registrada.
export async function GET(req: NextRequest, ctx: RouteContext<"/[orgao]/painel/auditoria/exportar">) {
  const { orgao: slug } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "auditor"]);
  const p = req.nextUrl.searchParams;
  const filtros = { de: p.get("de") ?? "", ate: p.get("ate") ?? "", acao: p.get("acao") ?? "", usuario: p.get("usuario") ?? "", setor: p.get("setor") ?? "", tabela: p.get("tabela") ?? "" };
  const { linhas } = await consultarAuditoria(orgao.id, filtros, null);
  const supabase = await createClient();
  const ids = [...new Set(linhas.map((r) => r.usuario_id).filter(Boolean))] as string[];
  const { data: perfis } = ids.length ? await supabase.from("usuarios").select("id, nome, email").in("id", ids) : { data: [] };
  const nomes = new Map((perfis ?? []).map((u) => [u.id, `${u.nome || ""} <${u.email}>`]));

  const cabecalho = ["Evento", "Data e hora (Brasília)", "Usuário", "Ação", "Objeto", "Registro", "Documento", "IP", "Sessão", "Sistema operacional", "Dispositivo", "Navegador", "Detalhes"];
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" });
  const corpo = linhas.map((r) => {
    const ag = lerAgente(r.user_agent);
    return [
      r.id, fmt.format(new Date(r.criado_em)), r.usuario_id ? nomes.get(r.usuario_id) ?? r.usuario_id : "Sistema",
      rotuloAcao[r.acao] ?? r.acao, r.tabela ? rotuloTabela[r.tabela] ?? r.tabela : "", r.registro_id ?? "", documentoDaLinha(r) ?? "",
      r.ip ?? "", r.sessao ?? "", ag.so, ag.dispositivo, ag.navegador, r.detalhes ? JSON.stringify(r.detalhes) : "",
    ];
  });
  const csv = "\uFEFF" + [cabecalho, ...corpo].map((l) => l.map(celula).join(";")).join("\r\n");
  await supabase.rpc("registrar_evento", { p_orgao: orgao.id, p_acao: "exportacao_auditoria", p_detalhes: { ...filtros, linhas: corpo.length } });
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="auditoria-${slug}-${hoje}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
