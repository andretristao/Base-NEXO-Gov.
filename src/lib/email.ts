import "server-only";
import { fetchAws } from "@/lib/aws";

// Envio de e-mail transacional. Três provedores:
// - Resend (Cloudflare): chave RESEND_API_KEY; o próprio Resend guarda os agendados.
// - Relé SMTP (servidor próprio, EMAIL_PROVEDOR=rele): POST para EMAIL_RELE_URL (deploy/servidor/correio),
//   que entrega pelo SMTP configurado (ex.: Oracle Email Delivery).
// - Amazon SES (EMAIL_PROVEDOR=ses): API do SES com as credenciais do papel IAM da máquina.
// Relé e SES não agendam: os e-mails com data futura vão para a fila public.email_fila e saem pela
// rota /api/tarefas/emails, chamada a cada 5 minutos (deploy/servidor/docker-compose.yml, serviço "tarefas").
// O remetente fica em EMAIL_REMETENTE; sem provedor configurado, o envio é recusado com aviso.
export type ResultadoEmail = { ok: true; id: string } | { ok: false; erro: string };

type Provedor = "resend" | "ses" | "rele";
function provedor(): Provedor | null {
  const escolhido = (process.env.EMAIL_PROVEDOR ?? "").trim().toLowerCase();
  if (escolhido === "ses" || escolhido === "rele") return escolhido;
  return (process.env.RESEND_API_KEY ?? "").trim() ? "resend" : null;
}

export function emailConfigurado() {
  return provedor() !== null;
}

