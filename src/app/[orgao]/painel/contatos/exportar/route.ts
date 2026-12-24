import { NextResponse, type NextRequest } from "next/server";
import { celulaCsv, COLUNAS_CONTATO, rotuloTipoContato, type CampoContato, type Contato } from "@/lib/contatos";
import { exigirAcessoOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

// CSV da base de contatos (req. 036), no mesmo formato aceito pela importação.
export async function GET(_req: NextRequest, ctx: RouteContext<"/[orgao]/painel/contatos/exportar">) {
  const { orgao: slug } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor", "editor"]);
  const supabase = await createClient();
  const [{ data: contatos }, { data: campos }] = await Promise.all([
    supabase.from("contatos").select("*").eq("orgao_id", orgao.id).order("nome").limit(20000),
    supabase.from("contato_campos").select("id, chave, rotulo, tipo, obrigatorio, ordem").eq("orgao_id", orgao.id).order("ordem"),
  ]);
  const extras = (campos ?? []) as CampoContato[];
  const cabecalho = [...COLUNAS_CONTATO.map(([, r]) => r), ...extras.map((c) => c.rotulo), "Situação"];
  const linhas = ((contatos ?? []) as Contato[]).map((c) => [
    ...COLUNAS_CONTATO.map(([k]) => (k === "tipo" ? rotuloTipoContato[c.tipo] : c[k])),
    ...extras.map((e) => c.extras?.[e.chave] ?? ""),
    c.ativo ? "Ativo" : "Inativo",
  ]);
  const csv = "\uFEFF" + [cabecalho, ...linhas].map((l) => l.map(celulaCsv).join(";")).join("\r\n");
  await supabase.rpc("registrar_evento", { p_orgao: orgao.id, p_acao: "exportacao_contatos", p_detalhes: { linhas: linhas.length } });
  const data = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="contatos-${slug}-${data}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
