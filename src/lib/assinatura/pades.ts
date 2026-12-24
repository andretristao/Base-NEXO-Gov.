import { PDFArray, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFString } from "@cantoo/pdf-lib";
import { hex, sha256 } from "./cms";

// Campo de assinatura PAdES por atualização incremental: o PDF anterior fica intacto byte a
// byte, então as assinaturas já feitas continuam válidas (coassinatura sequencial).

const TAMANHO_CMS = 16384; // bytes reservados para o CMS (cadeia ICP com 4 certificados cabe com folga)
const MARCA = "**********";

export type Preparado = { pdf: Uint8Array; inicio: number; fim: number; hash: Uint8Array };

function procurar(bytes: Uint8Array, alvo: Uint8Array, aPartirDoFim = true) {
  const ultimo = bytes.length - alvo.length;
  const passo = aPartirDoFim ? -1 : 1;
  for (let i = aPartirDoFim ? ultimo : 0; aPartirDoFim ? i >= 0 : i <= ultimo; i += passo) {
    let ok = true;
    for (let j = 0; j < alvo.length; j++) if (bytes[i + j] !== alvo[j]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

const ascii = (s: string) => new TextEncoder().encode(s);

export async function contarAssinaturas(bytes: Uint8Array) {
  let n = 0;
  const alvo = ascii("/ByteRange");
  for (let i = 0; i <= bytes.length - alvo.length; i++) {
    let ok = true;
    for (let j = 0; j < alvo.length; j++) if (bytes[i + j] !== alvo[j]) { ok = false; break; }
    if (ok) n++;
  }
  return n;
}

export async function prepararPdf(original: Uint8Array, opcoes: {
  nome: string; motivo: string; local?: string; contato?: string; data: Date;
}): Promise<Preparado> {
  const doc = await PDFDocument.load(original, { forIncrementalUpdate: true, updateMetadata: false });
  if (doc.isEncrypted) throw new Error("PDF protegido por senha não pode ser assinado.");
  const pagina = doc.getPages()[0];
  const contexto = doc.context;
  const ordem = (await contarAssinaturas(original)) + 1;

  const byteRange = PDFArray.withContext(contexto);
  byteRange.push(PDFNumber.of(0));
  byteRange.push(PDFName.of(MARCA));
  byteRange.push(PDFName.of(MARCA));
  byteRange.push(PDFName.of(MARCA));
  const assinatura = contexto.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: byteRange,
    Contents: PDFHexString.of("0".repeat(TAMANHO_CMS * 2)),
    Name: PDFString.of(opcoes.nome),
    Reason: PDFString.of(opcoes.motivo),
    ...(opcoes.local ? { Location: PDFString.of(opcoes.local) } : {}),
    ...(opcoes.contato ? { ContactInfo: PDFString.of(opcoes.contato) } : {}),
    M: PDFString.fromDate(opcoes.data),
    Prop_Build: { Filter: { Name: "Adobe.PPKLite" }, App: { Name: "NEXO Gov" } },
  });
  // Fica fora de fluxo de objetos para que /Contents seja localizável no arquivo.
  const buffer = new Uint8Array(assinatura.sizeInBytes());
  assinatura.copyBytesInto(buffer, 0);
  const refAssinatura = contexto.register(PDFInvalidObject.of(buffer));

  const retangulo = contexto.obj([0, 0, 0, 0]);
  const aparencia = contexto.formXObject([], { BBox: [0, 0, 0, 0], Resources: {} });
  const widget = contexto.obj({
    Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: retangulo, V: refAssinatura,
    T: PDFString.of(`Assinatura${ordem}`), TU: PDFString.of(`Assinatura de ${opcoes.nome}`),
    F: 132, P: pagina.ref, AP: { N: contexto.register(aparencia) },
  });
  const refWidget = contexto.register(widget);

  let anotacoes = pagina.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
  if (!anotacoes) anotacoes = contexto.obj([]);
  anotacoes.push(refWidget);
  pagina.node.set(PDFName.of("Annots"), anotacoes);

  const form = doc.catalog.getOrCreateAcroForm();
  const flags = form.dict.lookupMaybe(PDFName.of("SigFlags"), PDFNumber)?.asNumber() ?? 0;
  form.dict.set(PDFName.of("SigFlags"), PDFNumber.of(flags | 3));
  let campos = form.dict.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!campos) { campos = contexto.obj([]); form.dict.set(PDFName.of("Fields"), campos); }
  campos.push(refWidget);

  const pdf = await doc.save({ useObjectStreams: false });
  if (procurar(pdf, original.subarray(0, Math.min(original.length, 1024)), false) !== 0 || pdf.length <= original.length) {
    throw new Error("a atualização incremental não preservou o PDF original");
  }

  const posMarca = procurar(pdf, ascii(`/ByteRange [ 0 /${MARCA} /${MARCA} /${MARCA} ]`));
  const posConteudo = procurar(pdf, ascii(`<${"0".repeat(TAMANHO_CMS * 2)}>`));
  if (posMarca < 0 || posConteudo < 0) throw new Error("não foi possível reservar o espaço da assinatura");
  const inicio = posConteudo;
  const fim = posConteudo + TAMANHO_CMS * 2 + 2;
  const faixa = `/ByteRange [0 ${inicio} ${fim} ${pdf.length - fim}]`;
  const tamanhoMarca = `/ByteRange [ 0 /${MARCA} /${MARCA} /${MARCA} ]`.length;
  if (faixa.length > tamanhoMarca) throw new Error("PDF grande demais para assinar");
  pdf.set(ascii(faixa.padEnd(tamanhoMarca, " ")), posMarca);

  const assinado = new Uint8Array(pdf.length - (fim - inicio));
  assinado.set(pdf.subarray(0, inicio), 0);
  assinado.set(pdf.subarray(fim), inicio);
  return { pdf, inicio, fim, hash: await sha256(assinado) };
}

export function embutirCms(preparado: Pick<Preparado, "pdf" | "inicio" | "fim">, cms: Uint8Array) {
  if (cms.length > TAMANHO_CMS) throw new Error("assinatura maior que o espaço reservado");
  const pdf = new Uint8Array(preparado.pdf);
  pdf.set(ascii(hex(cms).padEnd(TAMANHO_CMS * 2, "0")), preparado.inicio + 1);
  return pdf;
}
