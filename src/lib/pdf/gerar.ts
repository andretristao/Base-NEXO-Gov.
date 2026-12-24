// Geração de PDF/A-2B no servidor (funciona no Node e no Cloudflare Workers): fontes
// DejaVu embutidas, perfil de cor sRGB, metadados XMP e identificador do arquivo.
// O texto rico (HTML já sanitizado) é diagramado aqui: parágrafos, títulos, listas,
// citação, tabela, imagem, negrito, itálico, sublinhado, riscado, cor, tamanho e alinhamento.
import fontkit from "@cantoo/fontkit";
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import {
  PDFDocument, PDFFont, PDFHexString, PDFName, PDFPage, PDFString, rgb, type PDFImage, type RGB,
} from "@cantoo/pdf-lib";
import QRCode from "qrcode";

export type Recursos = { regular: Uint8Array; negrito: Uint8Array; italico: Uint8Array; negritoItalico: Uint8Array; icc: Uint8Array };

export type DadosPdf = {
  titulo: string;
  cabecalho: { orgao: string; setor?: string | null; linha?: string | null };
  local: string;
  campos: { rotulo: string; valor: string }[];
  html: string;
  assinatura?: { nome: string; cargo?: string | null; setor?: string | null } | null;
  rodape: string;
  verificacao?: { url: string; codigo: string } | null;
  autor?: string;
  assunto?: string;
};

const A4 = { largura: 595.28, altura: 841.89 };
const MARGEM = { esquerda: 62, direita: 56, topo: 56, base: 64 };
const LARGURA_UTIL = A4.largura - MARGEM.esquerda - MARGEM.direita;
const PRETO = rgb(0.1, 0.1, 0.1);

type Estilo = { negrito: boolean; italico: boolean; sublinhado: boolean; riscado: boolean; cor: RGB; tamanho: number };
type Trecho = { texto: string; estilo: Estilo };
type Alinhamento = "left" | "center" | "right" | "justify";

function corCss(valor: string | undefined): RGB | null {
  if (!valor) return null;
  const v = valor.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
    return rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
  }
  const m = v.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? rgb(+m[1] / 255, +m[2] / 255, +m[3] / 255) : null;
}

function estiloCss(el: Element): Record<string, string> {
  const saida: Record<string, string> = {};
  for (const parte of (el.attribs?.style ?? "").split(";")) {
    const [k, ...v] = parte.split(":");
    if (k && v.length) saida[k.trim().toLowerCase()] = v.join(":").trim();
  }
  return saida;
}

function tamanhoCss(valor: string | undefined, base: number) {
  if (!valor) return base;
  const px = valor.match(/^([\d.]+)px$/);
  if (px) return Math.max(6, Math.min(36, +px[1] * 0.75));
  const pt = valor.match(/^([\d.]+)pt$/);
  if (pt) return Math.max(6, Math.min(36, +pt[1]));
  const em = valor.match(/^([\d.]+)(em|rem)$/);
  return em ? base * +em[1] : base;
}

function decodificar(t: string) {
  return t.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
}

class Diagramador {
  pdf: PDFDocument;
  fontes: { r: PDFFont; b: PDFFont; i: PDFFont; bi: PDFFont };
  pagina!: PDFPage;
  y = 0;
  paginas: PDFPage[] = [];
  // só mede (altura de células de tabela): não desenha nem quebra página
  simular: boolean;

  constructor(pdf: PDFDocument, fontes: Diagramador["fontes"], simular = false) {
    this.pdf = pdf;
    this.fontes = fontes;
    this.simular = simular;
    if (!simular) this.novaPagina();
  }

  fonte(e: Estilo) {
    return e.negrito && e.italico ? this.fontes.bi : e.negrito ? this.fontes.b : e.italico ? this.fontes.i : this.fontes.r;
  }

  novaPagina() {
    this.pagina = this.pdf.addPage([A4.largura, A4.altura]);
    this.paginas.push(this.pagina);
    this.y = A4.altura - MARGEM.topo;
  }

