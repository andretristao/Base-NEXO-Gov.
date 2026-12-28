import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { FORMAS_ALERTA, type FormaAlerta } from "@/lib/alertas";
import { createClient } from "@/lib/supabase/server";
import { removerAlertaPrazo, salvarAlertaPrazo } from "../actions";

type Alerta = { id: string; prazo_id: string | null; dias_antes: number; forma: FormaAlerta; email_para: string | null };

// Alertas individuais de vencimento (req. 129): cada pessoa escolhe a antecedência e a forma
// do lembrete para o prazo principal e para cada atividade em aberto do documento.
export async function AlertasPrazo({ slug, documentoId, usuarioId, prazoPrincipal, atividades }: {
  slug: string; documentoId: string; usuarioId: string; prazoPrincipal: string | null;
  atividades: { id: string; descricao: string; vence_em: string; concluido_em: string | null }[];
}) {
  const supabase = await createClient();
  const { data } = await supabase.from("alertas_prazo").select("id, prazo_id, dias_antes, forma, email_para")
    .eq("documento_id", documentoId).eq("usuario_id", usuarioId);
  const meus = (data ?? []) as Alerta[];
  const alvos = [
    ...(prazoPrincipal ? [{ chave: "principal", prazo: null as string | null, nome: "Prazo do documento", vence: prazoPrincipal }] : []),
    ...atividades.filter((a) => !a.concluido_em).map((a) => ({ chave: a.id, prazo: a.id as string | null, nome: a.descricao, vence: a.vence_em })),
  ];
  if (!alvos.length) return null;
  const br = (d: string) => d.split("-").reverse().join("/");

  return (
    <details className="mt-3 max-w-3xl rounded border border-borda p-4">
      <summary className="cursor-pointer font-semibold">
        Meus alertas de vencimento{meus.length ? ` (${meus.length} configurado${meus.length > 1 ? "s" : ""})` : ""}
      </summary>
      <p className="mt-2 text-sm text-texto-suave">
        Só você recebe estes lembretes. O e-mail sai às 8h do dia escolhido; o aviso no painel aparece em Resumo a partir desse dia.
      </p>
      <ul className="mt-3 space-y-4">
        {alvos.map((a) => {
          const atual = meus.find((m) => m.prazo_id === a.prazo);
          return (
            <li key={a.chave} className="rounded border border-borda p-3">
              <p className="font-semibold">{a.nome} <span className="font-normal text-texto-suave">· vence em {br(a.vence)}</span></p>
              {atual && (
                <p className="text-sm" role="note">
                  Alerta ativo: {atual.dias_antes === 0 ? "no dia do vencimento" : `${atual.dias_antes} dia(s) antes`}, por {FORMAS_ALERTA.find((f) => f.valor === atual.forma)?.rotulo.toLowerCase()}
                  {atual.email_para ? ` (e-mail agendado para ${new Date(atual.email_para).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })})` : ""}.
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <Formulario acao={salvarAlertaPrazo} botao={atual ? "Atualizar alerta" : "Criar alerta"} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="orgao" value={slug} />
                  <input type="hidden" name="id" value={documentoId} />
                  {a.prazo && <input type="hidden" name="prazo_id" value={a.prazo} />}
                  <Campo id={`alerta-dias-${a.chave}`} name="dias_antes" rotulo="Dias antes" type="number" min={0} max={60}
                    defaultValue={String(atual?.dias_antes ?? 2)} required />
                  <CampoSelecao id={`alerta-forma-${a.chave}`} name="forma" rotulo="Forma do lembrete" opcoes={FORMAS_ALERTA}
                    defaultValue={atual?.forma ?? "ambos"} />
                </Formulario>
                {atual && (
                  <Formulario acao={removerAlertaPrazo} botao={<>Remover alerta<span className="sr-only"> de {a.nome}</span></>} classeBotao="underline">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="alerta" value={atual.id} />
                  </Formulario>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
