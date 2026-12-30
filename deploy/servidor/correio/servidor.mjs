// Relé de e-mail do NEXO Gov: POST /enviar com {de, para, assunto, html, texto, responderPara}.
// Só escuta na rede interna do Docker e exige o segredo compartilhado (RELE_SEGREDO).
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";

const segredo = process.env.RELE_SEGREDO ?? "";
const transporte = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: Number(process.env.SMTP_PORT || 587) === 465,
  // TLS obrigatório (TR 005); SMTP_EXIGIR_TLS=nao só para teste local sem TLS.
  requireTLS: process.env.SMTP_EXIGIR_TLS !== "nao" && Number(process.env.SMTP_PORT || 587) !== 465,
  ignoreTLS: process.env.SMTP_EXIGIR_TLS === "nao",
  auth: process.env.SMTP_USUARIO ? { user: process.env.SMTP_USUARIO, pass: process.env.SMTP_SENHA } : undefined,
});

function autorizado(req) {
  const recebido = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  return segredo.length >= 16 && recebido.length === segredo.length && timingSafeEqual(Buffer.from(recebido), Buffer.from(segredo));
}

const responder = (res, status, corpo) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(corpo)); };

http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/saude") return responder(res, 200, { ok: true });
  if (req.method !== "POST" || req.url !== "/enviar") return responder(res, 404, { erro: "não encontrado" });
  if (!autorizado(req)) return responder(res, 401, { erro: "não autorizado" });
  let corpo = "";
  req.on("data", (d) => { corpo += d; if (corpo.length > 5e6) req.destroy(); });
  req.on("end", async () => {
    try {
      const m = JSON.parse(corpo);
      const info = await transporte.sendMail({
        from: m.de, to: m.para, subject: m.assunto, html: m.html, text: m.texto,
        ...(m.responderPara ? { replyTo: m.responderPara } : {}),
      });
      responder(res, 200, { id: info.messageId });
    } catch (e) {
      console.error("falha no envio:", e.message);
      responder(res, 502, { erro: e.message });
    }
  });
}).listen(3001, "0.0.0.0", () => console.log("relé de e-mail na porta 3001"));
