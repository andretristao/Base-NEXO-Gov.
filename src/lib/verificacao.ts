import { headers } from "next/headers";
import QRCode from "qrcode";

// Origem (protocolo + host) da requisição atual, para montar links absolutos.
export async function origemAtual() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${protocolo}://${host}`;
}

// Endereço público de verificação de autenticidade pelo código do documento.
export async function urlVerificacao(codigo: string) {
  return `${await origemAtual()}/verificar?codigo=${encodeURIComponent(codigo)}`;
}

// QR Code em SVG (sem imagem externa), pronto para pôr na página.
export async function qrCodeSvg(texto: string) {
  return QRCode.toString(texto, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
}