  garantir(altura: number) {
    if (this.simular) return;
    if (this.y - altura < MARGEM.base) this.novaPagina();
  }

  // Quebra trechos com estilos em linhas que cabem na largura e desenha.
  paragrafo(trechos: Trecho[], opcoes: { alinhar?: Alinhamento; recuo?: number; largura?: number; xBase?: number; espacoDepois?: number; marcador?: string } = {}) {
    const recuo = opcoes.recuo ?? 0;
    const xBase = (opcoes.xBase ?? MARGEM.esquerda) + recuo;
    const largura = (opcoes.largura ?? LARGURA_UTIL) - recuo;
    const alinhar = opcoes.alinhar ?? "left";
    type Palavra = { texto: string; estilo: Estilo; largura: number; espaco: number; quebra?: boolean };
    const palavras: Palavra[] = [];
    for (const t of trechos) {
      const partes = t.texto.split(/(\n| +)/);
      for (const p of partes) {
        if (p === "") continue;
        if (p === "\n") { palavras.push({ texto: "", estilo: t.estilo, largura: 0, espaco: 0, quebra: true }); continue; }
        const f = this.fonte(t.estilo);
        if (/^ +$/.test(p)) {
          if (palavras.length) palavras[palavras.length - 1].espaco += f.widthOfTextAtSize(" ", t.estilo.tamanho);
          continue;
        }
        palavras.push({ texto: p, estilo: t.estilo, largura: f.widthOfTextAtSize(p, t.estilo.tamanho), espaco: 0 });
      }
    }
    if (!palavras.length) { this.y -= 8; return; }

    const linhas: Palavra[][] = [];
    let atual: Palavra[] = [];
    let ocupado = 0;
    for (const p of palavras) {
      if (p.quebra) { linhas.push(atual); atual = []; ocupado = 0; continue; }
      const anterior = atual[atual.length - 1];
      const extra = (anterior?.espaco ?? 0) + p.largura;
      if (atual.length && ocupado + extra > largura) { linhas.push(atual); atual = []; ocupado = 0; }
      // palavra maior que a linha: corta em pedaços
      if (p.largura > largura) {
        const f = this.fonte(p.estilo);
        let resto = p.texto;
        while (resto) {
          let n = resto.length;
          while (n > 1 && f.widthOfTextAtSize(resto.slice(0, n), p.estilo.tamanho) > largura) n--;
          const pedaco = resto.slice(0, n);
          linhas.push([{ ...p, texto: pedaco, largura: f.widthOfTextAtSize(pedaco, p.estilo.tamanho), espaco: 0 }]);
          resto = resto.slice(n);
        }
        continue;
      }
      ocupado += atual.length ? (atual[atual.length - 1].espaco + p.largura) : p.largura;
      atual.push(p);
    }
    if (atual.length) linhas.push(atual);

    linhas.forEach((linha, indice) => {
      const altura = Math.max(10, ...linha.map((p) => p.estilo.tamanho)) * 1.45;
      this.garantir(altura);
      const ultima = indice === linhas.length - 1;
      const naturais = linha.reduce((s, p, i) => s + p.largura + (i < linha.length - 1 ? p.espaco : 0), 0);
      let x = xBase;
      let folga = 0;
      if (alinhar === "center") x += (largura - naturais) / 2;
      else if (alinhar === "right") x += largura - naturais;
      else if (alinhar === "justify" && !ultima && linha.length > 1) folga = (largura - naturais) / (linha.length - 1);
      const base = this.y - altura * 0.75;
      if (this.simular) { this.y -= altura; return; }
      if (indice === 0 && opcoes.marcador) {
        const e = linha[0]?.estilo;
        this.pagina.drawText(opcoes.marcador, { x: xBase - 14, y: base, size: e?.tamanho ?? 11, font: this.fontes.r, color: PRETO });
      }
      // Sem justificação, palavras seguidas com o mesmo estilo saem num só texto (melhor para
      // busca e leitores de tela); justificado, cada palavra é posicionada.
      const grupos: { texto: string; estilo: Estilo; largura: number; espaco: number }[] = [];
      for (const p of linha) {
        const g = grupos[grupos.length - 1];
        if (folga === 0 && g && g.estilo === p.estilo && p.texto) {
          g.texto += " " + p.texto;
          g.largura += g.espaco + p.largura;
          g.espaco = p.espaco;
        } else {
          grupos.push({ texto: p.texto, estilo: p.estilo, largura: p.largura, espaco: p.espaco });
        }
      }
      for (const g of grupos) {
        if (g.texto) {
          this.pagina.drawText(g.texto, { x, y: base, size: g.estilo.tamanho, font: this.fonte(g.estilo), color: g.estilo.cor });
          const fim = x + g.largura;
          if (g.estilo.sublinhado) this.pagina.drawLine({ start: { x, y: base - 1.5 }, end: { x: fim, y: base - 1.5 }, thickness: 0.6, color: g.estilo.cor });
          if (g.estilo.riscado) this.pagina.drawLine({ start: { x, y: base + g.estilo.tamanho * 0.3 }, end: { x: fim, y: base + g.estilo.tamanho * 0.3 }, thickness: 0.6, color: g.estilo.cor });
        }
        x += g.largura + g.espaco + folga;
      }
      this.y -= altura;
    });
    this.y -= opcoes.espacoDepois ?? 6;
  }
}

