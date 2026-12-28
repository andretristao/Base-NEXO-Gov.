import "server-only";
import { assinarAvancada, concluirQualificada, prepararQualificada, type Ator } from "@/lib/assinatura/fluxo";
import { congelarBase } from "@/lib/assinatura/servidor";
import { createClient } from "@/lib/supabase/server";

// Corpo comum das rotas de assinatura (área restrita e Central): confere a origem, lê o
// pedido e chama o fluxo com o ator já autorizado pela rota.
type Pedido =
  | { acao: "avancada"; solicitacoes: string[]; codigo: string }
  | { acao: "preparar"; solicitacao: string; cadeia: string[] }
  | { acao: "concluir"; preparo: string; assinatura: string }
  | { acao: "congelar"; documento: string; anexo: string | null };

const texto = (v: unknown) => (typeof v === "string" ? v : "");
const lista = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function tratarPedidoAssinatura(request: Request, autorizar: () => Promise<Ator | null>) {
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
    default:
      return Response.json({ erro: "Ação desconhecida." }, { status: 400 });
  }
}
