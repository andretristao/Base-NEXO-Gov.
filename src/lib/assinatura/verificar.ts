import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { conferirCadeia, lerTitular, type ResultadoCadeia, type Titular } from "./certificado";
import { hex, paraArrayBuffer, sha256 } from "./cms";
import { POLITICAS_PADES } from "./politicas";

// Verificação das assinaturas PAdES de um PDF (req. 142): integridade do trecho assinado,
// autenticidade da assinatura, cadeia ICP-Brasil, revogação e cobertura do arquivo.

export type AssinaturaVerificada = {
  campo: number; titular: Titular | null; data: string | null; motivo: string | null;
  integra: boolean; autentica: boolean; cobreArquivoInteiro: boolean; bytesCobertos: number;
  cadeia: ResultadoCadeia | null; valida: boolean; problemas: string[];
  // política de assinatura declarada (AD-RB etc.) e elementos temporais disponíveis
  politica: { oid: string; nome: string | null; hashConfere: boolean | null; vigente: boolean | null } | null;
  carimboDoTempo: boolean;
};

// Lê o atributo signature-policy-identifier e confere com a LPA da ICP-Brasil.
function lerPolitica(valor: asn1js.AsnType | undefined, quando: Date): AssinaturaVerificada["politica"] {
  if (!(valor instanceof asn1js.Sequence)) return null;
  const [oidBloco, hashBloco] = valor.valueBlock.value;
  if (!(oidBloco instanceof asn1js.ObjectIdentifier)) return null;
  const oid = oidBloco.valueBlock.toString();
  const conhecida = POLITICAS_PADES.find((p) => p.oid === oid);
  const hashDeclarado = hashBloco instanceof asn1js.Sequence ? hashBloco.valueBlock.value[1] : undefined;
  const hashConfere = conhecida && hashDeclarado instanceof asn1js.OctetString
    ? hex(hashDeclarado.valueBlock.valueHexView) === conhecida.sha256 : null;
  const dia = quando.toISOString().slice(0, 10);
  return { oid, nome: conhecida?.nome ?? null, hashConfere, vigente: conhecida ? dia >= conhecida.inicio && dia <= conhecida.fim : null };
}
export type ResultadoVerificacao = { sha256: string; tamanho: number; assinaturas: AssinaturaVerificada[]; valido: boolean };

const latin1 = new TextDecoder("latin1");

function lerData(pdf: string): string | null {
  const m = /^D:(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(Z|[+-]\d{2}'?\d{2}'?)?/.exec(pdf);
  if (!m) return null;
  const fuso = !m[7] || m[7] === "Z" ? "Z" : `${m[7].slice(0, 3)}:${m[7].replace(/'/g, "").slice(3, 5)}`;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${fuso}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function textoPdf(dicionario: string, chave: string) {
  const m = new RegExp(`/${chave}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`).exec(dicionario);
  if (!m) return null;
  const bruto = m[1].replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[c] ?? c);
  if (bruto.startsWith("\u00fe\u00ff")) {
    let s = "";
    for (let i = 2; i + 1 < bruto.length; i += 2) s += String.fromCharCode((bruto.charCodeAt(i) << 8) | bruto.charCodeAt(i + 1));
    return s;
  }
  return bruto;
}

async function chavePublica(c: pkijs.Certificate) {
  const spki = c.subjectPublicKeyInfo.toSchema().toBER(false);
  if (c.subjectPublicKeyInfo.algorithm.algorithmId === "1.2.840.10045.2.1") {
    const curva = (c.subjectPublicKeyInfo.algorithm.algorithmParams as asn1js.ObjectIdentifier).valueBlock.toString();
    const namedCurve = ({ "1.2.840.10045.3.1.7": "P-256", "1.3.132.0.34": "P-384", "1.3.132.0.35": "P-521" } as Record<string, string>)[curva];
    return { chave: await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve }, false, ["verify"]), ec: namedCurve };
  }
  return { chave: await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]), ec: null };
}

// ECDSA em CMS vem em DER (SEQUENCE r, s); a Web Crypto espera r||s.
function ecdsaBruta(der: Uint8Array, curva: string) {
  const tamanho = curva === "P-256" ? 32 : curva === "P-384" ? 48 : 66;
  const seq = asn1js.fromBER(paraArrayBuffer(der)).result as asn1js.Sequence;
  const partes = seq.valueBlock.value.map((v) => {
    let b = (v as asn1js.Integer).valueBlock.valueHexView;
    while (b.length > tamanho && b[0] === 0) b = b.subarray(1);
    const saida = new Uint8Array(tamanho);
    saida.set(b, tamanho - b.length);
    return saida;
  });
  const r = new Uint8Array(tamanho * 2);
  r.set(partes[0], 0); r.set(partes[1], tamanho);
  return r;
}

const ALGORITMOS_HASH: Record<string, string> = {
  "2.16.840.1.101.3.4.2.1": "SHA-256", "2.16.840.1.101.3.4.2.2": "SHA-384", "2.16.840.1.101.3.4.2.3": "SHA-512", "1.3.14.3.2.26": "SHA-1",
};

