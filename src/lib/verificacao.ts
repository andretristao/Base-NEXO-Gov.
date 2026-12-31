import { headers } from "next/headers";
import QRCode from "qrcode";
import { origemDosCabecalhos } from "@/lib/origem";

// Origem (protocolo + host) da requisição atual, para montar links absolutos.
export async function origemAtual() {
  return origemDosCabecalhos(await headers());
}

// Endereço público de verificação de autenticidade pelo código do documento.
export async function urlVerificacao(codigo: string) {
  return `${await origemAtual()}/verificar?codigo=${encodeURIComponent(codigo)}`;
}

// QR Code em SVG (sem imagem externa), pronto para pôr na página.
export async function qrCodeSvg(texto: string) {
  return QRCode.toString(texto, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
}
