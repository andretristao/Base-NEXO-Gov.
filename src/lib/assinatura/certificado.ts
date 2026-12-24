import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { hex, lerCertificado, paraArrayBuffer, pemParaDer } from "./cms";
import { RAIZES_ICP_BRASIL } from "./raizes";

// Leitura de certificados ICP-Brasil, montagem da cadeia até uma raiz confiável e consulta de
// revogação por LCR (lista de certificados revogados).

export type Titular = {
  nome: string; cpf: string | null; cnpj: string | null; email: string | null;
  emissor: string; serie: string; validoDe: string; validoAte: string;
};
export type ResultadoCadeia = {
  confiavel: boolean; icpBrasil: boolean; raiz: string | null; cadeia: string[];
  revogacao: "nao_revogado" | "revogado" | "nao_verificado"; detalheRevogacao: string | null;
  validoNaData: boolean; problemas: string[];
};

const CN = "2.5.4.3";
const OTHERNAME_CPF_PF = "2.16.76.1.3.1";
const OTHERNAME_CPF_RESPONSAVEL = "2.16.76.1.3.4";
const OTHERNAME_CNPJ = "2.16.76.1.3.3";

function textoAtributo(nome: pkijs.RelativeDistinguishedNames, tipo: string) {
  const v = nome.typesAndValues.find((t) => t.type === tipo)?.value;
  return v ? String(v.valueBlock.value) : "";
}

export function nomeLegivel(nome: pkijs.RelativeDistinguishedNames) {
  return textoAtributo(nome, CN) || nome.typesAndValues.map((t) => String(t.value.valueBlock.value)).join(", ");
}

function textoOtherName(valor: asn1js.AsnType): string {
  // ICP-Brasil grava os campos como OCTET STRING, PrintableString ou UTF8String, conforme a AC.
  let atual: asn1js.AsnType = valor;
  while (atual instanceof asn1js.Constructed && atual.valueBlock.value.length === 1) atual = atual.valueBlock.value[0];
  if (atual instanceof asn1js.OctetString) return new TextDecoder("latin1").decode(atual.valueBlock.valueHexView);
  const bloco = (atual as unknown as { valueBlock: { value?: unknown; valueHexView?: Uint8Array } }).valueBlock;
  if (typeof bloco.value === "string") return bloco.value;
  return bloco.valueHexView ? new TextDecoder("latin1").decode(bloco.valueHexView) : "";
}

export function lerTitular(der: Uint8Array): Titular {
  const c = lerCertificado(der);
  let cpf: string | null = null, cnpj: string | null = null, email: string | null = null;
  const san = c.extensions?.find((e) => e.extnID === "2.5.29.17");
  if (san?.parsedValue instanceof pkijs.AltName) {
    for (const nome of san.parsedValue.altNames) {
      if (nome.type === 1) email = String(nome.value);
      if (nome.type !== 0) continue;
      const seq = nome.value as asn1js.Sequence;
      const oid = (seq.valueBlock.value[0] as asn1js.ObjectIdentifier).valueBlock.toString();
      const valor = textoOtherName(seq.valueBlock.value[1]);
      if ((oid === OTHERNAME_CPF_PF || oid === OTHERNAME_CPF_RESPONSAVEL) && /^\d{19}/.test(valor) && !cpf) {
        const v = valor.slice(8, 19);
        if (v !== "00000000000") cpf = v;
      }
      if (oid === OTHERNAME_CNPJ && /^\d{14}/.test(valor)) cnpj = valor.slice(0, 14);
    }
  }
  const cnDoc = nomeLegivel(c.subject);
  const nome = cnDoc.split(":")[0].trim();
  if (!cpf && /:\d{11}$/.test(cnDoc)) cpf = cnDoc.slice(-11);
  if (!cnpj && /:\d{14}$/.test(cnDoc)) cnpj = cnDoc.slice(-14);
  return {
    nome, cpf, cnpj, email, emissor: nomeLegivel(c.issuer), serie: hex(c.serialNumber.valueBlock.valueHexView),
    validoDe: c.notBefore.value.toISOString(), validoAte: c.notAfter.value.toISOString(),
  };
}

function raizesConfiaveis() {
  const extras = (process.env.ASSINATURA_RAIZES_TESTE ?? "").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  return [
    ...RAIZES_ICP_BRASIL.map((pem) => ({ cert: lerCertificado(pemParaDer(pem)), icp: true })),
    ...extras.map((pem) => ({ cert: lerCertificado(pemParaDer(pem)), icp: false })),
  ];
}

const mesmoNome = (a: pkijs.RelativeDistinguishedNames, b: pkijs.RelativeDistinguishedNames) =>
  hex(new Uint8Array(a.toSchema().toBER(false))) === hex(new Uint8Array(b.toSchema().toBER(false)));

const cacheLcr = new Map<string, { quando: number; lcr: pkijs.CertificateRevocationList | null }>();

async function baixarLcr(url: string) {
  const cache = cacheLcr.get(url);
  if (cache && Date.now() - cache.quando < 30 * 60 * 1000) return cache.lcr;
  let lcr: pkijs.CertificateRevocationList | null = null;
  try {
    const resposta = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (resposta.ok) lcr = pkijs.CertificateRevocationList.fromBER(await resposta.arrayBuffer());
  } catch { lcr = null; }
  cacheLcr.set(url, { quando: Date.now(), lcr });
  return lcr;
}