const ESTILO_BASE: Estilo = { negrito: false, italico: false, sublinhado: false, riscado: false, cor: PRETO, tamanho: 11 };

function trechosDe(nos: ChildNode[], estilo: Estilo, saida: Trecho[] = []): Trecho[] {
  for (const no of nos) {
    if (no.type === "text") {
      const texto = decodificar((no as unknown as { data: string }).data).replace(/\s+/g, " ");
      if (texto) saida.push({ texto, estilo });
      continue;
    }
    if (no.type !== "tag") continue;
    const el = no as Element;
    const css = estiloCss(el);
    const nome = el.name.toLowerCase();
    if (nome === "br") { saida.push({ texto: "\n", estilo }); continue; }
    const novo: Estilo = {
      ...estilo,
      negrito: estilo.negrito || nome === "strong" || nome === "b" || /bold|[6-9]00/.test(css["font-weight"] ?? ""),
      italico: estilo.italico || nome === "em" || nome === "i" || css["font-style"] === "italic",
      sublinhado: estilo.sublinhado || nome === "u" || /underline/.test(css["text-decoration"] ?? ""),
      riscado: estilo.riscado || nome === "s" || nome === "del" || nome === "strike" || /line-through/.test(css["text-decoration"] ?? ""),
      cor: corCss(css.color) ?? (nome === "a" ? rgb(0.05, 0.3, 0.65) : estilo.cor),
      tamanho: tamanhoCss(css["font-size"], estilo.tamanho),
    };
    trechosDe(el.children, novo, saida);
  }
  // espaços nas bordas viram nada (o parágrafo já separa)
  if (saida.length) {
    saida[0] = { ...saida[0], texto: saida[0].texto.replace(/^ +/, "") };
    const u = saida.length - 1;
    saida[u] = { ...saida[u], texto: saida[u].texto.replace(/ +$/, "") };
  }
  return saida;
}

function alinhamento(el: Element): Alinhamento {
  const a = estiloCss(el)["text-align"];
  return a === "center" || a === "right" || a === "justify" ? a : "left";
}

async function imagem(pdf: PDFDocument, src: string): Promise<PDFImage | null> {
  const m = src.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
  if (!m) return null;
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  try {
    return m[1].toLowerCase() === "png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch {
    return null;
  }
}

