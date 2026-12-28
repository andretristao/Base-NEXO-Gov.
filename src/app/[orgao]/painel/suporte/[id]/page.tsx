import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArquivosOrdenaveis } from "@/components/ArquivosOrdenaveis";
import { CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { tamanhoLegivel } from "@/lib/arquivos";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import {
  COLUNAS_CHAMADO, NIVEIS, numeroChamado, rotuloCategoria, rotuloNivel, rotuloPrioridade, rotuloSituacaoChamado,
  type Chamado, type MensagemChamado,
} from "@/lib/suporte";
import { createClient } from "@/lib/supabase/server";
import { assumirChamado, avaliarChamado, encaminharChamado, encerrarChamado, reabrirChamado, responderChamado } from "../actions";

export const metadata: Metadata = { title: "Chamado de suporte" };

const rotuloPapel = { usuario: "Usuário", suporte: "Suporte", sistema: "Registro" } as const;

// Atendimento do chamado (req. 158 a 160): atendente identificado, mensagens com anexos,
// histórico preservado, encaminhamento de nível, encerramento com resumo, avaliação e reabertura.
export default async function ChamadoSuporte({ params, searchParams }: PageProps<"/[orgao]/painel/suporte/[id]">) {
  const { orgao: slug, id } = await params;
  const aberto = (await searchParams).aberto === "1";
  const { orgao, papel, usuario } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const [{ data }, { data: msgs }] = await Promise.all([
    supabase.from("chamados").select(COLUNAS_CHAMADO).eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    supabase.from("chamado_mensagens").select("id, autor_nome, papel, texto, anexos, criado_em").eq("chamado_id", id).order("id"),
  ]);
  const c = data as Chamado | null;
  if (!c) notFound();
  await supabase.rpc("marcar_chamado_lido", { p_chamado: id });
  const mensagens = (msgs ?? []) as MensagemChamado[];
  const suporte = papel === "superadmin";
  const solicitante = c.solicitante_id === usuario.id;
  const encerrado = c.situacao === "encerrado";
  const podeEscrever = (suporte || solicitante) && !encerrado;
  const avaliavel = solicitante && encerrado && (!c.avaliado_em || (c.encerrado_em && c.avaliado_em < c.encerrado_em));
  const { data: equipe } = suporte
    ? await supabase.from("usuarios").select("id, nome, email").eq("superadmin", true).order("nome")
    : { data: [] };
  const ocultos = <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="chamado" value={c.id} /></>;

  return (
    <>
      <p className="text-sm"><Link href={`/${slug}/painel/suporte`}>Suporte técnico</Link> › Chamado {numeroChamado(c)}</p>
      <h1 className="mt-1 text-2xl font-bold">Chamado {numeroChamado(c)}: {c.titulo}</h1>
      {aberto && <p role="status" className="mt-2 font-semibold text-sucesso">Chamado aberto. Guarde o número {numeroChamado(c)} para consultar depois.</p>}

      <dl className="mt-4 grid max-w-4xl gap-x-6 gap-y-2 sm:grid-cols-3">
        <div><dt className="text-sm text-texto-suave">Situação</dt><dd className="font-semibold">{rotuloSituacaoChamado[c.situacao]}</dd></div>
        <div><dt className="text-sm text-texto-suave">Nível</dt><dd>{rotuloNivel(c.nivel)}</dd></div>
        <div><dt className="text-sm text-texto-suave">Atendente responsável</dt><dd>{c.atendente_nome ?? "Ainda não designado"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Aberto por</dt><dd>{c.solicitante_nome}</dd></div>
        <div><dt className="text-sm text-texto-suave">Aberto em</dt><dd>{formatarDataHora(c.criado_em)}</dd></div>
        <div><dt className="text-sm text-texto-suave">Encerrado em</dt><dd>{c.encerrado_em ? formatarDataHora(c.encerrado_em) : "Em aberto"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Categoria</dt><dd>{rotuloCategoria[c.categoria]}</dd></div>
        <div><dt className="text-sm text-texto-suave">Prioridade</dt><dd>{rotuloPrioridade[c.prioridade]}</dd></div>
        <div><dt className="text-sm text-texto-suave">Reaberturas</dt><dd>{c.reaberturas}</dd></div>
      </dl>

      {c.resumo && (
        <section aria-labelledby="titulo-resumo" className="mt-6 max-w-4xl rounded border border-borda bg-fundo p-4">
          <h2 id="titulo-resumo" className="font-semibold">{encerrado ? "Resumo do atendimento" : "Resumo do último encerramento"}</h2>
          <p className="mt-1 whitespace-pre-line">{c.resumo}</p>
          {c.avaliacao_nota && (
            <p className="mt-2 text-sm">Avaliação: <strong>{c.avaliacao_nota} de 5</strong>{c.avaliacao_comentario ? `, “${c.avaliacao_comentario}”` : ""}</p>
          )}
        </section>
      )}

      <section aria-labelledby="titulo-historico" className="mt-8">
        <h2 id="titulo-historico" className="text-xl font-semibold">Histórico do atendimento</h2>
        <ol className="mt-3 max-w-4xl space-y-3">
          {mensagens.map((m) => (
            <li key={m.id} className={`rounded border p-3 ${m.papel === "sistema" ? "border-dashed border-borda bg-fundo-suave text-sm" : m.papel === "suporte" ? "border-primaria bg-fundo" : "border-borda bg-fundo"}`}>
              <p className="text-sm">
                <strong>{m.papel === "sistema" ? rotuloPapel.sistema : `${m.autor_nome} (${rotuloPapel[m.papel]})`}</strong>
                <span className="text-texto-suave"> · {formatarDataHora(m.criado_em)}</span>
              </p>
              <p className="mt-1 whitespace-pre-line">{m.texto}</p>
              {m.anexos.length > 0 && (
                <ul className="mt-2 list-disc pl-6 text-sm">
                  {m.anexos.map((a) => (
                    <li key={a.caminho}>
                      <a href={`/${slug}/painel/suporte/${c.id}/anexo?c=${encodeURIComponent(a.caminho)}`}>{a.nome}</a>
                      <span className="text-texto-suave"> ({tamanhoLegivel(a.tamanho)})</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>

      {podeEscrever && (
        <section aria-labelledby="titulo-responder" className="mt-8 max-w-3xl">
          <h2 id="titulo-responder" className="text-xl font-semibold">{suporte ? "Responder ao usuário" : "Enviar mensagem ao suporte"}</h2>
          <Formulario acao={responderChamado} botao="Enviar mensagem" className="mt-3 space-y-3">
            {ocultos}
            <CampoTexto id="mensagem" rotulo="Mensagem" required rows={4} />
            <ArquivosOrdenaveis id="arquivo" rotulo="Anexos (opcional)" accept=".pdf,.png,.jpg,.jpeg,.txt,.doc,.docx,.odt,.xlsx,.ods"
              ajuda="Até 4 MB cada, no máximo 10." />
            {suporte && <label className="flex items-center gap-2"><input type="checkbox" name="aguardar" /> Aguardar resposta do usuário</label>}
          </Formulario>
        </section>
      )}

      {suporte && !encerrado && (
        <section aria-labelledby="titulo-equipe" className="mt-8 max-w-3xl space-y-6">
          <h2 id="titulo-equipe" className="text-xl font-semibold">Ações da equipe de suporte</h2>
          {c.atendente_id !== usuario.id && (
            <Formulario acao={assumirChamado} botao="Assumir este chamado" classeBotao="botao-secundario">{ocultos}</Formulario>
          )}
          <div>
            <h3 className="font-semibold">Encaminhar a outro nível</h3>
            <Formulario acao={encaminharChamado} botao="Encaminhar" className="mt-2 grid gap-3 sm:grid-cols-2">
              {ocultos}
              <CampoSelecao id="nivel" rotulo="Nível" opcoes={NIVEIS} defaultValue={String(Math.min(c.nivel + 1, 3))} />
              <CampoSelecao id="atendente" rotulo="Atendente" vazio="Fila do nível (sem atendente)"
                opcoes={(equipe ?? []).map((u) => ({ valor: u.id as string, rotulo: (u.nome as string) || (u.email as string) }))} />
              <div className="sm:col-span-2"><CampoTexto id="motivo" rotulo="Motivo do encaminhamento" required minLength={5} rows={2}
                ajuda="O usuário vê o encaminhamento e o motivo no histórico." /></div>
            </Formulario>
          </div>
        </section>
      )}

      {(suporte || solicitante) && !encerrado && (
        <section aria-labelledby="titulo-encerrar" className="mt-8 max-w-3xl">
          <h2 id="titulo-encerrar" className="text-xl font-semibold">Encerrar chamado</h2>
          <Formulario acao={encerrarChamado} botao="Encerrar chamado" className="mt-3 space-y-3">
            {ocultos}
            <CampoTexto id="resumo" rotulo="Resumo do atendimento" required minLength={5} rows={3}
              ajuda="Vai na comunicação de encerramento, com atendente e datas de abertura e encerramento." />
          </Formulario>
        </section>
      )}

      {avaliavel && (
        <section aria-labelledby="titulo-avaliar" className="mt-8 max-w-3xl">
          <h2 id="titulo-avaliar" className="text-xl font-semibold">Avaliar o atendimento</h2>
          <Formulario acao={avaliarChamado} botao="Enviar avaliação" className="mt-3 space-y-3">
            {ocultos}
            <fieldset>
              <legend className="font-semibold">Nota de 1 (ruim) a 5 (ótimo)</legend>
              <div className="mt-1 flex gap-4">
                {[1, 2, 3, 4, 5].map((n) => (
                  <label key={n} className="flex items-center gap-1"><input type="radio" name="nota" value={n} required /> {n}</label>
                ))}
              </div>
            </fieldset>
            <CampoTexto id="comentario" rotulo="Comentário (opcional)" rows={2} />
          </Formulario>
        </section>
      )}

      {encerrado && (suporte || solicitante) && (
        <section aria-labelledby="titulo-reabrir" className="mt-8 max-w-3xl">
          <h2 id="titulo-reabrir" className="text-xl font-semibold">A demanda não foi resolvida?</h2>
          <Formulario acao={reabrirChamado} botao="Reabrir chamado" classeBotao="botao-secundario" className="mt-3 space-y-3">
            {ocultos}
            <CampoTexto id="motivo-reabrir" name="motivo" rotulo="O que ainda não foi resolvido" required minLength={5} rows={2} />
          </Formulario>
        </section>
      )}
    </>
  );
}
