import { NextResponse, type NextRequest } from "next/server";
import { getOrgaoPorSlug } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

// Baixa (ou abre, com ?ver=1) um anexo por URL assinada de curta duração. As regras de quem pode
// ver (membro do órgão ou documento público) ficam no RLS de anexos e do Storage.
export async function GET(req: NextRequest, ctx: RouteContext<"/[orgao]/anexos/[id]">) {
  const { orgao: slug, id } = await ctx.params;
  const orgao = await getOrgaoPorSlug(slug);
  if (!orgao) return new NextResponse("Órgão não encontrado.", { status: 404 });
  const supabase = await createClient();

  const { data: anexo } = await supabase
    .from("anexos")
    .select("caminho, nome_arquivo, documento_id")
    .eq("id", id)
    .eq("orgao_id", orgao.id)
    .maybeSingle();
  if (!anexo) return new NextResponse("Arquivo não encontrado.", { status: 404 });

  const { data } = await supabase.storage
    .from("protocolo")
    // ?ver=1: abre no navegador (prévia em PDF ou imagem) em vez de baixar
    .createSignedUrl(anexo.caminho, 60, req.nextUrl.searchParams.get("ver") ? undefined : { download: anexo.nome_arquivo });
  if (!data?.signedUrl) return new NextResponse("Arquivo indisponível.", { status: 404 });

  // Registro de acesso ao arquivo (só para usuários logados do órgão; o portal público não registra).
  const { data: claims } = await supabase.auth.getClaims();
  if (claims?.claims?.sub) {
    await supabase.rpc("registrar_evento", {
      p_orgao: orgao.id,
      p_acao: req.nextUrl.searchParams.get("ver") ? "visualizacao_anexo" : "download_anexo",
      p_detalhes: { anexo: id, documento: anexo.documento_id, arquivo: anexo.nome_arquivo },
    });
  }

  return NextResponse.redirect(data.signedUrl);
}
