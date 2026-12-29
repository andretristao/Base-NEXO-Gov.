import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { assinarComPsc, type ResultadoLote } from "@/lib/assinatura/fluxo";
import { COOKIE_PSC, COOKIE_RESULTADO_PSC, assinarHashes, certificadoAutorizado, configuracaoPsc, lerPedido, trocarCodigo } from "@/lib/assinatura/psc";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirAcessoOrgao, exigirOrgao } from "@/lib/dal";
import { origemAtual } from "@/lib/verificacao";

// Retorno do provedor do certificado em nuvem (req. 138): troca o código pelo token, pega o
// certificado autorizado, assina o lote e volta para a tela de assinaturas com o resultado.
// O endereço é fixo (cadastrado no PSC) e vale para todos os órgãos da instalação.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const loja = await cookies();
  const pedido = lerPedido(loja.get(COOKIE_PSC)?.value);
  loja.delete({ name: COOKIE_PSC, path: "/assinatura" });
  if (!pedido || !/^[a-z0-9-]+$/.test(pedido.slug)) redirect("/");

  const destino = pedido.externo ? `/${pedido.slug}/central/assinaturas` : `/${pedido.slug}/painel/assinaturas`;
  const terminar = (resultados: ResultadoLote[]) => {
    loja.set(COOKIE_RESULTADO_PSC, JSON.stringify(resultados.map((r) => ({ ...r, mensagem: r.mensagem.slice(0, 200) })).slice(0, 20)), {
      path: `/${pedido.slug}`, maxAge: 120, sameSite: "lax",
    });
    redirect(destino);
  };
  const falhaGeral = (mensagem: string) => terminar(pedido.solicitacoes.map((s) => ({ solicitacao: s, ok: false, mensagem })));

  if (url.searchParams.get("state") !== pedido.state) falhaGeral("A autorização não corresponde a este pedido. Tente de novo.");
  if (Date.now() - pedido.criado > 15 * 60 * 1000) falhaGeral("A autorização demorou demais. Tente de novo.");
  if (url.searchParams.get("error")) falhaGeral("A assinatura não foi autorizada no aplicativo do certificado.");
  const codigo = url.searchParams.get("code");
  if (!codigo || !configuracaoPsc().ativo) falhaGeral("O provedor do certificado não devolveu a autorização.");

  // mesmo acesso das rotas de assinatura: área restrita (membro, 2FA) ou conta da Central
  let ator;
  if (pedido.externo) {
    const orgao = await exigirOrgao(pedido.slug);
    const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
    if (!usuario || !perfil) redirect(`/${pedido.slug}/central`);
    ator = { slug: pedido.slug, orgao, usuarioId: usuario.id, externo: true };
  } else {
    const { orgao, usuario } = await exigirAcessoOrgao(pedido.slug);
    ator = { slug: pedido.slug, orgao, usuarioId: usuario.id, externo: false };
  }

  let resultados: ResultadoLote[];
  try {
    const origem = await origemAtual();
    const { token, cpf } = await trocarCodigo(codigo!, pedido.verificador, origem);
    const { alias, cadeia } = await certificadoAutorizado(token);
    resultados = await assinarComPsc(ator, pedido.solicitacoes, { cadeia, cpf }, (itens) => assinarHashes(token, alias, itens));
  } catch (e) {
    resultados = pedido.solicitacoes.map((s) => ({ solicitacao: s, ok: false, mensagem: (e as Error).message }));
  }
  terminar(resultados);
}
