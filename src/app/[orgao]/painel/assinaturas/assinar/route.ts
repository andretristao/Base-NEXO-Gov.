import { tratarPedidoAssinatura } from "@/lib/assinatura/rota";
import { exigirAcessoOrgao } from "@/lib/dal";

// Assinatura de documentos a partir de "Minhas assinaturas" (avançada em lote e qualificada
// ICP-Brasil em duas etapas). As regras ficam em src/lib/assinatura/fluxo.ts.
export async function POST(request: Request, ctx: RouteContext<"/[orgao]/painel/assinaturas/assinar">) {
  const { orgao: slug } = await ctx.params;
  return tratarPedidoAssinatura(request, async () => {
    const { orgao, usuario } = await exigirAcessoOrgao(slug);
    return { slug, orgao, usuarioId: usuario.id, externo: false };
  });
}