async function blocos(d: Diagramador, nos: ChildNode[], recuo = 0) {
  for (const no of nos) {
    if (no.type === "text") {
      const t = decodificar((no as unknown as { data: string }).data).trim();
      if (t) d.paragrafo([{ texto: t, estilo: ESTILO_BASE }], { recuo, alinhar: "justify" });
      continue;
    }
    if (no.type !== "tag") continue;
    const el = no as Element;
    const nome = el.name.toLowerCase();
    if (nome === "p" || nome === "div") {
      if (el.children.some((c) => c.type === "tag" && ["p", "div", "table", "ul", "ol"].includes((c as Element).name))) {
        await blocos(d, el.children, recuo);
      } else {
        d.paragrafo(trechosDe(el.children, ESTILO_BASE), { recuo, alinhar: alinhamento(el) });
      }
    } else if (/^h[1-6]$/.test(nome)) {
      const tamanho = nome === "h1" ? 16 : nome === "h2" ? 14 : 12.5;
      d.y -= 4;
      d.garantir(tamanho * 3);
      d.paragrafo(trechosDe(el.children, { ...ESTILO_BASE, negrito: true, tamanho }), { recuo, alinhar: alinhamento(el), espacoDepois: 4 });
    } else if (nome === "ul" || nome === "ol") {
      let n = 1;
      for (const li of el.children) {
        if (li.type !== "tag" || (li as Element).name !== "li") continue;
        const item = li as Element;
        const internos = item.children.filter((c) => c.type === "tag" && ["ul", "ol"].includes((c as Element).name));
        const conteudo = item.children.filter((c) => !internos.includes(c));
        const trechos = conteudo.flatMap((c) =>
          c.type === "tag" && (c as Element).name === "p" ? trechosDe((c as Element).children, ESTILO_BASE) : trechosDe([c], ESTILO_BASE));
        d.paragrafo(trechos, { recuo: recuo + 22, marcador: nome === "ol" ? `${n}.` : "•", espacoDepois: 2 });
        if (internos.length) await blocos(d, internos, recuo + 22);
        n++;
      }
      d.y -= 4;
    } else if (nome === "blockquote") {
      const inicio = d.y;
      const pagina = d.pagina;
      await blocos(d, el.children, recuo + 16);
      if (d.pagina === pagina) {
        pagina.drawLine({ start: { x: MARGEM.esquerda + recuo + 4, y: inicio }, end: { x: MARGEM.esquerda + recuo + 4, y: d.y + 6 }, thickness: 2, color: rgb(0.6, 0.6, 0.6) });
      }
    } else if (nome === "table") {
      await tabela(d, el, recuo);
    } else if (nome === "img") {
      const img = await imagem(d.pdf, el.attribs?.src ?? "");
      if (img) {
        const larg = Math.min(LARGURA_UTIL - recuo, img.width * 0.75);
        const alt = (img.height / img.width) * larg;
        d.garantir(alt + 6);
        d.pagina.drawImage(img, { x: MARGEM.esquerda + recuo, y: d.y - alt, width: larg, height: alt });
        d.y -= alt + 8;
      }
    } else if (nome === "hr") {
      d.garantir(12);
      d.pagina.drawLine({ start: { x: MARGEM.esquerda, y: d.y - 6 }, end: { x: A4.largura - MARGEM.direita, y: d.y - 6 }, thickness: 0.5, color: PRETO });
      d.y -= 14;
    } else {
      // inline solto (strong, span...) vira parágrafo
      const t = trechosDe([el], ESTILO_BASE);
      if (t.length) d.paragrafo(t, { recuo });
    }
  }
}