function enderecosLcr(c: pkijs.Certificate) {
  const ext = c.extensions?.find((e) => e.extnID === "2.5.29.31");
  if (!(ext?.parsedValue instanceof pkijs.CRLDistributionPoints)) return [];
  return ext.parsedValue.distributionPoints.flatMap((p) =>
    Array.isArray(p.distributionPoint) ? p.distributionPoint.filter((n) => n.type === 6).map((n) => String(n.value)) : [],
  ).filter((u) => /^https?:\/\//.test(u));
}

// Certificado do emissor pelo endereço AIA (caIssuers), quando a cadeia não veio completa.
async function buscarEmissor(c: pkijs.Certificate): Promise<pkijs.Certificate[]> {
  const ext = c.extensions?.find((e) => e.extnID === "1.3.6.1.5.5.7.1.1");
  if (!(ext?.parsedValue instanceof pkijs.InfoAccess)) return [];
  const urls = ext.parsedValue.accessDescriptions
    .filter((d) => d.accessMethod === "1.3.6.1.5.5.7.48.2" && d.accessLocation.type === 6)
    .map((d) => String(d.accessLocation.value)).filter((u) => /^https?:\/\//.test(u));
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const bytes = new Uint8Array(await r.arrayBuffer());
      try { return [lerCertificado(bytes)]; } catch { /* pode ser PKCS#7 */ }
      const info = new pkijs.ContentInfo({ schema: asn1js.fromBER(paraArrayBuffer(bytes)).result });
      const sd = new pkijs.SignedData({ schema: info.content });
      return (sd.certificates ?? []).filter((x): x is pkijs.Certificate => x instanceof pkijs.Certificate);
    } catch { /* tenta o próximo */ }
  }
  return [];
}

// Monta e confere a cadeia do certificado (posição 0) até uma raiz confiável, na data indicada.
export async function conferirCadeia(cadeiaDer: Uint8Array[], data: Date, consultarRevogacao = true): Promise<ResultadoCadeia> {
  const problemas: string[] = [];
  const disponiveis = cadeiaDer.map(lerCertificado);
  const raizes = raizesConfiaveis();
  const caminho: pkijs.Certificate[] = [disponiveis[0]];
  let ancora: { cert: pkijs.Certificate; icp: boolean } | null = null;
  const emitidoPor = async (filho: pkijs.Certificate, pai: pkijs.Certificate) =>
    mesmoNome(pai.subject, filho.issuer) && (await filho.verify(pai).catch(() => false));
  for (let i = 0; i < 8 && !ancora; i++) {
    const atual = caminho[caminho.length - 1];
    for (const r of raizes) if (await emitidoPor(atual, r.cert)) { ancora = r; break; }
    if (ancora) break;
    // pode haver mais de um certificado com o mesmo nome (AC renovada): vale o que confere
    let proximo: pkijs.Certificate | undefined;
    for (const c of disponiveis) if (c !== atual && !caminho.includes(c) && (await emitidoPor(atual, c))) { proximo = c; break; }
    if (!proximo) {
      for (const c of await buscarEmissor(atual)) if (await emitidoPor(atual, c)) { proximo = c; break; }
    }
    if (!proximo) break;
    caminho.push(proximo);
  }
  if (!ancora) problemas.push("a cadeia não chega a uma raiz confiável da ICP-Brasil");
  const validoNaData = caminho.every((c) => c.notBefore.value <= data && data <= c.notAfter.value);
  if (!validoNaData) problemas.push("certificado fora do prazo de validade na data da assinatura");

  let revogacao: ResultadoCadeia["revogacao"] = "nao_verificado";
  let detalheRevogacao: string | null = null;
  if (ancora && consultarRevogacao) {
    const emissores = [...caminho.slice(1), ancora.cert];
    let todos = true;
    for (const [i, c] of caminho.entries()) {
      const emissor = emissores[i];
      const urls = enderecosLcr(c);
      let conferido = false;
      for (const url of urls) {
        const lcr = await baixarLcr(url);
        if (!lcr || !(await lcr.verify({ issuerCertificate: emissor }).catch(() => false))) continue;
        conferido = true;
        if (lcr.isCertificateRevoked(c)) {
          revogacao = "revogado";
          detalheRevogacao = `${nomeLegivel(c.subject)} consta na LCR de ${nomeLegivel(emissor.subject)}`;
          problemas.push(`certificado revogado: ${nomeLegivel(c.subject)}`);
        }
        break;
      }
      if (!conferido) todos = false;
    }
    if (revogacao !== "revogado") {
      revogacao = todos ? "nao_revogado" : "nao_verificado";
      if (!todos) detalheRevogacao = "Não foi possível obter a LCR de todos os certificados da cadeia.";
    }
  }
  return {
    confiavel: !!ancora && validoNaData && revogacao !== "revogado",
    icpBrasil: !!ancora?.icp, raiz: ancora ? nomeLegivel(ancora.cert.subject) : null,
    cadeia: caminho.map((c) => nomeLegivel(c.subject)), revogacao, detalheRevogacao, validoNaData, problemas,
  };
}

export { paraArrayBuffer };
