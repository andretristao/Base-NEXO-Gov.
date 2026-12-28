import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { POLITICA_PADRAO } from "./politicas";

// CMS (PKCS#7) destacado para PAdES: os atributos assinados são montados aqui, a chave do
// signatário (no navegador, no provedor em nuvem ou no servidor) assina o DER deles e o
// resultado volta para ser embutido no PDF.

const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  sigPolicyId: "1.2.840.113549.1.9.16.2.15",
  spqUri: "1.2.840.113549.1.9.16.5.1",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsa: "1.2.840.113549.1.1.1",
  ecPublicKey: "1.2.840.10045.2.1",
  ecdsaSha256: "1.2.840.10045.4.3.2",
} as const;

export function paraArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function lerCertificado(der: Uint8Array) {
  return pkijs.Certificate.fromBER(paraArrayBuffer(der));
}

export function pemParaDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function derParaPem(der: Uint8Array, rotulo = "CERTIFICATE") {
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin).replace(/(.{64})/g, "$1\n");
  return `-----BEGIN ${rotulo}-----\n${b64}\n-----END ${rotulo}-----\n`;
}

export async function sha256(dados: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", paraArrayBuffer(dados)));
}

export function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function atributos(hashConteudo: Uint8Array, certificado: pkijs.Certificate, hashCertificado: Uint8Array) {
  const issuerSerial = new asn1js.Sequence({
    value: [
      new asn1js.Sequence({ value: [new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 4 }, value: [certificado.issuer.toSchema()] })] }),
      certificado.serialNumber,
    ],
  });
  return [
    new pkijs.Attribute({ type: OID.contentType, values: [new asn1js.ObjectIdentifier({ value: OID.data })] }),
    new pkijs.Attribute({ type: OID.messageDigest, values: [new asn1js.OctetString({ valueHex: paraArrayBuffer(hashConteudo) })] }),
    new pkijs.Attribute({
      type: OID.signingCertificateV2,
      values: [new asn1js.Sequence({ value: [new asn1js.Sequence({ value: [new asn1js.Sequence({ value: [new asn1js.OctetString({ valueHex: paraArrayBuffer(hashCertificado) }), issuerSerial] })] })] })],
    }),
    // Política de assinatura AD-RB da ICP-Brasil (DOC-ICP-15.03): OID, hash do arquivo da política e URI.
    new pkijs.Attribute({
      type: OID.sigPolicyId,
      values: [new asn1js.Sequence({
        value: [
          new asn1js.ObjectIdentifier({ value: POLITICA_PADRAO.oid }),
          new asn1js.Sequence({
            value: [
              new asn1js.Sequence({ value: [new asn1js.ObjectIdentifier({ value: OID.sha256 })] }),
              new asn1js.OctetString({ valueHex: paraArrayBuffer(Uint8Array.from(POLITICA_PADRAO.sha256.match(/../g)!.map((h) => parseInt(h, 16)))) }),
            ],
          }),
          new asn1js.Sequence({
            value: [new asn1js.Sequence({ value: [new asn1js.ObjectIdentifier({ value: OID.spqUri }), new asn1js.IA5String({ value: POLITICA_PADRAO.uri })] })],
          }),
        ],
      })],
    }),
  ];
}

// DER (como SET) dos atributos assinados: é exatamente o que a chave do signatário assina.
export async function atributosAssinados(hashConteudo: Uint8Array, certificadoDer: Uint8Array) {
  const certificado = lerCertificado(certificadoDer);
  const conjunto = new pkijs.SignedAndUnsignedAttributes({ type: 0, attributes: atributos(hashConteudo, certificado, await sha256(certificadoDer)) });
  const der = new Uint8Array(conjunto.toSchema().toBER(false));
  der[0] = 0x31;
  return der;
}

function algoritmoAssinatura(certificado: pkijs.Certificate) {
  const algoritmoChave = certificado.subjectPublicKeyInfo.algorithm.algorithmId;
  if (algoritmoChave === OID.ecPublicKey) return new pkijs.AlgorithmIdentifier({ algorithmId: OID.ecdsaSha256 });
  return new pkijs.AlgorithmIdentifier({ algorithmId: OID.rsa, algorithmParams: new asn1js.Null() });
}

// Monta o SignedData com os atributos já assinados, a assinatura e a cadeia de certificados.
export function montarCms(atributosDer: Uint8Array, assinatura: Uint8Array, cadeiaDer: Uint8Array[]) {
  const certificados = cadeiaDer.map(lerCertificado);
  const titular = certificados[0];
  const conjunto = asn1js.fromBER(paraArrayBuffer(atributosDer));
  if (conjunto.offset === -1) throw new Error("atributos assinados inválidos");
  const lista = (conjunto.result as asn1js.Set).valueBlock.value.map((a) => new pkijs.Attribute({ schema: a }));
  const signedAttrs = new pkijs.SignedAndUnsignedAttributes({ type: 0, attributes: lista });
  signedAttrs.encodedValue = paraArrayBuffer(atributosDer);

  const signerInfo = new pkijs.SignerInfo({
    version: 1,
    sid: new pkijs.IssuerAndSerialNumber({ issuer: titular.issuer, serialNumber: titular.serialNumber }),
    digestAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: OID.sha256 }),
    signedAttrs,
    signatureAlgorithm: algoritmoAssinatura(titular),
    signature: new asn1js.OctetString({ valueHex: paraArrayBuffer(assinatura) }),
  });
  const signedData = new pkijs.SignedData({
    version: 1,
    digestAlgorithms: [new pkijs.AlgorithmIdentifier({ algorithmId: OID.sha256 })],
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID.data }),
    certificates: certificados,
    signerInfos: [signerInfo],
  });
  const info = new pkijs.ContentInfo({ contentType: OID.signedData, content: signedData.toSchema(true) });
  return new Uint8Array(info.toSchema().toBER(false));
}