async function tabela(d: Diagramador, el: Element, recuo: number) {
  const linhas: Element[] = [];
  const coletar = (nos: ChildNode[]) => {
    for (const n of nos) {
      if (n.type !== "tag") continue;
      const e = n as Element;
      if (e.name === "tr") linhas.push(e);
      else if (["thead", "tbody", "tfoot"].includes(e.name)) coletar(e.children);
    }
  };
  coletar(el.children);
  if (!linhas.length) return;
  const celulas = (tr: Element) => tr.children.filter((c) => c.type === "tag" && ["td", "th"].includes((c as Element).name)) as Element[];
  const colunas = Math.max(...linhas.map((l) => celulas(l).length));
  const largura = (LARGURA_UTIL - recuo) / colunas;
  const x0 = MARGEM.esquerda + recuo;
  for (const tr of linhas) {
    // mede a altura da linha desenhando numa página descartável
    const medidor = new Diagramador(d.pdf, d.fontes, true);
    let altura = 0;
    for (const td of celulas(tr)) {
      medidor.y = A4.altura - MARGEM.topo;
      medidor.paragrafo(trechosDe(td.children, { ...ESTILO_BASE, tamanho: 9.5, negrito: td.name === "th" }), { largura: largura - 8, xBase: 0, espacoDepois: 0 });
      altura = Math.max(altura, A4.altura - MARGEM.topo - medidor.y);
    }
    altura += 8;
    d.garantir(altura);
    const topo = d.y;
    celulas(tr).forEach((td, i) => {
      const x = x0 + i * largura;
      if (td.name === "th") d.pagina.drawRectangle({ x, y: topo - altura, width: largura, height: altura, color: rgb(0.93, 0.93, 0.93) });
      d.pagina.drawRectangle({ x, y: topo - altura, width: largura, height: altura, borderColor: PRETO, borderWidth: 0.5 });
      d.y = topo - 4;
      d.paragrafo(trechosDe(td.children, { ...ESTILO_BASE, tamanho: 9.5, negrito: td.name === "th" }),
        { largura: largura - 8, xBase: x + 4, espacoDepois: 0, alinhar: alinhamento(td) });
    });
    d.y = topo - altura;
  }
  d.y -= 8;
}

function desenharQr(pagina: PDFPage, texto: string, x: number, y: number, lado: number) {
  const qr = QRCode.create(texto, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const m = lado / n;
  for (let l = 0; l < n; l++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(l, c)) pagina.drawRectangle({ x: x + c * m, y: y + (n - 1 - l) * m, width: m + 0.05, height: m + 0.05, color: rgb(0, 0, 0) });
    }
  }
}

function xmp(titulo: string, autor: string, assunto: string, agora: string) {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(titulo)}</rdf:li></rdf:Alt></dc:title>
   <dc:creator><rdf:Seq><rdf:li>${esc(autor)}</rdf:li></rdf:Seq></dc:creator>
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(assunto)}</rdf:li></rdf:Alt></dc:description>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
   <xmp:CreatorTool>NEXO Gov</xmp:CreatorTool>
   <xmp:CreateDate>${agora}</xmp:CreateDate>
   <xmp:ModifyDate>${agora}</xmp:ModifyDate>
   <xmp:MetadataDate>${agora}</xmp:MetadataDate>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
   <pdf:Producer>NEXO Gov (pdf-lib)</pdf:Producer>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
   <pdfaid:part>2</pdfaid:part>
   <pdfaid:conformance>B</pdfaid:conformance>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

