import { NextResponse, type NextRequest } from "next/server";
import { BUCKET } from "@/lib/assinatura/servidor";
import { exigirAcessoOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

// Baixa (ou abre, com ?ver=1) uma versão assinada do PDF; a visualização fica na trilha (req. 145).
export async function GET(req: NextRequest, ctx: RouteContext<"/[orgao]/assinados/[id]">) {
  const { orgao: slug, id } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const { data: v } = await supabase.from("pdf_versoes").select("caminho, versao, documento_id, documentos(numero, ano, tipos_documento(sigla))")
    .eq("id", id).eq("orgao_id", orgao.id).maybeSingle();
  if (!v) return new NextResponse("Versão não encontrada.", { status: 404 });
  const d = v.documentos as unknown as { numero: number; ano: number; tipos_documento: { sigla: string } } | null;
  const nome = `${d?.tipos_documento.sigla ?? "DOC"}-${d?.numero}-${d?.ano}-assinado-v${v.versao}.pdf`;
  const ver = !!req.nextUrl.searchParams.get("ver");
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(v.caminho, 60, ver ? undefined : { download: nome });
  if (!data?.signedUrl) return new NextResponse("Arquivo indisponível.", { status: 404 });
  await supabase.rpc("registrar_evento", {
    p_orgao: orgao.id, p_acao: ver ? "visualizacao_assinado" : "download_assinado", p_detalhes: { documento: v.documento_id, versao: v.versao },
  });
  return NextResponse.redirect(data.signedUrl);
}