async function verificarUma(pdf: Uint8Array, faixa: number[], dicionario: string, campo: number, consultarRevogacao: boolean): Promise<AssinaturaVerificada> {
  const problemas: string[] = [];
  const [a, b, c, d] = faixa;
  const base: AssinaturaVerificada = {
    campo, titular: null, data: lerData(textoPdf(dicionario, "M") ?? ""), motivo: textoPdf(dicionario, "Reason"),
    integra: false, autentica: false, cobreArquivoInteiro: c + d === pdf.length && a === 0, bytesCobertos: c + d,
    cadeia: null, valida: false, problemas, politica: null, carimboDoTempo: false,
  };
  if (a !== 0 || b <= 0 || c <= b || c + d > pdf.length) { problemas.push("faixa de bytes da assinatura inválida"); return base; }
  const textoHex = latin1.decode(pdf.subarray(b + 1, c - 1)).replace(/[^0-9a-fA-F]/g, "");
  const bytesCms = Uint8Array.from(textoHex.match(/.{2}/g) ?? [], (h) => parseInt(h, 16));
  let signed: pkijs.SignedData;
  try {
    const lido = asn1js.fromBER(paraArrayBuffer(bytesCms));
    const info = new pkijs.ContentInfo({ schema: lido.result });
    signed = new pkijs.SignedData({ schema: info.content });
  } catch { problemas.push("conteúdo da assinatura ilegível"); return base; }
  const signer = signed.signerInfos[0];
  const certs = (signed.certificates ?? []).filter((x): x is pkijs.Certificate => x instanceof pkijs.Certificate);
  const sid = signer.sid as pkijs.IssuerAndSerialNumber;
  const titularCert = certs.find((x) => sid instanceof pkijs.IssuerAndSerialNumber
    ? hex(x.serialNumber.valueBlock.valueHexView) === hex(sid.serialNumber.valueBlock.valueHexView) : false) ?? certs[0];
  if (!titularCert) { problemas.push("o certificado do signatário não está na assinatura"); return base; }
  const titularDer = new Uint8Array(titularCert.toSchema().toBER(false));
  base.titular = lerTitular(titularDer);

  const algoritmo = ALGORITMOS_HASH[signer.digestAlgorithm.algorithmId] ?? "SHA-256";
  const conteudo = new Uint8Array(b + d);
  conteudo.set(pdf.subarray(0, b), 0);
  conteudo.set(pdf.subarray(c, c + d), b);
  const hashConteudo = new Uint8Array(await crypto.subtle.digest(algoritmo, paraArrayBuffer(conteudo)));
  const atributos = signer.signedAttrs?.attributes ?? [];
  const resumo = atributos.find((x) => x.type === "1.2.840.113549.1.9.4")?.values[0] as asn1js.OctetString | undefined;
  base.integra = !!resumo && hex(resumo.valueBlock.valueHexView) === hex(hashConteudo);
  if (!base.integra) problemas.push("o documento foi alterado depois da assinatura");
  const hora = atributos.find((x) => x.type === "1.2.840.113549.1.9.5")?.values[0] as asn1js.UTCTime | undefined;
  if (!base.data && hora) base.data = hora.toDate().toISOString();
  base.politica = lerPolitica(atributos.find((x) => x.type === "1.2.840.113549.1.9.16.2.15")?.values[0], base.data ? new Date(base.data) : new Date());
  if (base.politica?.hashConfere === false) problemas.push("o hash da política de assinatura não confere com a LPA da ICP-Brasil");
  base.carimboDoTempo = (signer.unsignedAttrs?.attributes ?? []).some((x) => x.type === "1.2.840.113549.1.9.16.2.14");

  if (signer.signedAttrs) {
    const der = new Uint8Array(signer.signedAttrs.encodedValue.byteLength ? signer.signedAttrs.encodedValue : signer.signedAttrs.toSchema().toBER(false));
    der[0] = 0x31;
    try {
      const { chave, ec } = await chavePublica(titularCert);
      const assinatura = signer.signature.valueBlock.valueHexView;
      base.autentica = await crypto.subtle.verify(
        ec ? { name: "ECDSA", hash: algoritmo } : { name: "RSASSA-PKCS1-v1_5" }, chave,
        paraArrayBuffer(ec ? ecdsaBruta(assinatura, ec) : assinatura), paraArrayBuffer(der),
      );
    } catch { base.autentica = false; }
  }
  if (!base.autentica) problemas.push("a assinatura não confere com o certificado");

  const outros = certs.filter((x) => x !== titularCert).map((x) => new Uint8Array(x.toSchema().toBER(false)));
  base.cadeia = await conferirCadeia([titularDer, ...outros], base.data ? new Date(base.data) : new Date(), consultarRevogacao);
  problemas.push(...base.cadeia.problemas);
  base.valida = base.integra && base.autentica && base.cadeia.confiavel;
  return base;
}

export async function verificarPdf(pdf: Uint8Array, consultarRevogacao = true): Promise<ResultadoVerificacao> {
  const texto = latin1.decode(pdf);
  const encontradas: { faixa: number[]; dicionario: string }[] = [];
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    const inicio = texto.lastIndexOf("<<", m.index);
    const fim = texto.indexOf(">>", m.index);
    const faixa = m.slice(1, 5).map(Number);
    // dicionário sem o /Contents (que é grande) para ler M, Reason etc.
    const dic = texto.slice(Math.max(0, inicio), faixa[1]) + texto.slice(faixa[2], Math.max(faixa[2], fim + 2));
    encontradas.push({ faixa, dicionario: dic });
  }
  const assinaturas: AssinaturaVerificada[] = [];
  for (const [i, e] of encontradas.entries()) assinaturas.push(await verificarUma(pdf, e.faixa, e.dicionario, i + 1, consultarRevogacao));
  assinaturas.sort((x, y) => x.bytesCobertos - y.bytesCobertos);
  return { sha256: hex(await sha256(pdf)), tamanho: pdf.length, assinaturas, valido: assinaturas.length > 0 && assinaturas.every((s) => s.valida) };
}
