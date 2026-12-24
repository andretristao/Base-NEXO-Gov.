import { NextResponse, type NextRequest } from "next/server";
import { exigirAcessoOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

// Elementos de verificação da versão (req. 141): hashes, signatários, modalidade, datas e a
// cadeia dos certificados, em JSON, para guardar junto do PDF exportado.
export async function GET(_req: NextRequest, ctx: RouteContext<"/[orgao]/assinados/[id]/evidencias">) {
  const { orgao: slug, id } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const { data: v } = await supabase.from("pdf_versoes").select("id, documento_id, anexo_id, versao, sha256, tamanho, criado_em")
    .eq("id", id).eq("orgao_id", orgao.id).maybeSingle();
  if (!v) return new NextResponse("Versão não encontrada.", { status: 404 });
  let qv = supabase.from("pdf_versoes").select("id, versao, sha256, tamanho, origem, criado_em").eq("documento_id", v.documento_id).lte("versao", v.versao);
  qv = v.anexo_id ? qv.eq("anexo_id", v.anexo_id) : qv.is("anexo_id", null);
  let qa = supabase.from("assinaturas").select("nome, cpf, funcao, modalidade, versao_id, sha256, tamanho, certificado, ip, criado_em").eq("documento_id", v.documento_id);
  qa = v.anexo_id ? qa.eq("anexo_id", v.anexo_id) : qa.is("anexo_id", null);
  const [{ data: doc }, { data: versoes }, { data: assinaturas }] = await Promise.all([
    supabase.from("documentos").select("protocolo, numero, ano, codigo_verificador, tipos_documento(nome)").eq("id", v.documento_id).single(),
    qv.order("versao"),
    qa.order("criado_em"),
  ]);
  const ids = new Set((versoes ?? []).map((x) => x.id));
  const corpo = {
    plataforma: "NEXO Gov", orgao: { nome: orgao.nome, cnpj: orgao.cnpj }, gerado_em: new Date().toISOString(),
    documento: { ...doc, tipo: (doc?.tipos_documento as unknown as { nome: string } | null)?.nome, tipos_documento: undefined },
    arquivo: { versao: v.versao, sha256: v.sha256, tamanho: v.tamanho, registrado_em: v.criado_em },
    versoes,
    assinaturas: (assinaturas ?? []).filter((a) => ids.has(a.versao_id)).map((a) => ({
      ...a, cpf: a.cpf ? `***.${a.cpf.slice(3, 6)}.${a.cpf.slice(6, 9)}-**` : null,
      conferencia: a.modalidade === "avancada"
        ? `SHA-256 dos primeiros ${a.tamanho} bytes deste PDF deve ser ${a.sha256}`
        : "assinatura PAdES embutida no PDF; confira em qualquer validador (ITI, Adobe)",
    })),
    como_conferir: "Envie o PDF em /verificar/assinatura ou confira o código verificador em /verificar.",
  };
  await supabase.rpc("registrar_evento", { p_orgao: orgao.id, p_acao: "exportacao_evidencias", p_detalhes: { documento: v.documento_id, versao: v.versao } });
  return new NextResponse(JSON.stringify(corpo, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="evidencias-${doc?.protocolo?.replace(/\W+/g, "-") ?? v.documento_id}-v${v.versao}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
