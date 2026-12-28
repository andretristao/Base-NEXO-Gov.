import Link from "next/link";
import { Campo, Formulario } from "@/components/Formulario";
import { carregarMeusAlertas } from "@/lib/alertas";
import { formatarDataHora, tempoDecorrido } from "@/lib/protocolo";
import { carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { encerrarSolicitacao } from "./assinaturas/actions";
import { PainelAssinaturas, type ItemFila } from "./assinaturas/PainelAssinaturas";
import { alterarPrazo, concluirPrazo, darCiencia } from "./documentos/actions";

type Pendencia = {
  id: string; protocolo: string; identificador: string | null; assunto: string; prazo: string | null; prioridade: string;
  atualizado_em: string; comigo: boolean; nao_lido: boolean;
};
type Solicitacao = {
  id: string; documento_id: string; anexo_id: string | null; ordem: number; funcao: string; modalidade: ItemFila["modalidade"];
  prazo: string | null; solicitado_em: string; usuario_id: string;
  documentos: { protocolo: string; assunto: string } | null; anexos: { nome_arquivo: string } | null;
};
type Prazo = {
  id: string; documento_id: string; descricao: string; vence_em: string; justificativa: string | null;
  documentos: { protocolo: string; assunto: string } | null;
};
type Comunicado = { id: string; documento_id: string; criado_em: string; documentos: { protocolo: string; assunto: string } | null };

const pedidasBrutas = (d: unknown[] | null) => !!d?.length;
const br = (d: string) => d.split("-").reverse().join("/");
export const PERIODOS_PRAZO = [7, 15, 30, 60] as const;

function Bloco({ id, titulo, total, href, children }: { id: string; titulo: string; total: number; href?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border border-borda bg-fundo p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={id} className="text-lg font-semibold">{titulo} <span className="text-texto-suave">({total})</span></h3>
        {href && <Link href={href} className="text-sm">Ver tudo</Link>}
      </div>
      {children}
    </section>
  );
}

// Painel operacional de pendências do usuário e dos seus setores (req. 182): leitura,
// providência, assinaturas (assinar, recusar, cancelar as que pediu), prazos com período
// configurável (concluir ou alterar com justificativa) e comunicados à espera de ciência.
export async function PainelPendencias({ slug, orgaoId, usuarioId, podeEditar, dias }: {
  slug: string; orgaoId: string; usuarioId: string; podeEditar: boolean; dias: number;
}) {
  const base = `/${slug}/painel`;
  const supabase = await createClient();
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const limite = new Date(Date.parse(`${hoje}T12:00:00Z`) + dias * 86400000).toISOString().slice(0, 10);
  const { data: setoresData } = await supabase.rpc("meus_setores", { p_orgao: orgaoId });
  const setores = ((setoresData ?? []) as unknown[]).map((s) => (typeof s === "string" ? s : Object.values(s as object)[0] as string));
  const sel = "id, documento_id, anexo_id, ordem, funcao, modalidade, prazo, solicitado_em, usuario_id, documentos(protocolo, assunto), anexos(nome_arquivo)";

  const [pend, recebidas, enviadas, prazos, comunicados] = await Promise.all([
    supabase.rpc("minhas_pendencias", { p_orgao: orgaoId, p_limite: 200 }),
    supabase.from("solicitacoes_assinatura").select(sel).eq("orgao_id", orgaoId).eq("usuario_id", usuarioId)
      .eq("situacao", "pendente").order("solicitado_em").limit(20),
    supabase.from("solicitacoes_assinatura").select(sel).eq("orgao_id", orgaoId)
      .eq("solicitado_por", usuarioId).neq("usuario_id", usuarioId).eq("situacao", "pendente").order("solicitado_em").limit(20),
    supabase.from("documento_prazos").select("id, documento_id, descricao, vence_em, justificativa, documentos(protocolo, assunto)")
      .eq("orgao_id", orgaoId).is("concluido_em", null).lte("vence_em", limite)
      .or([`responsavel_id.eq.${usuarioId}`, ...(setores.length ? [`setor_id.in.(${setores.join(",")})`] : [])].join(","))
      .order("vence_em").limit(30),
    setores.length
      ? supabase.from("documento_destinos").select("id, documento_id, criado_em, documentos(protocolo, assunto)")
          .eq("orgao_id", orgaoId).is("ciente_em", null).in("setor_id", setores).order("criado_em", { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
  ]);
  const pessoas = pedidasBrutas(enviadas.data) ? new Map((await carregarPessoas(orgaoId)).map((x) => [x.usuario_id, x.nome])) : new Map<string, string>();
  const alertas = await carregarMeusAlertas(supabase, slug, orgaoId);
  const pendencias = (pend.data ?? []) as Pendencia[];
  const naoLidos = pendencias.filter((p) => p.nao_lido);
  const providencia = pendencias;
  const docsComPrazo = pendencias.filter((p) => p.prazo && p.prazo <= limite).sort((a, b) => (a.prazo! < b.prazo! ? -1 : 1));
  const minhas = (recebidas.data ?? []) as unknown as Solicitacao[];
  const pedidas = (enviadas.data ?? []) as unknown as Solicitacao[];
  const listaPrazos = (prazos.data ?? []) as unknown as Prazo[];
  const avisos = (comunicados.data ?? []) as unknown as Comunicado[];

  // Na vez: nenhum pedido de ordem menor pendente no mesmo documento/anexo.
  let anteriores: { documento_id: string; anexo_id: string | null; ordem: number }[] = [];
  if (minhas.length) {
    const { data } = await supabase.from("solicitacoes_assinatura").select("documento_id, anexo_id, ordem")
      .in("documento_id", [...new Set(minhas.map((m) => m.documento_id))]).eq("situacao", "pendente");
    anteriores = data ?? [];
  }
  const naVez = (l: Solicitacao) => !anteriores.some((o) => o.documento_id === l.documento_id && o.anexo_id === l.anexo_id && o.ordem < l.ordem);
  const rotuloSolic = (l: Solicitacao) => `${l.documentos ? `${l.documentos.protocolo} · ${l.documentos.assunto}` : "Documento"}${l.anexos ? ` (anexo ${l.anexos.nome_arquivo})` : ""} · ${l.funcao}`;
  const nomeDoc = (p: { protocolo: string; identificador?: string | null }) => p.identificador || p.protocolo;
  const vencido = (d: string) => d < hoje;

  return (
    <section aria-labelledby="titulo-pendencias" className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="titulo-pendencias" className="text-xl font-semibold">Minhas pendências</h2>
        <form method="get" className="flex items-end gap-2 text-sm">
          <label htmlFor="dias" className="font-semibold">Prazos a vencer nos próximos</label>
          <select id="dias" name="dias" defaultValue={String(dias)} className="rounded border border-borda bg-fundo px-2 py-1">
            {PERIODOS_PRAZO.map((d) => <option key={d} value={d}>{d} dias</option>)}
          </select>
          <button type="submit" className="botao-secundario">Atualizar</button>
        </form>
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        <Bloco id="pend-leitura" titulo="Pendentes de leitura" total={naoLidos.length} href={`${base}/caixa`}>
          <ul className="mt-3 space-y-2 text-sm">
            {naoLidos.slice(0, 8).map((p) => (
              <li key={p.id}>
                <Link href={`${base}/documentos/${p.id}`} className="font-semibold">{nomeDoc(p)}</Link>
                <span className="block truncate text-texto-suave">{p.assunto} · {tempoDecorrido(p.atualizado_em)}</span>
              </li>
            ))}
            {!naoLidos.length && <li className="text-texto-suave">Nada para ler.</li>}
          </ul>
        </Bloco>

        <Bloco id="pend-prov" titulo="Pendentes de providência" total={providencia.length} href={`${base}/caixa`}>
          <ul className="mt-3 space-y-2 text-sm">
            {providencia.slice(0, 8).map((p) => (
              <li key={p.id}>
                <Link href={`${base}/documentos/${p.id}`} className="font-semibold">{nomeDoc(p)}</Link>
                {p.comigo && <span className="ml-2 rounded border border-orgao px-1.5 text-xs text-orgao">Comigo</span>}
                {p.prioridade !== "normal" && <span className="ml-2 rounded border border-erro px-1.5 text-xs text-erro">{p.prioridade}</span>}
                <span className="block truncate text-texto-suave">{p.assunto}{p.prazo ? ` · prazo ${br(p.prazo)}` : ""}</span>
              </li>
            ))}
            {!providencia.length && <li className="text-texto-suave">Nenhum documento aguardando providência.</li>}
          </ul>
        </Bloco>

        <Bloco id="pend-assin" titulo="Assinaturas pendentes" total={minhas.length} href={`${base}/assinaturas`}>
          {minhas.length > 0 ? (
            <>
              <PainelAssinaturas slug={slug} itens={minhas.map((l) => ({ id: l.id, rotulo: rotuloSolic(l), modalidade: l.modalidade, naVez: naVez(l) }))} />
              <ul className="mt-3 space-y-2 text-sm">
                {minhas.map((l) => (
                  <li key={l.id}>
                    <details>
                      <summary className="cursor-pointer underline">Recusar<span className="sr-only"> {rotuloSolic(l)}</span>: {l.documentos?.protocolo ?? "documento"}</summary>
                      <Formulario acao={encerrarSolicitacao} botao="Recusar assinatura" className="mt-2 space-y-2">
                        <input type="hidden" name="orgao" value={slug} />
                        <input type="hidden" name="id" value={l.documento_id} />
                        <input type="hidden" name="solicitacao" value={l.id} />
                        <input type="hidden" name="situacao" value="recusada" />
                        <Campo id={`recusa-${l.id}`} name="motivo" rotulo="Motivo da recusa" required minLength={3} />
                      </Formulario>
                    </details>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="mt-3 text-sm text-texto-suave">Nenhum pedido aguardando sua assinatura.</p>}
          <h4 className="mt-5 font-semibold">Pedidos que eu enviei ({pedidas.length})</h4>
          <ul className="mt-2 space-y-2 text-sm">
            {pedidas.map((l) => (
              <li key={l.id}>
                <Link href={`${base}/documentos/${l.documento_id}`}>{rotuloSolic(l)}</Link>
                <span className="block text-texto-suave">Para {pessoas.get(l.usuario_id) ?? "signatário"} · desde {formatarDataHora(l.solicitado_em)}</span>
                <details>
                  <summary className="cursor-pointer underline">Cancelar pedido<span className="sr-only"> {rotuloSolic(l)}</span></summary>
                  <Formulario acao={encerrarSolicitacao} botao="Cancelar pedido" className="mt-2 space-y-2">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="id" value={l.documento_id} />
                    <input type="hidden" name="solicitacao" value={l.id} />
                    <input type="hidden" name="situacao" value="cancelada" />
                    <Campo id={`cancela-${l.id}`} name="motivo" rotulo="Motivo do cancelamento" required minLength={3} />
                  </Formulario>
                </details>
              </li>
            ))}
            {!pedidas.length && <li className="text-texto-suave">Nenhum pedido seu em aberto.</li>}
          </ul>
        </Bloco>

        <Bloco id="pend-prazos" titulo={`Prazos vencidos ou a vencer em ${dias} dias`} total={listaPrazos.length + docsComPrazo.length} href={`${base}/prazos`}>
          <ul className="mt-3 space-y-3 text-sm">
            {listaPrazos.map((p) => (
              <li key={p.id} className={`border-l-2 pl-3 ${vencido(p.vence_em) ? "border-erro" : "border-orgao"}`}>
                <span className="font-semibold">{p.descricao}</span>
                <span className={`ml-2 text-xs font-semibold ${vencido(p.vence_em) ? "text-erro" : ""}`}>{vencido(p.vence_em) ? "Vencido em" : "Vence em"} {br(p.vence_em)}</span>
                <span className="block"><Link href={`${base}/documentos/${p.documento_id}`}>{p.documentos?.protocolo ?? "Documento"}</Link> · {p.documentos?.assunto}</span>
                {podeEditar && (
                  <div className="mt-1 flex flex-wrap gap-3">
                    <Formulario acao={concluirPrazo} botao="Marcar como realizado" classeBotao="rounded border border-borda px-2 py-0.5 font-semibold">
                      <input type="hidden" name="orgao" value={slug} />
                      <input type="hidden" name="prazo" value={p.id} />
                    </Formulario>
                    <details>
                      <summary className="cursor-pointer underline">Alterar data<span className="sr-only"> de {p.descricao}</span></summary>
                      <Formulario acao={alterarPrazo} botao="Salvar nova data" className="mt-2 space-y-2">
                        <input type="hidden" name="orgao" value={slug} />
                        <input type="hidden" name="prazo" value={p.id} />
                        <Campo id={`vence-${p.id}`} name="vence_em" rotulo="Nova data" type="date" defaultValue={p.vence_em} required />
                        <Campo id={`just-${p.id}`} name="justificativa" rotulo="Justificativa" required minLength={3} />
                      </Formulario>
                    </details>
                  </div>
                )}
              </li>
            ))}
            {docsComPrazo.map((p) => (
              <li key={`d-${p.id}`} className={`border-l-2 pl-3 ${vencido(p.prazo!) ? "border-erro" : "border-orgao"}`}>
                <Link href={`${base}/documentos/${p.id}`} className="font-semibold">{nomeDoc(p)}</Link>
                <span className={`ml-2 text-xs font-semibold ${vencido(p.prazo!) ? "text-erro" : ""}`}>Prazo do documento {vencido(p.prazo!) ? "vencido em" : "em"} {br(p.prazo!)}</span>
                <span className="block truncate text-texto-suave">{p.assunto}</span>
              </li>
            ))}
            {!listaPrazos.length && !docsComPrazo.length && <li className="text-texto-suave">Nenhum prazo no período.</li>}
          </ul>
        </Bloco>

        {alertas.length > 0 && (
          <Bloco id="pend-alertas" titulo="Meus alertas de vencimento" total={alertas.length}>
            <ul className="mt-3 space-y-2 text-sm">
              {alertas.map((a) => (
                <li key={a.id} className={`border-l-2 pl-3 ${a.vence_em! < hoje ? "border-erro" : "border-orgao"}`}>
                  <Link href={`${base}/documentos/${a.documento_id}`} className="font-semibold">{a.protocolo}</Link>
                  <span className={`ml-2 text-xs font-semibold ${a.vence_em! < hoje ? "text-erro" : ""}`}>
                    {a.descricao} {a.vence_em! < hoje ? "venceu em" : "vence em"} {br(a.vence_em!)}
                  </span>
                  <span className="block truncate text-texto-suave">{a.assunto}</span>
                </li>
              ))}
            </ul>
          </Bloco>
        )}

        <Bloco id="pend-comunicados" titulo="Comunicados e avisos à espera de ciência" total={avisos.length}>
          <ul className="mt-3 space-y-3 text-sm">
            {avisos.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0">
                  <Link href={`${base}/documentos/${a.documento_id}`} className="font-semibold">{a.documentos?.protocolo ?? "Comunicado"}</Link>
                  <span className="block truncate text-texto-suave">{a.documentos?.assunto} · {tempoDecorrido(a.criado_em)}</span>
                </span>
                {podeEditar && (
                  <Formulario acao={darCiencia} botao="Dar ciência" classeBotao="rounded border border-borda px-2 py-0.5 font-semibold">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="destino" value={a.id} />
                  </Formulario>
                )}
              </li>
            ))}
            {!avisos.length && <li className="text-texto-suave">Nenhum comunicado pendente.</li>}
          </ul>
        </Bloco>
      </div>
    </section>
  );
}
