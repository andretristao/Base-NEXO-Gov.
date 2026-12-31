import { origemAtual } from "@/lib/verificacao";
import "server-only";
import { assinarAvancada, concluirQualificada, prepararQualificada, type Ator } from "@/lib/assinatura/fluxo";
import { cookies } from "next/headers";
import { COOKIE_PSC, LIMITE_LOTE_PSC, codificarPedido, iniciarAutorizacao } from "@/lib/assinatura/psc";
import { congelarBase } from "@/lib/assinatura/servidor";
import { createClient } from "@/lib/supabase/server";

// Corpo comum das rotas de assinatura (área restrita e Central): confere a origem, lê o
// pedido e chama o fluxo com o ator já autorizado pela rota.
type Pedido =
  | { acao: "avancada"; solicitacoes: string[]; codigo: string }
  | { acao: "preparar"; solicitacao: string; cadeia: string[] }
  | { acao: "concluir"; preparo: string; assinatura: string }
  | { acao: "congelar"; documento: string; anexo: string | null }
  | { acao: "nuvem"; solicitacoes: string[] };

const texto = (v: unknown) => (typeof v === "string" ? v : "");
const lista = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function tratarPedidoAssinatura(request: Request, autorizar: () => Promise<Ator | null>) {
  // só aceita chamadas da própria plataforma (o navegador sempre manda Origin num POST com fetch)
  const origem = request.headers.get("origin");
  if (!origem || new URL(origem).host !== new URL(await origemAtual()).host) {
    return Response.json({ erro: "Origem não permitida." }, { status: 403 });
  }
  let corpo: Pedido;
  try {
    corpo = await request.json();
  } catch {
    return Response.json({ erro: "Pedido inválido." }, { status: 400 });
  }
  const ator = await autorizar();
  if (!ator) return Response.json({ erro: "Sua sessão expirou. Entre de novo e repita a assinatura." }, { status: 401 });
  switch (corpo?.acao) {
    case "avancada":
      return Response.json(await assinarAvancada(ator, lista(corpo.solicitacoes), texto(corpo.codigo)));
    case "preparar":
      return Response.json(await prepararQualificada(ator, texto(corpo.solicitacao), lista(corpo.cadeia)));
    case "concluir":
      return Response.json(await concluirQualificada(ator, texto(corpo.preparo), texto(corpo.assinatura)));
    case "congelar": {
      // PDF a assinar pelo signatário externo, preparado por quem tem acesso ao documento.
      // Fica aqui, e não na server action, para a biblioteca de PDF não ir para outras páginas.
      if (ator.externo) return Response.json({ erro: "Sem permissão." }, { status: 403 });
      try {
        const supabase = await createClient();
        await congelarBase(supabase, ator.orgao, texto(corpo.documento), texto(corpo.anexo) || null, origem);
        return Response.json({ ok: "PDF preparado." });
      } catch (e) {
        return Response.json({ erro: (e as Error).message });
      }
    }
    case "nuvem": {
      // Certificado em nuvem (PSC): guarda o pedido num cookie só do servidor e devolve o
      // endereço de autorização; a assinatura termina em /assinatura/retorno.
      const solicitacoes = lista(corpo.solicitacoes);
      if (!solicitacoes.length) return Response.json({ erro: "Escolha ao menos um documento." });
      if (solicitacoes.length > LIMITE_LOTE_PSC) return Response.json({ erro: `Escolha no máximo ${LIMITE_LOTE_PSC} documentos por vez no certificado em nuvem.` });
      try {
        const supabase = await createClient();
        const { data: ident } = await supabase.rpc("identificacao_signatario", { p_orgao: ator.orgao.id, p_externo: ator.externo });
        const cpf = (ident as { cpf: string | null }[] | null)?.[0]?.cpf ?? null;
        const { url, pedido } = await iniciarAutorizacao({ origem, slug: ator.slug, externo: ator.externo, solicitacoes, cpf });
        (await cookies()).set(COOKIE_PSC, codificarPedido(pedido), {
          httpOnly: true, secure: new URL(origem).protocol === "https:", sameSite: "lax", path: "/assinatura", maxAge: 900,
        });
        return Response.json({ url });
      } catch (e) {
        return Response.json({ erro: (e as Error).message });
      }
    }
    default:
      return Response.json({ erro: "Ação desconhecida." }, { status: 400 });
  }
}
