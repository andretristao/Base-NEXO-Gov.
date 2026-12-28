import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { arvoreClassificacao, carregarClassificacoes, opcoesClassificacao, rotuloClassificacao } from "@/lib/classificacao";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarData } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { classificarAnteriores, excluirConfiguracao, salvarConfiguracao } from "../actions";

export const metadata: Metadata = { title: "Plano de classificação" };

type Regra = {
  id: string; classificacao_id: string; assunto_id: string | null; tipo_id: string | null; servico_id: string | null;
  prioridade: number; ativo: boolean;
};

// Plano de Classificação de Documentos (req. 161-163): níveis hierárquicos, códigos únicos,
// desativação que preserva os documentos já classificados e regras de classificação automática.
export default async function PlanoClassificacao({ params }: PageProps<"/[orgao]/painel/configuracao/classificacao">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const [plano, config, assuntos, { data: regrasBrutas }, { data: servicos }, { data: previa }, { data: usados }] = await Promise.all([
    carregarClassificacoes(orgao.id),
    carregarConfiguracao(orgao.id),
    carregarAssuntos(orgao.id),
    supabase.from("classificacao_regras").select("id, classificacao_id, assunto_id, tipo_id, servico_id, prioridade, ativo")
      .eq("orgao_id", orgao.id).order("prioridade").order("criado_em"),
    supabase.from("servicos").select("id, nome").eq("orgao_id", orgao.id).order("nome"),
    supabase.rpc("previa_classificacao_lote", { p_orgao: orgao.id }),
    supabase.from("documentos").select("classificacao_id").eq("orgao_id", orgao.id).not("classificacao_id", "is", null).limit(5000),
  ]);
  const regras = (regrasBrutas ?? []) as Regra[];
  const arvore = arvoreClassificacao(plano);
  const porId = new Map(plano.map((c) => [c.id, c]));
  const contagem = new Map<string, number>();
  for (const d of (usados ?? []) as { classificacao_id: string }[]) contagem.set(d.classificacao_id, (contagem.get(d.classificacao_id) ?? 0) + 1);
  const pendentes = ((previa ?? []) as { classificacao_id: string; rotulo: string; documentos: number }[]);
  const totalPendentes = pendentes.reduce((t, p) => t + Number(p.documentos), 0);

  const opcoesPai = (excluir?: string) => opcoesClassificacao(plano, false).filter((o) => o.valor !== excluir);
  const opcoesAssunto = assuntos.map((a) => ({ valor: a.id, rotulo: a.pai_id ? `— ${a.nome}` : a.nome }));
  const opcoesTipo = config.tipos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})` }));
  const opcoesServico = (servicos ?? []).map((s) => ({ valor: s.id as string, rotulo: s.nome as string }));
  const nomeAssunto = new Map(assuntos.map((a) => [a.id, a.nome]));
  const nomeTipo = new Map(config.tipos.map((t) => [t.id, t.nome]));
  const nomeServico = new Map(opcoesServico.map((s) => [s.valor, s.rotulo]));
  const ocultos = (tabela: string) => <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="tabela" value={tabela} /></>;

  return (
    <>
      <h1 className="text-2xl font-bold">Plano de classificação de documentos</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Estrutura hierárquica de códigos para a organização funcional dos documentos. Um código já usado não muda nem é
        excluído: desative-o e os documentos classificados continuam ligados a ele. Para mudar a classificação de um
        documento, use &ldquo;Reclassificar&rdquo; na página do documento; a busca avançada filtra por classificação.
      </p>

      <section aria-labelledby="titulo-plano" className="mt-6">
        <h2 id="titulo-plano" className="text-xl font-semibold">Classificações ({plano.length})</h2>
        <ul className="mt-3 space-y-2">
          {arvore.map((c) => {
            const usos = contagem.get(c.id) ?? 0;
            return (
              <li key={c.id} className="rounded border border-borda p-3" style={{ marginLeft: `${c.nivel * 1.5}rem` }}>
                <p className="font-semibold">
                  {rotuloClassificacao(c)}
                  <span className="ml-2 text-sm font-normal text-texto-suave">
                    Nível {c.nivel + 1} · {usos} documento(s){!c.ativo && ` · desativada em ${formatarData(c.desativado_em)}${c.desativado_motivo ? ` (${c.desativado_motivo})` : ""}`}
                  </span>
                </p>
                <details className="mt-1">
                  <summary className="cursor-pointer underline">Editar<span className="sr-only"> {c.codigo}</span></summary>
                  <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> {c.codigo}</span></>}
                    className="mt-2 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[8rem_2fr_2fr_auto]">
                    {ocultos("classificacoes")}
                    <input type="hidden" name="id" value={c.id} />
                    <Campo id={`codigo-${c.id}`} name="codigo" rotulo="Código" defaultValue={c.codigo} required readOnly={usos > 0}
                      ajuda={usos > 0 ? "Em uso: não muda." : undefined} />
                    <Campo id={`descricao-${c.id}`} name="descricao" rotulo="Descrição" defaultValue={c.descricao} required />
                    <CampoSelecao id={`pai-${c.id}`} name="pai_id" rotulo="Nível superior" vazio="Primeiro nível" opcoes={opcoesPai(c.id)} defaultValue={c.pai_id ?? ""} />
                    <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="ativo" defaultChecked={c.ativo} /> Ativa</label>
                    <Campo id={`obs-${c.id}`} name="observacao" rotulo="Observação" defaultValue={c.observacao ?? ""} />
                    <Campo id={`motivo-${c.id}`} name="desativado_motivo" rotulo="Motivo da desativação" defaultValue={c.desativado_motivo ?? ""}
                      ajuda="Preencha ao desmarcar Ativa." />
                  </Formulario>
                  {usos === 0 && !plano.some((x) => x.pai_id === c.id) && (
                    <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> {c.codigo}</span></>} classeBotao="text-erro underline" className="mt-2">
                      {ocultos("classificacoes")}
                      <input type="hidden" name="id" value={c.id} />
                    </Formulario>
                  )}
                </details>
              </li>
            );
          })}
          {plano.length === 0 && <li className="text-texto-suave">Nenhuma classificação cadastrada.</li>}
        </ul>

        <h3 className="mt-6 text-lg font-semibold">Nova classificação</h3>
        <Formulario acao={salvarConfiguracao} botao="Incluir classificação" className="mt-2 grid max-w-4xl items-end gap-3 sm:grid-cols-[8rem_2fr_2fr]">
          {ocultos("classificacoes")}
          <input type="hidden" name="ativo" value="on" />
          <Campo id="codigo" rotulo="Código" required placeholder="010.1" ajuda="Letras, números, ponto, hífen ou barra." />
          <Campo id="descricao" rotulo="Descrição" required />
          <CampoSelecao id="pai_id" rotulo="Nível superior" vazio="Primeiro nível" opcoes={opcoesPai()} />
          <div className="sm:col-span-3"><Campo id="observacao" rotulo="Observação (opcional)" /></div>
        </Formulario>
      </section>

      <section aria-labelledby="titulo-regras" className="mt-10">
        <h2 id="titulo-regras" className="text-xl font-semibold">Regras de classificação automática</h2>
        <p className="mt-1 max-w-3xl text-texto-suave">
          Ao registrar um documento sem classificação escolhida, vale a primeira regra cujos critérios batem: menor número de
          prioridade primeiro e, no empate, a regra com mais critérios. Critério em branco aceita qualquer valor.
        </p>
        <table className="mt-3 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Regras de classificação</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-1 pr-3">Prioridade</th>
              <th scope="col" className="py-1 pr-3">Classificação</th>
              <th scope="col" className="py-1 pr-3">Assunto</th>
              <th scope="col" className="py-1 pr-3">Tipo de documento</th>
              <th scope="col" className="py-1 pr-3">Serviço</th>
              <th scope="col" className="py-1 pr-3">Situação</th>
              <th scope="col" className="py-1">Ações</th>
            </tr>
          </thead>
          <tbody>
            {regras.map((r) => {
              const cl = porId.get(r.classificacao_id);
              return (
                <tr key={r.id} className="border-b border-borda align-top">
                  <td className="py-1 pr-3">{r.prioridade}</td>
                  <td className="py-1 pr-3">{cl ? rotuloClassificacao(cl) : "—"}</td>
                  <td className="py-1 pr-3">{r.assunto_id ? nomeAssunto.get(r.assunto_id) : "Qualquer"}</td>
                  <td className="py-1 pr-3">{r.tipo_id ? nomeTipo.get(r.tipo_id) : "Qualquer"}</td>
                  <td className="py-1 pr-3">{r.servico_id ? nomeServico.get(r.servico_id) : "Qualquer"}</td>
                  <td className="py-1 pr-3">{r.ativo ? "Ativa" : "Inativa"}</td>
                  <td className="py-1">
                    <Formulario acao={salvarConfiguracao} botao={<>{r.ativo ? "Desativar" : "Ativar"}<span className="sr-only"> regra {r.prioridade}</span></>} classeBotao="underline" className="inline">
                      {ocultos("classificacao_regras")}
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="classificacao_id" value={r.classificacao_id} />
                      <input type="hidden" name="assunto_id" value={r.assunto_id ?? ""} />
                      <input type="hidden" name="tipo_id" value={r.tipo_id ?? ""} />
                      <input type="hidden" name="servico_id" value={r.servico_id ?? ""} />
                      <input type="hidden" name="prioridade" value={r.prioridade} />
                      {!r.ativo && <input type="hidden" name="ativo" value="on" />}
                    </Formulario>
                    <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> regra {r.prioridade}</span></>} classeBotao="ml-3 text-erro underline" className="inline">
                      {ocultos("classificacao_regras")}
                      <input type="hidden" name="id" value={r.id} />
                    </Formulario>
                  </td>
                </tr>
              );
            })}
            {regras.length === 0 && <tr><td colSpan={7} className="py-2 text-texto-suave">Nenhuma regra.</td></tr>}
          </tbody>
        </table>

        {plano.some((c) => c.ativo) && (
          <>
            <h3 className="mt-6 text-lg font-semibold">Nova regra</h3>
            <Formulario acao={salvarConfiguracao} botao="Incluir regra" className="mt-2 grid max-w-5xl items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_2fr_2fr_7rem]">
              {ocultos("classificacao_regras")}
              <input type="hidden" name="ativo" value="on" />
              <CampoSelecao id="regra-classificacao" name="classificacao_id" rotulo="Classificação" vazio="Escolha" opcoes={opcoesClassificacao(plano)} required />
              <CampoSelecao id="regra-assunto" name="assunto_id" rotulo="Assunto" vazio="Qualquer" opcoes={opcoesAssunto} />
              <CampoSelecao id="regra-tipo" name="tipo_id" rotulo="Tipo de documento" vazio="Qualquer" opcoes={opcoesTipo} />
              <CampoSelecao id="regra-servico" name="servico_id" rotulo="Serviço da Carta" vazio="Qualquer" opcoes={opcoesServico} />
              <Campo id="regra-prioridade" name="prioridade" rotulo="Prioridade" type="number" min={0} max={9999} defaultValue={100} required />
            </Formulario>
          </>
        )}
      </section>

      <section aria-labelledby="titulo-lote" className="mt-10">
        <h2 id="titulo-lote" className="text-xl font-semibold">Documentos registrados antes do plano</h2>
        {totalPendentes === 0 ? (
          <p className="mt-2 text-texto-suave">Nenhum documento sem classificação é alcançado pelas regras ativas.</p>
        ) : (
          <>
            <p className="mt-2">As regras ativas classificam {totalPendentes} documento(s) ainda sem classificação:</p>
            <ul className="mt-1 list-disc pl-6">
              {pendentes.map((p) => <li key={p.classificacao_id}>{p.rotulo}: {p.documentos}</li>)}
            </ul>
            <Formulario acao={classificarAnteriores} botao="Aplicar a classificação" className="mt-3 max-w-2xl space-y-3">
              <input type="hidden" name="orgao" value={slug} />
              <CampoTexto id="justificativa" rotulo="Justificativa do procedimento" required minLength={5} rows={2}
                ajuda="Fica no histórico de cada documento e na trilha de auditoria." />
            </Formulario>
          </>
        )}
        <p className="mt-3 text-sm"><Link href={`/${slug}/painel/busca`}>Buscar documentos por classificação</Link></p>
      </section>
    </>
  );
}
