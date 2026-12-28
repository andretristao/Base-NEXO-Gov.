import { tratarPedidoAssinatura } from "@/lib/assinatura/rota";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";

// Assinatura pelo signatário externo na Central de Atendimento (req. 062a, 139). Exige conta
// da Central com 2FA; as regras de vez e de modalidade ficam no banco (vez_de_assinar).
export async function POST(request: Request, ctx: RouteContext<"/[orgao]/central/assinaturas/assinar">) {
  const { orgao: slug } = await ctx.params;
  return tratarPedidoAssinatura(request, async () => {
    const orgao = await exigirOrgao(slug);
    const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
    if (!usuario || !perfil) return null;
    return { slug, orgao, usuarioId: usuario.id, externo: true };
  });
}