// Converte para PDF/A-2B: metadados XMP iguais ao dicionário Info, intenção de saída sRGB e /ID.
function tornarPdfA(pdf: PDFDocument, icc: Uint8Array, titulo: string, autor: string, assunto: string) {
  const agora = new Date();
  const iso = agora.toISOString().replace(/\.\d{3}Z$/, "Z");
  pdf.setTitle(titulo, { showInWindowTitleBar: true });
  pdf.setAuthor(autor);
  pdf.setSubject(assunto);
  pdf.setCreator("NEXO Gov");
  pdf.setProducer("NEXO Gov (pdf-lib)");
  pdf.setCreationDate(agora);
  pdf.setModificationDate(agora);
  pdf.setLanguage("pt-BR");

  const ctx = pdf.context;
  const metadados = ctx.stream(new TextEncoder().encode(xmp(titulo, autor, assunto, iso)), { Type: "Metadata", Subtype: "XML" });
  pdf.catalog.set(PDFName.of("Metadata"), ctx.register(metadados));

  const perfil = ctx.flateStream(icc, { N: 3 });
  const intencao = ctx.obj({
    Type: "OutputIntent",
    S: "GTS_PDFA1",
    OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"),
    Info: PDFString.of("sRGB IEC61966-2.1"),
    RegistryName: PDFString.of("http://www.color.org"),
    DestOutputProfile: ctx.register(perfil),
  });
  pdf.catalog.set(PDFName.of("OutputIntents"), ctx.obj([ctx.register(intencao)]));

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = PDFHexString.of(Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
}

export async function gerarPdf(dados: DadosPdf, recursos: Recursos): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fontes = {
    r: await pdf.embedFont(recursos.regular, { subset: true }),
    b: await pdf.embedFont(recursos.negrito, { subset: true }),
    i: await pdf.embedFont(recursos.italico, { subset: true }),
    bi: await pdf.embedFont(recursos.negritoItalico, { subset: true }),
  };
  const d = new Diagramador(pdf, fontes);

  // Cabeçalho do órgão
  d.paragrafo([{ texto: dados.cabecalho.orgao.toUpperCase(), estilo: { ...ESTILO_BASE, negrito: true, tamanho: 12.5 } }], { alinhar: "center", espacoDepois: 0 });
  if (dados.cabecalho.setor) d.paragrafo([{ texto: dados.cabecalho.setor, estilo: ESTILO_BASE }], { alinhar: "center", espacoDepois: 0 });
  if (dados.cabecalho.linha) d.paragrafo([{ texto: dados.cabecalho.linha, estilo: { ...ESTILO_BASE, tamanho: 8.5 } }], { alinhar: "center", espacoDepois: 2 });
  d.pagina.drawLine({ start: { x: MARGEM.esquerda, y: d.y }, end: { x: A4.largura - MARGEM.direita, y: d.y }, thickness: 1.2, color: PRETO });
  d.y -= 22;

  d.paragrafo([{ texto: dados.titulo.toUpperCase(), estilo: { ...ESTILO_BASE, negrito: true, tamanho: 13 } }], { espacoDepois: 2 });
  d.paragrafo([{ texto: dados.local, estilo: ESTILO_BASE }], { espacoDepois: 12 });
  for (const c of dados.campos) {
    d.paragrafo([{ texto: `${c.rotulo}: `, estilo: { ...ESTILO_BASE, negrito: true } }, { texto: c.valor, estilo: ESTILO_BASE }], { espacoDepois: 2 });
  }
  d.y -= 12;

  const documento = parseDocument(dados.html || "<p></p>", { decodeEntities: true });
  await blocos(d, documento.children);

  if (dados.assinatura) {
    d.y -= 24;
    d.garantir(60);
    d.paragrafo([{ texto: dados.assinatura.nome, estilo: { ...ESTILO_BASE, negrito: true } }], { alinhar: "center", espacoDepois: 0 });
    if (dados.assinatura.cargo) d.paragrafo([{ texto: dados.assinatura.cargo, estilo: ESTILO_BASE }], { alinhar: "center", espacoDepois: 0 });
    if (dados.assinatura.setor) d.paragrafo([{ texto: dados.assinatura.setor, estilo: ESTILO_BASE }], { alinhar: "center", espacoDepois: 0 });
  }

  // Rodapé em todas as páginas: identificação, página e verificação (QR na primeira).
  const total = d.paginas.length;
  d.paginas.forEach((p, i) => {
    p.drawLine({ start: { x: MARGEM.esquerda, y: 50 }, end: { x: A4.largura - MARGEM.direita, y: 50 }, thickness: 0.5, color: PRETO });
    const texto = `${dados.rodape} · Página ${i + 1} de ${total}`;
    p.drawText(texto, { x: MARGEM.esquerda, y: 38, size: 7.5, font: fontes.r, color: PRETO, maxWidth: LARGURA_UTIL - 60 });
    if (dados.verificacao) {
      p.drawText(`Código verificador ${dados.verificacao.codigo} · ${dados.verificacao.url.split("?")[0]}`,
        { x: MARGEM.esquerda, y: 27, size: 7.5, font: fontes.b, color: PRETO });
      desenharQr(p, dados.verificacao.url, A4.largura - MARGEM.direita - 44, 6, 40);
    }
  });

  tornarPdfA(pdf, recursos.icc, dados.titulo, dados.autor ?? dados.cabecalho.orgao, dados.assunto ?? dados.titulo);
  return pdf.save({ useObjectStreams: false });
}
