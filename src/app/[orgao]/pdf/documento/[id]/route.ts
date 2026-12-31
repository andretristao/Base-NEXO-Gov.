import { origemAtual } from "@/lib/verificacao";
import { notFound } from "next/navigation";
import { exigirAcessoOrgao } from "@/lib/dal";
import { gerarPdfDocumento } from "@/lib/pdf/documento";
import { carregarPermissoes } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";

// PDF/A-2B do documento, gerado no servidor (base para assinatura e preservação).
export async function GET(request: Request, { params }: RouteContext<"/[orgao]/pdf/documento/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const permissoes = await carregarPermissoes(orgao.id, usuario.id, papel);
  const gerado = await gerarPdfDocumento(supabase, orgao, id, permissoes.verDadosPessoais, await origemAtual());
  if (!gerado) notFound();
  const { bytes, arquivo, doc } = gerado;

  await supabase.rpc("registrar_evento", {
    p_orgao: orgao.id, p_acao: "gerar_pdf", p_detalhes: { documento: doc.id, formato: "PDF/A-2B" },
  });

  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${new URL(request.url).searchParams.get("baixar") ? "attachment" : "inline"}; filename="${arquivo}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
