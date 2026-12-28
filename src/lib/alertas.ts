import "server-only";
import { cancelarEmailAgendado, enviarEmail, escaparHtml } from "@/lib/email";
import type { createClient } from "@/lib/supabase/server";
import { origemAtual } from "@/lib/verificacao";

// Alertas individuais de vencimento de prazo (req. 129). Cada pessoa escolhe quantos dias
// antes quer ser lembrada e a forma: aviso no painel, e-mail ou os dois. O e-mail é agendado
// no provedor (Resend aceita até 30 dias à frente); quando o prazo muda ou é concluído, o
// agendamento é cancelado e refeito. Lembretes além de 30 dias são agendados depois, quando
// a pessoa abre o painel.

type Cliente = Awaited<ReturnType<typeof createClient>>;
export type FormaAlerta = "painel" | "email" | "ambos";
export const FORMAS_ALERTA: { valor: FormaAlerta; rotulo: string }[] = [
  { valor: "painel", rotulo: "Aviso no painel" },
  { valor: "email", rotulo: "E-mail" },
  { valor: "ambos", rotulo: "Painel e e-mail" },
];

const LIMITE_AGENDAMENTO_MS = 29 * 86400000;

// Lembrete às 8h (Brasília) do dia escolhido.
export function horaDoAviso(vence: string, diasAntes: number) {
  const base = Date.parse(`${vence}T08:00:00-03:00`);
  return new Date(base - diasAntes * 86400000).toISOString();
}

type AlertaDoc = {
  id: string; usuario_email: string; usuario_nome: string; descricao: string; protocolo: string; assunto: string;
  vence_em: string | null; dias_antes: number; forma: FormaAlerta; email_id: string | null; email_para: string | null;
};

// Confere e refaz os e-mails agendados de todos os alertas de um documento.
export async function sincronizarAlertas(supabase: Cliente, slug: string, documentoId: string) {
  const { data } = await supabase.rpc("alertas_do_documento", { p_documento: documentoId });
  const alertas = (data ?? []) as AlertaDoc[];
  if (!alertas.length) return;
  const origem = await origemAtual().catch(() => "");
  const agora = Date.now();
  for (const a of alertas) {
    const querEmail = a.forma !== "painel" && !!a.vence_em;
    const alvo = querEmail ? horaDoAviso(a.vence_em!, a.dias_antes) : null;
    if (alvo && a.email_para && Date.parse(a.email_para) === Date.parse(alvo)) continue; // já está certo
    if (a.email_id) await cancelarEmailAgendado(a.email_id);
    if (!alvo || Date.parse(alvo) - agora > LIMITE_AGENDAMENTO_MS) {
      if (a.email_id || a.email_para) await supabase.rpc("registrar_agendamento_alerta", { p_alerta: a.id, p_email_id: null, p_para: null });
      continue;
    }
    // Prazo já vencido: não manda lembrete atrasado. Se só a hora do aviso passou, avisa agora.
    if (a.vence_em! < new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date())) {
      await supabase.rpc("registrar_agendamento_alerta", { p_alerta: a.id, p_email_id: null, p_para: alvo });
      continue;
    }
    const venceBr = a.vence_em!.split("-").reverse().join("/");
    const link = `${origem}/${slug}/painel/documentos/${documentoId}`;
    const assunto = `Lembrete de prazo: ${a.descricao} vence em ${venceBr} (${a.protocolo})`;
    const r = await enviarEmail({
      para: a.usuario_email,
      assunto,
      agendadoPara: Date.parse(alvo) > agora + 60000 ? alvo : undefined,
      idempotencia: `alerta-${a.id}-${alvo}`,
      texto: `Olá, ${a.usuario_nome}.\n\n${a.descricao} do documento ${a.protocolo} (${a.assunto}) vence em ${venceBr}.\n\nAbrir o documento: ${link}\n\nVocê recebe este lembrete porque configurou um alerta de prazo. Para mudar ou remover, abra o documento na seção Prazos e atividades.`,
      html: `<p>Olá, ${escaparHtml(a.usuario_nome)}.</p><p><strong>${escaparHtml(a.descricao)}</strong> do documento ${escaparHtml(a.protocolo)} (${escaparHtml(a.assunto)}) vence em <strong>${venceBr}</strong>.</p><p><a href="${escaparHtml(link)}">Abrir o documento</a></p><p style="color:#555">Você recebe este lembrete porque configurou um alerta de prazo. Para mudar ou remover, abra o documento na seção Prazos e atividades.</p>`,
    });
    await supabase.rpc("registrar_agendamento_alerta", { p_alerta: a.id, p_email_id: r.ok ? r.id : null, p_para: r.ok ? alvo : null });
  }
}

export type MeuAlerta = {
  id: string; documento_id: string; prazo_id: string | null; protocolo: string; assunto: string; descricao: string;
  vence_em: string | null; dias_antes: number; forma: FormaAlerta; avisar_em: string | null; email_id: string | null; email_para: string | null;
};

// Alertas da pessoa: os que já chegaram ao dia do aviso aparecem no painel; os e-mails
// que ficaram para depois (mais de 30 dias à frente) são agendados quando entram na janela.
export async function carregarMeusAlertas(supabase: Cliente, slug: string, orgaoId: string) {
  const { data } = await supabase.rpc("meus_alertas_prazo", { p_orgao: orgaoId });
  const alertas = (data ?? []) as MeuAlerta[];
  const agora = Date.now();
  const pendentesDeAgendar = [...new Set(alertas.filter((a) => a.forma !== "painel" && a.vence_em && !a.email_para
    && Date.parse(horaDoAviso(a.vence_em, a.dias_antes)) - agora <= LIMITE_AGENDAMENTO_MS).map((a) => a.documento_id))];
  for (const doc of pendentesDeAgendar) await sincronizarAlertas(supabase, slug, doc);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  return alertas.filter((a) => a.forma !== "email" && a.vence_em && a.avisar_em && a.avisar_em <= hoje);
}
