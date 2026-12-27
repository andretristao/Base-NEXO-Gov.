import "server-only";
import fontkit from "@cantoo/fontkit";
import {
  PDFDict, PDFDocument, PDFName, PDFNumber, PDFArray, PDFRawStream, rgb, type PDFFont, type PDFPage,
} from "@cantoo/pdf-lib";
import jpeg from "jpeg-js";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import { gerarPdfDocumento } from "@/lib/pdf/documento";
import { carregarRecursos } from "@/lib/pdf/recursos";
import { formatarDataHora, formatarTamanho, identificacao, rotuloMovimentacao } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import type { createClient } from "@/lib/supabase/server";
import type { Orgao } from "@/lib/tipos";

type Cliente = Awaited<ReturnType<typeof createClient>>;

// Árvore do processo (req. 111 a 114): PDF compilado, paginado e em ordem cronológica, com
// documentos (na versão assinada, quando houver), despachos, manifestações, anexos, notas internas
// e referências. Arquivos que não viram PDF ficam identificados e disponíveis no formato original.
import { GENEROS, type Genero } from "@/lib/pdf/arvore-generos";
export { GENEROS, type Genero };

const A4: [number, number] = [595.28, 841.89];
const M = { x: 56, topo: 70, base: 60 };
const LARGURA = A4[0] - 2 * M.x;
const LIMITE_ANEXOS = 40 * 1024 * 1024;

type Fontes = { r: PDFFont; b: PDFFont };
type Item = { quando: string; genero: Genero; titulo: string; original?: string; paginaNova?: boolean; montar: (e: Escritor) => Promise<void> };
type Indice = { quando: string; genero: Genero; titulo: string; folha: number; original?: string };

