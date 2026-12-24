import { getOrgaoPorSlug } from "@/lib/dal";
import { carregarEsic, lerFiltroEsic } from "@/lib/esic";

// Exportação CSV das estatísticas do e-SIC (req. 092), com os mesmos filtros da página.
export async function GET(req: Request, { params }: RouteContext<"/[orgao]/e-sic/csv">) {
  const { orgao: slug } = await params;
  const orgao = await getOrgaoPorSlug(slug);
  if (!orgao || !orgao.ativo) return new Response("Órgão não encontrado", { status: 404 });
  const busca = Object.fromEntries(new URL(req.url).searchParams);
  const { linhas } = await carregarEsic(orgao.id, lerFiltroEsic(busca));
  const campo = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const cabecalho = ["mes", "assunto", "setor", "situacao", "pedidos", "respondidos_no_prazo", "respondidos_fora_do_prazo", "prorrogados", "media_dias_resposta"];
  const corpo = linhas.map((l) => [
    l.mes.slice(0, 7), l.assunto, l.setor, l.situacao, l.total, l.respondidos_no_prazo, l.respondidos_fora_prazo, l.prorrogados,
    l.dias_resposta_qtd ? (l.dias_resposta_soma / l.dias_resposta_qtd).toFixed(1).replace(".", ",") : "",
  ].map(campo).join(";"));
  const csv = "\uFEFF" + [cabecalho.join(";"), ...corpo].join("\r\n");
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="esic-estatisticas-${slug}.csv"`,
    },
  });
}
