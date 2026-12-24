import { notFound } from "next/navigation";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import { exigirAcessoOrgao } from "@/lib/dal";
import { gerarPdf } from "@/lib/pdf/gerar";
import { carregarRecursos } from "@/lib/pdf/recursos";
import { formatarDataExtenso, formatarDataHora, identificacao } from "@/lib/protocolo";
import { carregarConfiguracao, carregarPermissoes } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { sanitizarHtml, ehHtml, htmlDoTexto } from "@/lib/texto-rico";
import { formatarCnpj } from "@/lib/tipos";

// PDF/A-2B do documento, gerado no servidor (base para assinatura e preservação).
export async function GET(request: Request, { params }: RouteContext<"/[orgao]/pdf/documento/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const [{ data: doc }, config, permissoes] = await Promise.all([
    supabase.from("documentos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    carregarConfiguracao(orgao.id),
    carregarPermissoes(orgao.id, usuario.id, papel),
  ]);
  if (!doc) notFound();
  const ver = permissoes.verDadosPessoais;

  const tipo = config.tipos.find((t) => t.id === doc.tipo_id)!;
  const setor = config.setores.find((s) => s.id === doc.setor_id);
  const [{ data: autor }, { data: lotacao }, { data: destinos }] = await Promise.all([
    doc.criado_por ? supabase.from("usuarios").select("nome, email").eq("id", doc.criado_por).maybeSingle() : Promise.resolve({ data: null }),
    doc.criado_por
      ? supabase.from("membros").select("cargo, setor_id").eq("orgao_id", orgao.id).eq("usuario_id", doc.criado_por).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("documento_destinos").select("setor_id").eq("documento_id", id).eq("origem", "destino"),
  ]);
  const setorAutor = config.setores.find((s) => s.id === (doc.setor_origem_id ?? lotacao?.setor_id));
  const paraSetores = (destinos ?? []).map((d) => config.setores.find((s) => s.id === d.setor_id)?.nome).filter(Boolean).join("; ");
  const numero = identificacao(tipo.sigla, doc.numero, doc.ano).replace(`${tipo.sigla} `, "");
  const titulo = `${tipo.nome} ${numero}`;

  const origem = new URL(request.url).origin;
  const campos = [
    doc.destinatario && { rotulo: "Ao", valor: mascararDocumentos(doc.destinatario, ver) ?? "" },
    paraSetores && { rotulo: "Para", valor: paraSetores },
    !doc.destinatario && !paraSetores && setor && setor.id !== setorAutor?.id && { rotulo: "Para", valor: setor.nome },
    { rotulo: "Assunto", valor: doc.assunto },
    doc.interessado && { rotulo: "Interessado", valor: mascararDocumentos(doc.interessado, ver) ?? "" },
  ].filter(Boolean) as { rotulo: string; valor: string }[];
  const texto = mascararDocumentos(doc.texto, ver) ?? "";

  const bytes = await gerarPdf({
    titulo,
    cabecalho: {
      orgao: orgao.nome,
      setor: setorAutor?.nome,
      linha: [orgao.endereco, `${orgao.municipio}/${orgao.uf}`, orgao.cnpj && `CNPJ ${formatarCnpj(orgao.cnpj)}`].filter(Boolean).join(" · "),
    },
    local: `${orgao.municipio}/${orgao.uf}, ${formatarDataExtenso(doc.criado_em)}.`,
    campos,
    html: sanitizarHtml(ehHtml(texto) ? texto : htmlDoTexto(texto)),
    assinatura: autor ? { nome: autor.nome || autor.email, cargo: lotacao?.cargo, setor: setorAutor?.nome } : null,
    rodape: `Protocolo ${doc.protocolo} · Gerado em ${formatarDataHora(new Date().toISOString())}${doc.nivel_acesso === "sigiloso" ? " · SIGILOSO" : ""}`,
    verificacao: doc.codigo_verificador
      ? { codigo: doc.codigo_verificador, url: `${origem}/verificar?codigo=${encodeURIComponent(doc.codigo_verificador)}` }
      : null,
    autor: autor?.nome || orgao.nome,
    assunto: doc.nivel_acesso === "publico" ? doc.assunto : titulo,
  }, await carregarRecursos(origem));

  await supabase.rpc("registrar_evento", {
    p_orgao: orgao.id, p_acao: "gerar_pdf", p_detalhes: { documento: doc.id, formato: "PDF/A-2B" },
  });

  const arquivo = `${tipo.sigla}-${doc.numero}-${doc.ano}.pdf`;
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${new URL(request.url).searchParams.get("baixar") ? "attachment" : "inline"}; filename="${arquivo}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
