import { NextResponse, type NextRequest } from "next/server";
import { exigirAcessoOrgao } from "@/lib/dal";
import { carregarIndicadores, carregarSatisfacao, csvIndicadores, htmlIndicadores, lerFiltros, tabelasIndicadores, xlsxIndicadores } from "@/lib/indicadores";
import { gerarPdf } from "@/lib/pdf/gerar";
import { carregarRecursos } from "@/lib/pdf/recursos";
import { formatarDataExtenso, formatarDataHora } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { formatarCnpj } from "@/lib/tipos";
import { origemAtual } from "@/lib/verificacao";

// Exportação dos indicadores com os filtros da tela (req. 177): CSV, XLSX ou relatório em PDF.
export async function GET(req: NextRequest, ctx: RouteContext<"/[orgao]/painel/indicadores/exportar">) {
  const { orgao: slug } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor", "auditor"]);
  const p = Object.fromEntries(req.nextUrl.searchParams.entries());
  const filtros = lerFiltros(p);
  const formato = p.formato === "xlsx" || p.formato === "pdf" ? p.formato : "csv";
  const [{ dados, erro }, config, assuntos, pessoas, satisfacao] = await Promise.all([
    carregarIndicadores(orgao.id, filtros), carregarConfiguracao(orgao.id), carregarAssuntos(orgao.id), carregarPessoas(orgao.id),
    carregarSatisfacao(orgao.id, filtros),
  ]);
  if (!dados) return new NextResponse(erro ?? "Não foi possível calcular os indicadores.", { status: 400 });

  const br = (d: string) => d.split("-").reverse().join("/");
  const descricao = [
    `Período ${br(filtros.de)} a ${br(filtros.ate)}`,
    filtros.setor && `Setor: ${config.setores.find((s) => s.id === filtros.setor)?.nome ?? "—"}`,
    filtros.tipo && `Tipo: ${config.tipos.find((t) => t.id === filtros.tipo)?.nome ?? "—"}`,
    filtros.assunto && `Assunto: ${assuntos.find((a) => a.id === filtros.assunto)?.nome ?? "—"}`,
    filtros.usuario && `Usuário: ${pessoas.find((x) => x.usuario_id === filtros.usuario)?.nome ?? "—"}`,
  ].filter(Boolean).join(" · ");
  const tabelas = tabelasIndicadores(dados, satisfacao);
  const nome = `indicadores-${slug}-${filtros.de}-a-${filtros.ate}`;
  const supabase = await createClient();
  await supabase.rpc("registrar_evento", { p_orgao: orgao.id, p_acao: "exportacao_indicadores", p_detalhes: { ...filtros, formato } });

  if (formato === "csv") {
    return new NextResponse(csvIndicadores(tabelas, descricao), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nome}.csv"` },
    });
  }
  if (formato === "xlsx") {
    return new NextResponse(Buffer.from(xlsxIndicadores(tabelas)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nome}.xlsx"`,
      },
    });
  }
  const origem = await origemAtual();
  const agora = new Date().toISOString();
  const bytes = await gerarPdf({
    titulo: "Relatório de indicadores gerenciais",
    cabecalho: {
      orgao: orgao.nome,
      linha: [orgao.endereco, `${orgao.municipio}/${orgao.uf}`, orgao.cnpj && `CNPJ ${formatarCnpj(orgao.cnpj)}`].filter(Boolean).join(" · "),
    },
    local: `${orgao.municipio}/${orgao.uf}, ${formatarDataExtenso(agora)}.`,
    campos: [{ rotulo: "Filtros", valor: descricao }],
    html: htmlIndicadores(tabelas),
    rodape: `Indicadores gerenciais · Gerado em ${formatarDataHora(agora)}`,
    autor: orgao.nome,
    assunto: "Indicadores gerenciais",
  }, await carregarRecursos(origem));
  return new NextResponse(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${p.ver ? "inline" : "attachment"}; filename="${nome}.pdf"` },
  });
}
