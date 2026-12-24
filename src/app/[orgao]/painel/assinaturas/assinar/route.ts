import { assinarAvancada, concluirQualificada, prepararQualificada } from "@/lib/assinatura/fluxo";

// Assinatura de documentos a partir de "Minhas assinaturas" (avançada em lote e qualificada
// ICP-Brasil em duas etapas). As regras ficam em src/lib/assinatura/fluxo.ts.
type Pedido =
  | { acao: "avancada"; solicitacoes: string[]; codigo: string }
  | { acao: "preparar"; solicitacao: string; cadeia: string[] }
  | { acao: "concluir"; preparo: string; assinatura: string };

const texto = (v: unknown) => (typeof v === "string" ? v : "");
const lista = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function POST(request: Request, ctx: RouteContext<"/[orgao]/painel/assinaturas/assinar">) {
  const { orgao: slug } = await ctx.params;
  // só aceita chamadas da própria plataforma (o navegador sempre manda Origin num POST com fetch)
  const origem = request.headers.get("origin");
  if (!origem || new URL(origem).host !== new URL(request.url).host) {
    return Response.json({ erro: "Origem não permitida." }, { status: 403 });
  }
  let corpo: Pedido;
  try {
    corpo = await request.json();
  } catch {
    return Response.json({ erro: "Pedido inválido." }, { status: 400 });
  }
  switch (corpo?.acao) {
    case "avancada":
      return Response.json(await assinarAvancada(slug, lista(corpo.solicitacoes), texto(corpo.codigo)));
    case "preparar":
      return Response.json(await prepararQualificada(slug, texto(corpo.solicitacao), lista(corpo.cadeia)));
    case "concluir":
      return Response.json(await concluirQualificada(slug, texto(corpo.preparo), texto(corpo.assinatura)));
    default:
      return Response.json({ erro: "Ação desconhecida." }, { status: 400 });
  }
}
