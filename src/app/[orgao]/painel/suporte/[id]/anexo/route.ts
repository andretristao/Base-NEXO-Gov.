import { NextResponse, type NextRequest } from "next/server";
import { getOrgaoPorSlug } from "@/lib/dal";
import type { AnexoChamado } from "@/lib/suporte";
import { createClient } from "@/lib/supabase/server";

// Baixa um anexo de chamado por URL assinada curta. Só serve arquivos que constam numa
// mensagem do chamado; quem pode ver o chamado e o arquivo é decidido pelo RLS.
export async function GET(req: NextRequest, ctx: RouteContext<"/[orgao]/painel/suporte/[id]/anexo">) {
  const { orgao: slug, id } = await ctx.params;
  const orgao = await getOrgaoPorSlug(slug);
  if (!orgao) return new NextResponse("Órgão não encontrado.", { status: 404 });
  const caminho = req.nextUrl.searchParams.get("c") ?? "";
  const supabase = await createClient();
  const { data: mensagens } = await supabase.from("chamado_mensagens").select("anexos").eq("chamado_id", id).eq("orgao_id", orgao.id);
  const anexo = (mensagens ?? []).flatMap((m) => m.anexos as AnexoChamado[]).find((a) => a.caminho === caminho);
  if (!anexo) return new NextResponse("Arquivo não encontrado.", { status: 404 });
  const { data } = await supabase.storage.from("suporte").createSignedUrl(anexo.caminho, 60, { download: anexo.nome });
  if (!data?.signedUrl) return new NextResponse("Arquivo indisponível.", { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
