import { RespostasFormulario } from "@/components/formularios/RespostasFormulario";
import type { CampoFormulario, Respostas } from "@/lib/formularios";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Antirrobo } from "@/components/Antirrobo";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { TextoRico } from "@/components/TextoRico";
import { turnstileSiteKey } from "@/lib/antiabuso";
import { tamanhoLegivel } from "@/lib/arquivos";
import { formatarDia, ROTULO_ABERTURA, ROTULO_PAPEL_EXTERNO, type ArquivoCentral, type ProtocoloCentral } from "@/lib/central";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { formatarDataHora, rotuloMovimentacao } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { autorizarRepresentante, avaliarAtendimento, enviarMensagem, revogarRepresentante } from "../../actions";

export const metadata: Metadata = { title: "Protocolo" };

function Arquivos({ slug, lista }: { slug: string; lista: ArquivoCentral[] }) {
  if (!lista.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {lista.map((a) => (
        <li key={a.id}>
          <a href={`/${slug}/anexos/${a.id}`}>{a.nome}</a>
          {a.tamanho ? <span className="text-texto-suave"> ({tamanhoLegivel(a.tamanho)})</span> : null}
        </li>
      ))}
    </ul>
  );
}

export default async function ProtocoloRequerente({ params, searchParams }: PageProps<"/[orgao]/central/protocolos/[id]">) {
  const { orgao: slug, id } = await params;
  const orgao = await exigirOrgao(slug);
  const { novo, anexo } = await searchParams;
  const { usuario } = await carregarUsuarioCentral(orgao.id);
  if (!usuario) redirect(`/${slug}/central/entrar?proximo=${encodeURIComponent(`/${slug}/central/protocolos/${id}`)}`);

  const supabase = await createClient();
  const { data } = await supabase.rpc("central_protocolo", { p_documento: id });
  const p = data as ProtocoloCentral | null;
  if (!p) notFound();
  const { data: formularios } = await supabase.rpc("central_formularios", { p_documento: id });
  const preenchidos = (formularios ?? []) as { nome: string; campos: CampoFormulario[]; respostas: Respostas }[];
  const { data: recebimentos } = await supabase.from("recebimentos_fisicos")
    .select("id, numero, descricao, quantidade, recebido_em, setor_nome").eq("documento_id", id).order("numero");

  return (
    <>
      <nav aria-label="Você está em" className="text-sm">
        <Link href={`/${slug}/central`}>Central de Atendimento</Link> › <Link href={`/${slug}/central/protocolos`}>Meus protocolos</Link>
      </nav>

      {novo && (
        <div role="status" className="mt-4 rounded border-l-4 border-sucesso bg-fundo-suave p-4">
          <p className="font-semibold">Solicitação registrada com o protocolo {p.protocolo}.</p>
          <p>Guarde o comprovante. Você vai acompanhar o andamento e as respostas por esta página.</p>
          {anexo === "falhou" && <p className="mt-1 font-semibold text-erro">Os anexos não foram enviados. Envie-os pela mensagem abaixo.</p>}
        </div>
      )}

      {!p.titular && p.papel && (
        <p className="mt-4 rounded border border-borda bg-fundo-suave p-3">
          Você acompanha este protocolo como <strong>{ROTULO_PAPEL_EXTERNO[p.papel].toLowerCase()}</strong> de {p.requerente}.
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Protocolo {p.protocolo}</h1>
          <p className="mt-1 text-lg">{p.assunto}</p>
          {p.servico && p.servico !== p.assunto && <p className="text-texto-suave">{p.servico}</p>}
        </div>
        <a href={`/${slug}/central/comprovante/${p.id}`} className="botao-primario no-underline">Baixar comprovante (PDF)</a>
      </div>

      <dl className="mt-5 grid gap-4 rounded border border-borda p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-sm text-texto-suave">Situação</dt>
          <dd className="font-semibold">{p.encerrado_em ? `Encerrado em ${formatarDataHora(p.encerrado_em)}` : p.aberto ? p.situacao : `Concluído · ${p.situacao}`}</dd></div>
        <div><dt className="text-sm text-texto-suave">Setor atual</dt><dd className="font-semibold">{p.setor ?? "Protocolo geral"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Recebido em</dt><dd>{formatarDataHora(p.criado_em)}</dd></div>
        <div><dt className="text-sm text-texto-suave">Prazo previsto</dt><dd>{p.vence_em && p.aberto ? formatarDia(p.vence_em) : "—"}</dd></div>
        <div className="sm:col-span-2"><dt className="text-sm text-texto-suave">Setores envolvidos</dt><dd>{p.setores.length ? p.setores.join(", ") : "—"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Aberto por</dt><dd>{ROTULO_ABERTURA[p.forma_abertura]}</dd></div>
        <div><dt className="text-sm text-texto-suave">Código verificador</dt><dd className="font-mono">{p.codigo_verificador}</dd></div>
      </dl>

      <section aria-labelledby="t-pedido" className="mt-6">
        <h2 id="t-pedido" className="text-lg font-semibold">Sua solicitação</h2>
        {preenchidos.map((f, i) => (
          <div key={i} className="mt-3 rounded border border-borda p-4">
            <h3 className="mb-2 font-semibold">{f.nome}</h3>
            <RespostasFormulario campos={f.campos} respostas={f.respostas} />
          </div>
        ))}
        <TextoRico texto={p.texto} className="mt-2" />
        <Arquivos slug={slug} lista={p.anexos} />
      </section>

      <section aria-labelledby="t-conversa" className="mt-8">
        <h2 id="t-conversa" className="text-lg font-semibold">Mensagens</h2>
        {p.interacoes.length ? (
          <ol className="mt-3 space-y-3">
            {p.interacoes.map((i) => (
              <li key={i.id} className={`rounded border p-4 ${i.lado === "interno" ? "border-orgao bg-fundo-suave" : "border-borda sm:ml-12"}`}>
                <p className="text-sm">
                  <strong>{i.lado === "interno" ? i.autor : i.proprio ? "Você" : i.autor}</strong>
                  <span className="text-texto-suave"> · {formatarDataHora(i.criado_em)}</span>
                </p>
                <p className="mt-1 whitespace-pre-line">{i.texto}</p>
                <Arquivos slug={slug} lista={i.anexos} />
              </li>
            ))}
          </ol>
        ) : <p className="mt-2 text-texto-suave">Nenhuma mensagem ainda.</p>}

        {p.aberto && p.pode_interagir ? (
          <Formulario acao={enviarMensagem} botao="Enviar mensagem" className="mt-5 max-w-3xl space-y-4">
            <input type="hidden" name="orgao" value={slug} />
            <input type="hidden" name="documento" value={p.id} />
            <CampoTexto id="mensagem" rotulo="Nova mensagem ao setor" required maxLength={10000} rows={4}
              ajuda="Complemente o pedido, responda a uma exigência ou tire dúvidas." />
            <div>
              <label htmlFor="arquivo" className="block font-semibold">Anexos</label>
              <input id="arquivo" name="arquivo" type="file" multiple className="mt-1 block" accept=".pdf,.png,.jpg,.jpeg,.odt,.doc,.docx,.txt" />
            </div>
            <Antirrobo chave={turnstileSiteKey} />
          </Formulario>
        ) : (
          <p className="mt-4 text-texto-suave">
            {!p.aberto ? (p.encerrado_em ? "Este protocolo foi encerrado e não recebe novas mensagens." : "Este protocolo foi concluído e não recebe novas mensagens.")
              : "Você só acompanha este protocolo; quem pode enviar mensagens é o requerente ou o procurador."}
          </p>
        )}
      </section>

      {p.titular && (
        <section aria-labelledby="t-representantes" className="mt-8 max-w-3xl rounded border border-borda p-5">
          <h2 id="t-representantes" className="text-lg font-semibold">Procuradores e interessados</h2>
          {p.representantes.length ? (
            <ul className="mt-2 space-y-2">
              {p.representantes.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3">
                  <span><strong>{r.nome}</strong> · {ROTULO_PAPEL_EXTERNO[r.papel]}{r.geral ? " · todos os seus protocolos" : ""}</span>
                  <Formulario acao={revogarRepresentante} botao={<>Revogar<span className="sr-only"> autorização de {r.nome}</span></>} classeBotao="text-erro underline" className="">
                    <input type="hidden" name="orgao" value={slug} />
                    <input type="hidden" name="representacao" value={r.id} />
                  </Formulario>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-texto-suave">Ninguém além de você acompanha este protocolo.</p>}
          {p.aberto && (
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Autorizar alguém neste protocolo</summary>
              <Formulario acao={autorizarRepresentante} botao="Autorizar" className="mt-2 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="orgao" value={slug} />
                <input type="hidden" name="documento" value={p.id} />
                <Campo id="rep-cpf" name="representante" rotulo="CPF ou CNPJ" required inputMode="numeric"
                  ajuda="A pessoa precisa ter cadastro na Central." />
                <CampoSelecao id="rep-papel" name="papel" rotulo="Autorizar como" defaultValue="procurador"
                  opcoes={[{ valor: "procurador", rotulo: "Procurador (age por mim)" }, { valor: "interessado", rotulo: "Interessado (só acompanha)" }]} />
                <Campo id="rep-validade" name="valido_ate" rotulo="Válido até (opcional)" type="date" />
                <Campo id="rep-poderes" name="poderes" rotulo="Poderes (opcional)" />
              </Formulario>
            </details>
          )}
          <p className="mt-3 text-sm"><Link href={`/${slug}/central/procuradores`}>Autorizar para todos os meus protocolos</Link></p>
        </section>
      )}

      {!p.aberto && p.titular && (
        <section aria-labelledby="t-avaliacao" className="mt-8 max-w-3xl rounded border border-borda p-5">
          <h2 id="t-avaliacao" className="text-lg font-semibold">Avalie o atendimento</h2>
          {p.avaliacao ? (
            <p className="mt-2">Você deu nota <strong>{p.avaliacao.nota} de 5</strong>{p.avaliacao.comentario ? `: “${p.avaliacao.comentario}”` : "."} Obrigado.</p>
          ) : (
            <Formulario acao={avaliarAtendimento} botao="Enviar avaliação" className="mt-3 space-y-4">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="documento" value={p.id} />
              <fieldset>
                <legend className="font-semibold">Nota de 1 (ruim) a 5 (ótimo)</legend>
                <div className="mt-1 flex flex-wrap gap-4">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <label key={n} className="flex items-center gap-1"><input type="radio" name="nota" value={n} required /> {n}</label>
                  ))}
                </div>
              </fieldset>
              <CampoTexto id="comentario" rotulo="Comentário (opcional)" maxLength={2000} rows={3} />
            </Formulario>
          )}
        </section>
      )}

      {(recebimentos ?? []).length > 0 && (
        <section aria-labelledby="t-recebidos" className="mt-8">
          <h2 id="t-recebidos" className="text-lg font-semibold">Documentos e itens entregues no atendimento</h2>
          <ul className="mt-2 list-disc pl-6">
            {(recebimentos ?? []).map((r) => (
              <li key={r.id}>Nº {r.numero}: {r.quantidade} × {r.descricao} · recebido em {formatarDataHora(r.recebido_em)}{r.setor_nome ? ` por ${r.setor_nome}` : ""}</li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="t-historico" className="mt-8">
        <h2 id="t-historico" className="text-lg font-semibold">Andamento</h2>
        <table className="mt-2 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Movimentações do protocolo</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Data</th>
              <th scope="col" className="pr-3">Movimentação</th>
              <th scope="col">Setor</th>
            </tr>
          </thead>
          <tbody>
            {p.movimentacoes.map((m, i) => (
              <tr key={i} className="border-b border-borda">
                <td className="py-2 pr-3">{formatarDataHora(m.data)}</td>
                <td className="pr-3">{m.tipo === "tramitacao" || m.tipo === "encaminhamento" ? m.etapa : rotuloMovimentacao[m.tipo] ?? m.tipo}</td>
                <td>{m.setor ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
