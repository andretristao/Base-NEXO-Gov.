import { headers } from "next/headers";
import QRCode from "qrcode";

// Endereço público de verificação de autenticidade pelo código do documento.
export async function urlVerificacao(codigo: string) {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${protocolo}://${host}/verificar?codigo=${encodeURIComponent(codigo)}`;
}

// QR Code em SVG (sem imagem externa), pronto para pôr na página.
export async function qrCodeSvg(texto: string) {
  return QRCode.toString(texto, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
}
