import { origemAtual } from "@/lib/verificacao";
import { NextResponse } from "next/server";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

// PDF que o signatário externo vai assinar (ou já assinou): sempre a última versão registrada.
// O acesso vem das políticas do banco: só quem recebeu o pedido externo lê essas versões.
export async function GET(req: Request, ctx: RouteContext<"/[orgao]/central/assinaturas/[id]/pdf">) {
  const { orgao: slug, id } = await ctx.params;
  const orgao = await exigirOrgao(slug);
  const { usuario } = await carregarUsuarioCentral(orgao.id);
  if (!usuario) return NextResponse.redirect(new URL(`/${slug}/central/entrar?proximo=${encodeURIComponent(`/${slug}/central/assinaturas`)}`, await origemAtual()));
  const supabase = await createClient();
  const { data: pedidos } = await supabase.rpc("central_minhas_assinaturas", { p_orgao: orgao.id });
  const pedido = ((pedidos ?? []) as { id: string; versao_id: string | null; protocolo: string }[]).find((p) => p.id === id);
  if (!pedido?.versao_id) return new NextResponse("PDF ainda não disponível.", { status: 404 });
  const { data: versao } = await supabase.from("pdf_versoes").select("caminho, versao").eq("id", pedido.versao_id).maybeSingle();
  if (!versao) return new NextResponse("PDF não encontrado.", { status: 404 });
  const { data, error } = await supabase.storage.from("protocolo").download(versao.caminho);
  if (error || !data) return new NextResponse("Não foi possível ler o PDF.", { status: 404 });
  return new NextResponse(data, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pedido.protocolo.replace(/\W+/g, "-")}-v${versao.versao}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