export function escaparHtml(valor: string) {
  return valor.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

type Mensagem = {
  para: string; assunto: string; html: string; texto: string; responderPara?: string | null; idempotencia?: string;
  // ISO 8601: o e-mail sai nessa hora (Resend: até 30 dias à frente; SES: pela fila).
  agendadoPara?: string;
};

export async function enviarEmail(mensagem: Mensagem): Promise<ResultadoEmail> {
  const qual = provedor();
  const remetente = (process.env.EMAIL_REMETENTE ?? "").trim();
  if (!qual || !remetente) return { ok: false, erro: "Envio de e-mail não configurado no servidor." };
  if (qual === "resend") return enviarResend(remetente, mensagem);
  if (mensagem.agendadoPara && Date.parse(mensagem.agendadoPara) > Date.now() + 60000) return enfileirar(mensagem);
  return qual === "ses" ? enviarSes(remetente, mensagem) : enviarRele(remetente, mensagem);
}

// Relé SMTP interno (deploy/servidor/correio).
async function enviarRele(remetente: string, mensagem: Mensagem): Promise<ResultadoEmail> {
  try {
    const resposta = await fetch(`${(process.env.EMAIL_RELE_URL ?? "").trim() || "http://correio:3001"}/enviar`, {
      method: "POST",
      headers: { Authorization: `Bearer ${(process.env.EMAIL_RELE_SEGREDO ?? "").trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        de: remetente, para: mensagem.para, assunto: mensagem.assunto, html: mensagem.html, texto: mensagem.texto,
        responderPara: mensagem.responderPara ?? null,
      }),
    });
    const corpo = (await resposta.json().catch(() => ({}))) as { id?: string; erro?: string };
    if (!resposta.ok || !corpo.id) return { ok: false, erro: corpo.erro ?? `O provedor recusou o envio (HTTP ${resposta.status}).` };
    return { ok: true, id: `smtp:${corpo.id}` };
  } catch {
    return { ok: false, erro: "Não foi possível falar com o provedor de e-mail." };
  }
}

async function enviarResend(remetente: string, mensagem: Mensagem): Promise<ResultadoEmail> {
  const chave = (process.env.RESEND_API_KEY ?? "").trim();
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
        ...(mensagem.agendadoPara ? { scheduled_at: mensagem.agendadoPara } : {}),
      }),
    });
    const corpo = (await resposta.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!resposta.ok || !corpo.id) return { ok: false, erro: corpo.message ?? `O provedor recusou o envio (HTTP ${resposta.status}).` };
    return { ok: true, id: corpo.id };
  } catch {
    return { ok: false, erro: "Não foi possível falar com o provedor de e-mail." };
  }
}

const regiaoAws = () => (process.env.AWS_REGIAO ?? process.env.AWS_REGION ?? "").trim() || "sa-east-1";

// SES v2 SendEmail (https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html).
async function enviarSes(remetente: string, mensagem: Mensagem): Promise<ResultadoEmail> {
  const regiao = regiaoAws();
  const configuracao = (process.env.SES_CONFIGURACAO ?? "").trim();
  const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
  try {
    const resposta = await fetchAws({
      servico: "ses", regiao, metodo: "POST",
      url: `${(process.env.SES_API_URL ?? "").trim() || `https://email.${regiao}.amazonaws.com`}/v2/email/outbound-emails`,
      corpo: JSON.stringify({
        FromEmailAddress: remetente,
        Destination: { ToAddresses: [mensagem.para] },
        ...(mensagem.responderPara ? { ReplyToAddresses: [mensagem.responderPara] } : {}),
        Content: { Simple: { Subject: utf8(mensagem.assunto), Body: { Html: utf8(mensagem.html), Text: utf8(mensagem.texto) } } },
        ...(configuracao ? { ConfigurationSetName: configuracao } : {}),
      }),
    });
    const corpo = (await resposta.json().catch(() => ({}))) as { MessageId?: string; message?: string; Message?: string };
    if (!resposta.ok || !corpo.MessageId) {
      return { ok: false, erro: corpo.message ?? corpo.Message ?? `O provedor recusou o envio (HTTP ${resposta.status}).` };
    }
    return { ok: true, id: `ses:${corpo.MessageId}` };
  } catch {
    return { ok: false, erro: "Não foi possível falar com o provedor de e-mail." };
  }
}

// Fila própria para os agendados quando o provedor não agenda (relé SMTP ou SES). O id devolvido é "fila:<uuid>".
async function enfileirar(mensagem: Mensagem): Promise<ResultadoEmail> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { data, error } = await createAdminClient().from("email_fila").upsert({
      para: mensagem.para, assunto: mensagem.assunto, html: mensagem.html, texto: mensagem.texto,
      responder_para: mensagem.responderPara ?? null, enviar_em: mensagem.agendadoPara,
      idempotencia: mensagem.idempotencia ?? crypto.randomUUID(),
      enviado_em: null, cancelado_em: null, tentativas: 0, erro: null,
    }, { onConflict: "idempotencia" }).select("id").single();
    if (error || !data) return { ok: false, erro: "Não foi possível agendar o e-mail." };
    return { ok: true, id: `fila:${data.id}` };
  } catch {
    return { ok: false, erro: "Não foi possível agendar o e-mail." };
  }
}

// Envia os e-mails da fila cuja hora chegou. Chamada pela rota /api/tarefas/emails.
export async function enviarFilaDeEmails(limite = 50): Promise<{ enviados: number; falhas: number }> {
  const remetente = (process.env.EMAIL_REMETENTE ?? "").trim();
  const qual = provedor();
  if (!qual || qual === "resend" || !remetente) return { enviados: 0, falhas: 0 };
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const admin = createAdminClient();
  const { data } = await admin.from("email_fila").select("id, para, assunto, html, texto, responder_para, tentativas")
    .is("enviado_em", null).is("cancelado_em", null).lt("tentativas", 5)
    .lte("enviar_em", new Date().toISOString()).order("enviar_em").limit(limite);
  let enviados = 0, falhas = 0;
  for (const m of data ?? []) {
    const enviar = qual === "ses" ? enviarSes : enviarRele;
    const r = await enviar(remetente, { para: m.para, assunto: m.assunto, html: m.html, texto: m.texto, responderPara: m.responder_para });
    if (r.ok) {
      enviados++;
      await admin.from("email_fila").update({ enviado_em: new Date().toISOString(), mensagem_id: r.id, erro: null }).eq("id", m.id);
    } else {
      falhas++;
      await admin.from("email_fila").update({ tentativas: m.tentativas + 1, erro: r.erro }).eq("id", m.id);
    }
  }
  return { enviados, falhas };
}

// Cancela um e-mail agendado que ainda não saiu (ex.: prazo concluído ou alterado).
export async function cancelarEmailAgendado(id: string): Promise<boolean> {
  if (!id) return false;
  if (id.startsWith("fila:")) {
    try {
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const { error } = await createAdminClient().from("email_fila").update({ cancelado_em: new Date().toISOString() })
        .eq("id", id.slice(5)).is("enviado_em", null);
      return !error;
    } catch {
      return false;
    }
  }
  if (id.startsWith("ses:") || id.startsWith("smtp:")) return false; // já saiu
  const chave = (process.env.RESEND_API_KEY ?? "").trim();
  if (!chave) return false;
  try {
    const r = await fetch(`${(process.env.RESEND_API_URL ?? "").trim() || "https://api.resend.com"}/emails/${encodeURIComponent(id)}/cancel`, {
      method: "POST", headers: { Authorization: `Bearer ${chave}` },
    });
    return r.ok;
  } catch {
    return false;
  }
}