// Texto corrido em páginas A4, com quebra de linha e de página.
class Escritor {
  pagina!: PDFPage;
  y = 0;
  constructor(public pdf: PDFDocument, public f: Fontes) {}
  get folha() { return this.pdf.getPageCount(); }
  novaPagina() { this.pagina = this.pdf.addPage(A4); this.y = A4[1] - M.topo; }
  garantir(altura: number) { if (!this.pagina || this.y - altura < M.base) this.novaPagina(); }
  linhas(texto: string, fonte: PDFFont, tam: number, largura = LARGURA) {
    const saida: string[] = [];
    for (const par of limpar(texto).split("\n")) {
      let atual = "";
      for (const palavra of par.split(/ +/)) {
        const teste = atual ? `${atual} ${palavra}` : palavra;
        if (fonte.widthOfTextAtSize(teste, tam) <= largura) { atual = teste; continue; }
        if (atual) saida.push(atual);
        // palavra maior que a linha: corta
        let resto = palavra;
        while (fonte.widthOfTextAtSize(resto, tam) > largura) {
          let n = resto.length;
          while (n > 1 && fonte.widthOfTextAtSize(resto.slice(0, n), tam) > largura) n--;
          saida.push(resto.slice(0, n)); resto = resto.slice(n);
        }
        atual = resto;
      }
      saida.push(atual);
    }
    return saida;
  }
  texto(texto: string, { negrito = false, tam = 10.5, cor = rgb(0.1, 0.1, 0.1), recuo = 0 } = {}) {
    const fonte = negrito ? this.f.b : this.f.r;
    for (const l of this.linhas(texto, fonte, tam, LARGURA - recuo)) {
      this.garantir(tam * 1.45);
      this.pagina.drawText(l, { x: M.x + recuo, y: this.y - tam, size: tam, font: fonte, color: cor });
      this.y -= tam * 1.45;
    }
  }
  espaco(p = 8) { this.y -= p; }
  regua() {
    this.garantir(14);
    this.pagina.drawLine({ start: { x: M.x, y: this.y - 4 }, end: { x: A4[0] - M.x, y: this.y - 4 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
    this.y -= 12;
  }
  cabecalhoItem(genero: string, titulo: string, detalhe?: string) {
    this.garantir(60);
    this.regua();
    this.texto(genero.toUpperCase(), { negrito: true, tam: 8.5, cor: rgb(0.35, 0.35, 0.35) });
    this.texto(titulo, { negrito: true, tam: 12 });
    if (detalhe) this.texto(detalhe, { tam: 9, cor: rgb(0.3, 0.3, 0.3) });
    this.espaco(4);
  }
}

function limpar(t: string) {
  return t.replace(/\r/g, "").replace(/\t/g, "    ").replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200f\ufeff]/g, "");
}

async function baixar(supabase: Cliente, caminho: string) {
  const { data, error } = await supabase.storage.from("protocolo").download(caminho);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

async function anexarPdf(e: Escritor, bytes: Uint8Array) {
  const origem = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const paginas = await e.pdf.copyPages(origem, origem.getPageIndices());
  for (const p of paginas) e.pdf.addPage(p);
  e.pagina = undefined as unknown as PDFPage;
}

export async function gerarArvore(supabase: Cliente, orgao: Orgao, id: string, opcoes: {
  generos: Genero[]; comprimir: boolean; verCompleto: boolean; origem: string; usuario: string;
}) {
  const [{ data: doc }, config] = await Promise.all([
    supabase.from("documentos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    carregarConfiguracao(orgao.id),
  ]);
  if (!doc) return null;
  const ver = opcoes.verCompleto;
  const mask = (t: string | null) => mascararDocumentos(t, ver) ?? "";
  const tipo = config.tipos.find((t) => t.id === doc.tipo_id)!;
  const numero = identificacao(tipo.sigla, doc.numero, doc.ano, doc.identificador);
  const quer = new Set(opcoes.generos);

  const [{ data: movs }, { data: interacoes }, { data: anexos }, { data: vinculos }] = await Promise.all([
    supabase.from("tramitacoes").select("id, tipo, etapa_nome, setor_nome, despacho, usuario_id, setor_usuario_nome, usuario_destino_nome, resultado_nome, criado_em")
      .eq("documento_id", id).order("id"),
    supabase.from("documento_interacoes").select("id, lado, autor_nome, setor_nome, texto, criado_em").eq("documento_id", id).order("id"),
    supabase.from("anexos").select("id, nome_arquivo, caminho, tipo_mime, tamanho, criado_em, situacao, avaliacao_motivo, externo").eq("documento_id", id)
      .order("criado_em"),
    supabase.from("documento_vinculos").select("documento_id, relacao, criado_em").eq("vinculado_id", id).eq("relacao", "complementar"),
  ]);
  const idsPessoas = [...new Set((movs ?? []).map((m) => m.usuario_id).filter(Boolean))] as string[];
  const { data: pessoas } = idsPessoas.length ? await supabase.from("usuarios").select("id, nome, email").in("id", idsPessoas) : { data: [] };
  const nome = new Map((pessoas ?? []).map((p) => [p.id, p.nome || p.email]));

  const recursos = await carregarRecursos(opcoes.origem);
  const itens: Item[] = [];

  // Documento (o principal e os complementares): versão assinada, se houver, senão o PDF/A atual.
  const documentoPdf = async (docId: string) => {
    const { data: versao } = await supabase.from("pdf_versoes").select("id, versao, caminho, sha256").eq("documento_id", docId)
      .is("anexo_id", null).order("versao", { ascending: false }).limit(1).maybeSingle();
    const { data: assinaturas } = versao
      ? await supabase.from("assinaturas").select("nome, cpf, funcao, modalidade, criado_em").eq("documento_id", docId).is("anexo_id", null).order("criado_em")
      : { data: [] };
    const bytes = versao ? await baixar(supabase, versao.caminho) : (await gerarPdfDocumento(supabase, orgao, docId, ver, opcoes.origem))?.bytes ?? null;
    return { versao, assinaturas: assinaturas ?? [], bytes };
  };
  const montarDocumento = (docId: string) => async (e: Escritor) => {
    const { versao, assinaturas, bytes } = await documentoPdf(docId);
    if (bytes) await anexarPdf(e, bytes);
    if (versao && assinaturas.length) {
      e.novaPagina();
      e.cabecalhoItem("Assinaturas eletrônicas", `Versão ${versao.versao} do PDF assinado`,
        `SHA-256 do arquivo original: ${versao.sha256}`);
      for (const a of assinaturas) {
        e.texto(`${a.nome} · CPF ${mask(a.cpf)}${a.funcao ? ` · ${a.funcao}` : ""} · ${a.modalidade === "qualificada" ? "assinatura qualificada (ICP-Brasil)" : "assinatura avançada"} · ${formatarDataHora(a.criado_em)}`);
      }
      e.espaco();
      e.texto(`As páginas acima reproduzem o documento assinado. Para validar as assinaturas, baixe o arquivo original em ${opcoes.origem}/${orgao.slug}/assinados/${versao.id} e confira em ${opcoes.origem}/verificar/assinatura.`, { tam: 9 });
    }
  };

  if (quer.has("documentos")) {
    itens.push({ quando: doc.criado_em, genero: "documentos", titulo: `${tipo.nome} ${numero}: ${doc.assunto}`, paginaNova: true, montar: montarDocumento(doc.id) });
    const comp = (vinculos ?? []).map((v) => v.documento_id as string);
    const { data: compDocs } = comp.length
      ? await supabase.from("documentos").select("id, numero, ano, identificador, assunto, tipo_id, criado_em").in("id", comp)
      : { data: [] };
    for (const c of compDocs ?? []) {
      const t = config.tipos.find((x) => x.id === c.tipo_id);
      itens.push({ quando: c.criado_em, genero: "documentos", titulo: `Complementar: ${t?.nome ?? ""} ${identificacao(t?.sigla ?? "", c.numero, c.ano, c.identificador)}: ${c.assunto}`, paginaNova: true, montar: montarDocumento(c.id) });
    }
  }

  for (const m of movs ?? []) {
    const genero: Genero | null = m.tipo === "nota" ? "notas" : m.tipo === "vinculo" ? "mencoes" : m.despacho || m.resultado_nome ? "despachos" : null;
    if (!genero || !quer.has(genero)) continue;
    const quem = [m.usuario_id ? nome.get(m.usuario_id) : null, m.setor_usuario_nome].filter(Boolean).join(", ");
    const titulo = `${rotuloMovimentacao[m.tipo] ?? m.tipo}${m.etapa_nome ? ` · ${m.etapa_nome}` : ""}${m.setor_nome && genero === "despachos" ? ` → ${m.setor_nome}` : ""}`;
    itens.push({
      quando: m.criado_em, genero, titulo,
      montar: async (e) => {
        e.cabecalhoItem(GENEROS[genero], titulo, `${formatarDataHora(m.criado_em)}${quem ? ` · ${quem}` : ""}${m.usuario_destino_nome ? ` · responsável: ${m.usuario_destino_nome}` : ""}`);
        if (m.resultado_nome) e.texto(`Resultado: ${m.resultado_nome}`, { negrito: true });
        if (m.despacho) e.texto(mask(m.despacho));
        e.espaco();
      },
    });
  }

  if (quer.has("manifestacoes")) {
    for (const i of interacoes ?? []) {
      const titulo = i.lado === "externo" ? `Manifestação do requerente: ${i.autor_nome}` : `Resposta ao requerente: ${i.autor_nome}${i.setor_nome ? ` (${i.setor_nome})` : ""}`;
      itens.push({
        quando: i.criado_em, genero: "manifestacoes", titulo,
        montar: async (e) => { e.cabecalhoItem(GENEROS.manifestacoes, titulo, formatarDataHora(i.criado_em)); e.texto(mask(i.texto)); e.espaco(); },
      });
    }
  }

  if (quer.has("anexos")) {
    const total = (anexos ?? []).reduce((s, a) => s + Number(a.tamanho ?? 0), 0);
    if (total > LIMITE_ANEXOS) throw new Error("Os anexos passam de 40 MB. Gere uma versão personalizada sem anexos e baixe-os no ZIP.");
    for (const a of anexos ?? []) {
      const nomeArq = a.nome_arquivo.toLowerCase();
      const pdf = a.tipo_mime === "application/pdf" || nomeArq.endsWith(".pdf");
      const img = /^image\/(png|jpe?g)$/.test(a.tipo_mime ?? "") || /\.(png|jpe?g)$/.test(nomeArq);
      const link = `${opcoes.origem}/${orgao.slug}/anexos/${a.id}`;
      const situacao = a.situacao === "aprovado" ? " · aprovado" : a.situacao === "reprovado" ? ` · reprovado${a.avaliacao_motivo ? `: ${a.avaliacao_motivo}` : ""}` : "";
      const titulo = `Anexo: ${a.nome_arquivo}`;
      const detalhe = `${formatarDataHora(a.criado_em)} · ${formatarTamanho(a.tamanho)}${a.externo ? " · enviado pelo requerente" : ""}${situacao}`;
      const naoConversivel = async (e: Escritor, motivo: string) => {
        e.cabecalhoItem(GENEROS.anexos, titulo, detalhe);
        e.texto(`${motivo} O arquivo está disponível no formato original em ${link} e no ZIP de anexos do processo.`);
        e.espaco();
      };
      itens.push({
        quando: a.criado_em, genero: "anexos", titulo, original: pdf || img ? undefined : link, paginaNova: pdf || img,
        montar: async (e) => {
          if (!pdf && !img) return naoConversivel(e, "Arquivo em formato que não é convertido para PDF.");
          const bytes = await baixar(supabase, a.caminho);
          if (!bytes) return naoConversivel(e, "Não foi possível ler o arquivo agora.");
          e.novaPagina();
          e.cabecalhoItem(GENEROS.anexos, titulo, detalhe);
          try {
            if (pdf) { await anexarPdf(e, bytes); return; }
            const imagem = bytes[0] === 0x89 ? await e.pdf.embedPng(bytes) : await e.pdf.embedJpg(bytes);
            const escala = Math.min(LARGURA / imagem.width, (e.y - M.base) / imagem.height, 1);
            const w = imagem.width * escala, h = imagem.height * escala;
            e.pagina.drawImage(imagem, { x: M.x + (LARGURA - w) / 2, y: e.y - h, width: w, height: h });
            e.y -= h + 8;
          } catch {
            await naoConversivel(e, "O arquivo está danificado ou protegido e não pôde ser convertido.");
          }
        },
      });
    }
  }

  itens.sort((a, b) => a.quando.localeCompare(b.quando));

  // Corpo
  const corpo = await PDFDocument.create();
  corpo.registerFontkit(fontkit);
  const fontes: Fontes = { r: await corpo.embedFont(recursos.regular, { subset: true }), b: await corpo.embedFont(recursos.negrito, { subset: true }) };
  const escritor = new Escritor(corpo, fontes);
  const indice: Indice[] = [];
  for (const item of itens) {
    // começa onde o texto anterior parou; PDFs e imagens abrem página nova
    const folha = escritor.pagina && !item.paginaNova ? corpo.getPageCount() : corpo.getPageCount() + 1;
    await item.montar(escritor);
    indice.push({ quando: item.quando, genero: item.genero, titulo: item.titulo, folha, original: item.original });
  }
  if (corpo.getPageCount() === 0) { escritor.novaPagina(); escritor.texto("Nenhum ato dos gêneros escolhidos neste processo."); }

  // Capa e índice: o número das folhas depende do tamanho do próprio índice.
  const versao = opcoes.generos.length === Object.keys(GENEROS).length ? "completa" : `personalizada (${opcoes.generos.map((g) => GENEROS[g].toLowerCase()).join(", ")})`;
  let capaPaginas = 1;
  let final: PDFDocument | null = null;
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const capa = await PDFDocument.create();
    capa.registerFontkit(fontkit);
    const fc: Fontes = { r: await capa.embedFont(recursos.regular, { subset: true }), b: await capa.embedFont(recursos.negrito, { subset: true }) };
    const e = new Escritor(capa, fc);
    e.novaPagina();
    e.texto(orgao.nome, { negrito: true, tam: 13 });
    e.texto(`${orgao.municipio}/${orgao.uf}`, { tam: 9 });
    e.espaco(18);
    e.texto("ÁRVORE DO PROCESSO", { negrito: true, tam: 16 });
    e.texto(`${tipo.nome} ${numero} · protocolo ${doc.protocolo}`, { negrito: true, tam: 12 });
    e.espaco(6);
    e.texto(`Assunto: ${doc.assunto}`);
    if (doc.interessado) e.texto(`Interessado: ${mask(doc.interessado)}`);
    e.texto(`Aberto em ${formatarDataHora(doc.criado_em)}${doc.arquivado_em ? ` · arquivado em ${formatarDataHora(doc.arquivado_em)}` : ""}`);
    e.texto(`Versão ${versao}${opcoes.comprimir ? ", comprimida" : ""}. Gerada em ${formatarDataHora(new Date().toISOString())} por ${opcoes.usuario}.`);
    if (doc.nivel_acesso === "sigiloso") e.texto("DOCUMENTO SIGILOSO: acesso restrito às pessoas autorizadas.", { negrito: true, cor: rgb(0.7, 0.1, 0.1) });
    if (doc.codigo_verificador) e.texto(`Código verificador: ${doc.codigo_verificador} (${opcoes.origem}/verificar?codigo=${doc.codigo_verificador})`, { tam: 9 });
    e.espaco(14);
    e.texto("Índice cronológico", { negrito: true, tam: 12 });
    e.espaco(4);
    for (const [n, i] of indice.entries()) {
      e.texto(`${n + 1}. fl. ${i.folha + capaPaginas} · ${formatarDataHora(i.quando)} · ${GENEROS[i.genero]}`, { negrito: true, tam: 9 });
      e.texto(`${mask(i.titulo)}${i.original ? " (formato original, fora do PDF)" : ""}`, { tam: 9, recuo: 12 });
    }
    const originais = indice.filter((i) => i.original);
    if (originais.length) {
      e.espaco(10);
      e.texto("Arquivos não convertidos para PDF, disponíveis no formato original:", { negrito: true, tam: 10 });
      for (const o of originais) e.texto(`${o.titulo}: ${o.original}`, { tam: 9, recuo: 12 });
    }
    if (capa.getPageCount() !== capaPaginas) { capaPaginas = capa.getPageCount(); continue; }
    final = await PDFDocument.create();
    for (const p of await final.copyPages(capa, capa.getPageIndices())) final.addPage(p);
    for (const p of await final.copyPages(corpo, corpo.getPageIndices())) final.addPage(p);
    break;
  }
  if (!final) throw new Error("Não foi possível montar o índice da árvore.");

  // Paginação em todas as folhas
  final.registerFontkit(fontkit);
  const fr = await final.embedFont(recursos.regular, { subset: true });
  const total = final.getPageCount();
  final.getPages().forEach((p, i) => {
    const { width, height } = p.getSize();
    const topo = `Processo ${doc.protocolo} · fl. ${i + 1} de ${total}`;
    const tw = fr.widthOfTextAtSize(topo, 8);
    p.drawRectangle({ x: width - tw - 30, y: height - 26, width: tw + 12, height: 14, color: rgb(1, 1, 1), opacity: 0.85 });
    p.drawText(topo, { x: width - tw - 24, y: height - 22, size: 8, font: fr, color: rgb(0.25, 0.25, 0.25) });
    const pe = `${orgao.nome} · árvore ${versao.startsWith("completa") ? "completa" : "personalizada"} · ${doc.nivel_acesso === "sigiloso" ? "SIGILOSO · " : ""}${numero}`;
    p.drawText(limpar(pe).slice(0, 130), { x: 30, y: 14, size: 7, font: fr, color: rgb(0.4, 0.4, 0.4) });
  });
  final.setTitle(`Árvore do processo ${doc.protocolo}`);
  final.setAuthor(orgao.nome);
  final.setSubject(doc.nivel_acesso === "publico" ? doc.assunto : `${tipo.nome} ${numero}`);
  final.setProducer("NEXO Gov");
  final.setCreator("NEXO Gov · árvore do processo");

  if (opcoes.comprimir) comprimirImagens(final);
  const bytes = await final.save({ useObjectStreams: opcoes.comprimir });
  return { bytes, arquivo: `arvore-${doc.protocolo.replace("/", "-")}${opcoes.comprimir ? "-comprimida" : ""}.pdf`, doc, folhas: total };
}

// Versão comprimida (req. 114): fotos e digitalizações em JPEG são reduzidas para cerca de 150 dpi
// numa folha A4 e regravadas com qualidade menor. O texto e a estrutura não mudam.
function comprimirImagens(pdf: PDFDocument) {
  const MAX = 1240;
  for (const [ref, obj] of pdf.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (d.get(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
    const filtro = d.get(PDFName.of("Filter"));
    const dct = filtro === PDFName.of("DCTDecode") || (filtro instanceof PDFArray && filtro.size() === 1 && filtro.get(0) === PDFName.of("DCTDecode"));
    if (!dct || d.get(PDFName.of("SMask")) || d.get(PDFName.of("Mask")) || d.get(PDFName.of("Decode"))) continue;
    const cs = d.get(PDFName.of("ColorSpace"));
    if (cs !== PDFName.of("DeviceRGB") && cs !== PDFName.of("DeviceGray")) continue;
    try {
      const img = jpeg.decode(obj.contents, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 });
      const escala = Math.min(1, MAX / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * escala)), h = Math.max(1, Math.round(img.height * escala));
      const dados = escala < 1 ? reduzir(img.data, img.width, img.height, w, h) : img.data;
      const novo = jpeg.encode({ data: dados, width: w, height: h }, 55).data;
      if (novo.length >= obj.contents.length) continue;
      const dict = PDFDict.withContext(pdf.context);
      for (const [k, v] of d.entries()) dict.set(k, v);
      dict.set(PDFName.of("Width"), PDFNumber.of(w));
      dict.set(PDFName.of("Height"), PDFNumber.of(h));
      dict.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
      dict.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
      dict.set(PDFName.of("Length"), PDFNumber.of(novo.length));
      dict.delete(PDFName.of("DecodeParms"));
      pdf.context.assign(ref, PDFRawStream.of(dict, new Uint8Array(novo)));
    } catch {
      // imagem que o decodificador não lê: fica como está
    }
  }
}

// Redução por média de área (sem serrilhado).
function reduzir(orig: Uint8Array, w: number, h: number, nw: number, nh: number) {
  const saida = new Uint8Array(nw * nh * 4);
  const fx = w / nw, fy = h / nh;
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * w + xx) * 4;
          r += orig[i]; g += orig[i + 1]; b += orig[i + 2]; n++;
        }
      }
      const o = (y * nw + x) * 4;
      saida[o] = r / n; saida[o + 1] = g / n; saida[o + 2] = b / n; saida[o + 3] = 255;
    }
  }
  return saida;
}

