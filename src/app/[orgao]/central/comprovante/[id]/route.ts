import { origemAtual } from "@/lib/verificacao";
import { NextResponse } from "next/server";
import { formatarDia, formatarDocumentoPessoa, ROTULO_ABERTURA, type Comprovante } from "@/lib/central";
import { getOrgaoPorSlug } from "@/lib/dal";
import { gerarPdf } from "@/lib/pdf/gerar";
import { carregarRecursos } from "@/lib/pdf/recursos";
import { formatarDataExtenso, formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { formatarCnpj } from "@/lib/tipos";

// Comprovante de protocolização (req. 123 e 186), para o requerente ou para a equipe do órgão.
export async function GET(request: Request, { params }: RouteContext<"/[orgao]/central/comprovante/[id]">) {
  const { orgao: slug, id } = await params;
  const orgao = await getOrgaoPorSlug(slug);
  if (!orgao) return new NextResponse("Órgão não encontrado.", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.rpc("central_comprovante", { p_documento: id });
  const c = data as Comprovante | null;
  if (!c) return new NextResponse("Comprovante não encontrado. Entre na Central de Atendimento.", { status: 404 });

  const origem = await origemAtual();
  const consulta = `${origem}/${slug}/protocolo?codigo=${encodeURIComponent(c.codigo_verificador)}`;
  const linhas: [string, string][] = [
    ["Protocolo", c.protocolo],
    ["Recebido em", formatarDataHora(c.criado_em)],
    ["Serviço", c.servico ?? c.tipo],
    ["Assunto", c.assunto],
    ["Setor destinatário", c.setor ?? "Protocolo geral"],
    ["Forma de abertura", ROTULO_ABERTURA[c.forma_abertura]],
    ["Requerente", `${c.requerente ?? ""}${c.documento_requerente ? ` · ${formatarDocumentoPessoa(c.documento_requerente)}` : ""}`],
    ["Prazo previsto", c.vence_em ? formatarDia(c.vence_em) : "Conforme a Carta de Serviços"],
    ["Código verificador", c.codigo_verificador],
  ];
  const escapar = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<table><tbody>${linhas.map(([r, v]) => `<tr><td><strong>${escapar(r)}</strong></td><td>${escapar(v)}</td></tr>`).join("")}</tbody></table>`
    + `<p>Acompanhe o andamento em ${escapar(`${origem}/${slug}/central/protocolos`)} ou pelo QR Code abaixo, informando o código verificador.</p>`
    + `<p>Este comprovante confirma o recebimento da solicitação. Ele não significa deferimento do pedido.</p>`;

  const bytes = await gerarPdf({
    titulo: "COMPROVANTE DE PROTOCOLO",
    cabecalho: {
      orgao: orgao.nome,
      setor: "Central de Atendimento",
      linha: [orgao.endereco, `${orgao.municipio}/${orgao.uf}`, orgao.cnpj && `CNPJ ${formatarCnpj(orgao.cnpj)}`].filter(Boolean).join(" · "),
    },
    local: `${orgao.municipio}/${orgao.uf}, ${formatarDataExtenso(c.criado_em)}.`,
    campos: [],
    html,
    assinatura: null,
    rodape: `Protocolo ${c.protocolo} · Comprovante gerado em ${formatarDataHora(new Date().toISOString())}`,
    verificacao: { codigo: c.codigo_verificador, url: consulta },
    autor: orgao.nome,
    assunto: `Comprovante do protocolo ${c.protocolo}`,
  }, await carregarRecursos(origem));

  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="comprovante-${c.protocolo.replace("/", "-")}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
