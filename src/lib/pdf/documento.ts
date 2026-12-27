import "server-only";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import { gerarPdf } from "@/lib/pdf/gerar";
import { carregarRecursos } from "@/lib/pdf/recursos";
import { formatarDataExtenso, formatarDataHora, identificacao } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import type { createClient } from "@/lib/supabase/server";
import { sanitizarHtml, ehHtml, htmlDoTexto } from "@/lib/texto-rico";
import { ehEstrutura, exibirValor, type CampoFormulario, type Respostas } from "@/lib/formularios";
import { formatarCnpj, type Orgao } from "@/lib/tipos";

type Cliente = Awaited<ReturnType<typeof createClient>>;

// PDF/A-2B de um documento do sistema. ver = sem máscara de dados pessoais (versão oficial,
// usada também como base da assinatura).
export async function gerarPdfDocumento(supabase: Cliente, orgao: Orgao, id: string, ver: boolean, origem: string) {
  const [{ data: doc }, config] = await Promise.all([
    supabase.from("documentos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    carregarConfiguracao(orgao.id),
  ]);
  if (!doc) return null;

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
  const numero = identificacao(tipo.sigla, doc.numero, doc.ano, doc.identificador).replace(`${tipo.sigla} `, "");
  const titulo = `${tipo.nome} ${numero}`;

  const campos = [
    doc.destinatario && { rotulo: "Ao", valor: mascararDocumentos(doc.destinatario, ver) ?? "" },
    paraSetores && { rotulo: "Para", valor: paraSetores },
    !doc.destinatario && !paraSetores && setor && setor.id !== setorAutor?.id && { rotulo: "Para", valor: setor.nome },
    { rotulo: "Assunto", valor: doc.assunto },
    doc.interessado && { rotulo: "Interessado", valor: mascararDocumentos(doc.interessado, ver) ?? "" },
  ].filter(Boolean) as { rotulo: string; valor: string }[];
  const texto = mascararDocumentos(doc.texto, ver) ?? "";

  // Respostas do formulário entram no PDF depois do texto (seções viram subtítulos).
  const { data: formularios } = await supabase.from("documento_formularios").select("nome, campos, respostas").eq("documento_id", id).order("preenchido_em");
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const htmlFormularios = ((formularios ?? []) as { nome: string; campos: CampoFormulario[]; respostas: Respostas }[]).map((f) => {
    const linhas = f.campos.map((c) => {
      if (c.tipo === "titulo") return `<p><strong><u>${esc(c.rotulo)}</u></strong></p>`;
      if (ehEstrutura(c) || !(c.id in f.respostas)) return "";
      return `<p><strong>${esc(c.rotulo)}:</strong> ${esc(mascararDocumentos(exibirValor(c, f.respostas[c.id]), ver) ?? "")}</p>`;
    }).join("");
    return `<hr/><p><strong>${esc(f.nome)}</strong></p>${linhas}`;
  }).join("");

  const bytes = await gerarPdf({
    titulo,
    cabecalho: {
      orgao: orgao.nome,
      setor: setorAutor?.nome,
      linha: [orgao.endereco, `${orgao.municipio}/${orgao.uf}`, orgao.cnpj && `CNPJ ${formatarCnpj(orgao.cnpj)}`].filter(Boolean).join(" · "),
    },
    local: `${orgao.municipio}/${orgao.uf}, ${formatarDataExtenso(doc.criado_em)}.`,
    campos,
    html: sanitizarHtml((ehHtml(texto) ? texto : htmlDoTexto(texto)) + htmlFormularios),
    assinatura: autor ? { nome: autor.nome || autor.email, cargo: lotacao?.cargo, setor: setorAutor?.nome } : null,
    rodape: `Protocolo ${doc.protocolo} · Gerado em ${formatarDataHora(new Date().toISOString())}${doc.nivel_acesso === "sigiloso" ? " · SIGILOSO" : ""}`,
    verificacao: doc.codigo_verificador
      ? { codigo: doc.codigo_verificador, url: `${origem}/verificar?codigo=${encodeURIComponent(doc.codigo_verificador)}` }
      : null,
    autor: autor?.nome || orgao.nome,
    assunto: doc.nivel_acesso === "publico" ? doc.assunto : titulo,
  }, await carregarRecursos(origem));

  const arquivo = `${tipo.sigla}-${doc.numero}-${doc.ano}.pdf`;
  return { bytes, arquivo, doc };
}
