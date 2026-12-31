import { origemAtual } from "@/lib/verificacao";
import { notFound } from "next/navigation";
import { exigirAcessoOrgao } from "@/lib/dal";
import { GENEROS, gerarArvore, type Genero } from "@/lib/pdf/arvore";
import { carregarPermissoes } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";

// Árvore do processo em PDF: completa, personalizada (?genero=...) e comprimida (?comprimido=1).
export async function GET(request: Request, { params }: RouteContext<"/[orgao]/pdf/processo/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const url = new URL(request.url);
  const pedidos = url.searchParams.getAll("genero").filter((g): g is Genero => g in GENEROS);
  const generos = pedidos.length ? pedidos : (Object.keys(GENEROS) as Genero[]);
  const comprimir = url.searchParams.get("comprimido") === "1";
  const supabase = await createClient();
  const permissoes = await carregarPermissoes(orgao.id, usuario.id, papel);
  let gerado;
  try {
    gerado = await gerarArvore(supabase, orgao, id, {
      generos, comprimir, verCompleto: permissoes.verDadosPessoais, origem: await origemAtual(), usuario: usuario.nome || usuario.email,
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "Não foi possível gerar a árvore.", { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (!gerado) notFound();

  await supabase.rpc("registrar_evento", {
    p_orgao: orgao.id, p_acao: "gerar_arvore_processo",
    p_detalhes: { documento: id, generos, comprimido: comprimir, folhas: gerado.folhas, bytes: gerado.bytes.length },
  });
  return new Response(gerado.bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${url.searchParams.get("baixar") ? "attachment" : "inline"}; filename="${gerado.arquivo}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
