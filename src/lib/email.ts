import "server-only";

// Envio de e-mail transacional pela API do Resend. A chave fica só como segredo do worker
// (RESEND_API_KEY) e o remetente em EMAIL_REMETENTE; sem chave, o envio é recusado com aviso.
export type ResultadoEmail = { ok: true; id: string } | { ok: false; erro: string };

export function emailConfigurado() {
  return !!(process.env.RESEND_API_KEY ?? "").trim();
}

export function escaparHtml(valor: string) {
  return valor.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function enviarEmail(mensagem: {
  para: string; assunto: string; html: string; texto: string; responderPara?: string | null; idempotencia?: string;
}): Promise<ResultadoEmail> {
  const chave = (process.env.RESEND_API_KEY ?? "").trim();
  const remetente = (process.env.EMAIL_REMETENTE ?? "").trim();
  if (!chave || !remetente) return { ok: false, erro: "Envio de e-mail não configurado no servidor." };
  try {
    const resposta = await fetch(`${(process.env.RESEND_API_URL ?? "").trim() || "https://api.resend.com"}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${chave}`,
        "Content-Type": "application/json",
        ...(mensagem.idempotencia ? { "Idempotency-Key": mensagem.idempotencia } : {}),
      },
      body: JSON.stringify({
        from: remetente,
        to: [mensagem.para],
        subject: mensagem.assunto,
        html: mensagem.html,
        text: mensagem.texto,
        ...(mensagem.responderPara ? { reply_to: mensagem.responderPara } : {}),
      }),
    });
    const corpo = (await resposta.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!resposta.ok || !corpo.id) return { ok: false, erro: corpo.message ?? `O provedor recusou o envio (HTTP ${resposta.status}).` };
    return { ok: true, id: corpo.id };
  } catch {
    return { ok: false, erro: "Não foi possível falar com o provedor de e-mail." };
  }
}
