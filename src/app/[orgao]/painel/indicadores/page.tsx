import type { Metadata } from "next";
import { Campo, CampoSelecao } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import {
  CRITERIOS, bytesLegiveis, capacidadeArmazenamentoGb, carregarIndicadores, carregarSatisfacao, horasLegiveis, lerFiltros, numero, type Indicadores,
} from "@/lib/indicadores";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao, carregarPessoas } from "@/lib/protocolo-dados";

export const metadata: Metadata = { title: "Indicadores e relatórios" };

function Cartao({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe?: string }) {
  return (
    <li className="rounded-lg border border-borda bg-fundo p-4">
      <span className="block text-3xl font-bold leading-none">{valor}</span>
      <span className="mt-1 block text-sm font-semibold">{rotulo}</span>
      {detalhe && <span className="mt-1 block text-xs text-texto-suave">{detalhe}</span>}
    </li>
  );
}

// Barras horizontais simples: cada linha mostra o valor por extenso; a barra é só reforço visual.
function Barras({ titulo, itens }: { titulo: string; itens: { rotulo: string; valor: number }[] }) {
  const maior = Math.max(1, ...itens.map((i) => i.valor));
  return (
    <ul className="mt-3 space-y-2" aria-label={titulo}>
      {itens.map((i) => (
        <li key={i.rotulo}>
          <span className="flex justify-between text-sm"><span>{i.rotulo}</span><span className="font-semibold">{numero(i.valor)}</span></span>
          <span className="mt-1 block h-2 rounded-full bg-fundo-suave" aria-hidden="true">
            <span className="block h-2 rounded-full bg-orgao" style={{ width: `${(i.valor / maior) * 100}%` }} />
          </span>
        </li>
      ))}
      {itens.length === 0 && <li className="text-sm text-texto-suave">Sem dados no período.</li>}
    </ul>
  );
}

// Painel consolidado de indicadores gerenciais (req. 175-181), com filtros, critérios de
// apuração e exportação em CSV, XLSX e PDF.
export default async function PainelIndicadores({ params, searchParams }: PageProps<"/[orgao]/painel/indicadores">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor", "auditor"]);
  const filtros = lerFiltros(await searchParams);
  const [config, assuntos, pessoas, { dados, erro }, sat] = await Promise.all([
    carregarConfiguracao(orgao.id), carregarAssuntos(orgao.id), carregarPessoas(orgao.id), carregarIndicadores(orgao.id, filtros),
    carregarSatisfacao(orgao.id, filtros),
  ]);
  const consulta = new URLSearchParams(Object.entries(filtros).filter(([, v]) => v)).toString();
  const base = `/${slug}/painel/indicadores/exportar?${consulta}`;
  const opcoesSetor = arvoreSetores(config.setores).map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const d = dados as Indicadores | null;
  const capacidade = capacidadeArmazenamentoGb();

  return (
    <>
      <h1 className="text-2xl font-bold">Indicadores e relatórios</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Visão consolidada do uso da plataforma e da tramitação. Os filtros valem para todos os quadros e para os arquivos
        exportados. Os critérios de apuração de cada indicador estão no fim da página.
      </p>

      <form method="get" className="mt-5 grid max-w-6xl items-end gap-3 rounded border border-borda bg-fundo p-4 sm:grid-cols-3 lg:grid-cols-6">
        <Campo id="de" rotulo="De" type="date" defaultValue={filtros.de} required />
        <Campo id="ate" rotulo="Até" type="date" defaultValue={filtros.ate} required />
        <CampoSelecao id="setor" rotulo="Setor" vazio="Todos" opcoes={opcoesSetor} defaultValue={filtros.setor} />
        <CampoSelecao id="tipo" rotulo="Módulo ou tipo" vazio="Todos" defaultValue={filtros.tipo}
          opcoes={config.tipos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})` }))} />
        <CampoSelecao id="assunto" rotulo="Assunto" vazio="Todos" defaultValue={filtros.assunto}
          opcoes={assuntos.map((a) => ({ valor: a.id, rotulo: a.pai_id ? `— ${a.nome}` : a.nome }))} />
        <CampoSelecao id="usuario" rotulo="Usuário responsável" vazio="Todos" defaultValue={filtros.usuario}
          opcoes={pessoas.map((p) => ({ valor: p.usuario_id, rotulo: p.nome }))} />
        <div className="flex flex-wrap gap-3 sm:col-span-3 lg:col-span-6">
          <button type="submit" className="botao-primario">Aplicar filtros</button>
          <a href={`${base}&formato=csv`} className="botao-secundario no-underline">Exportar CSV</a>
          <a href={`${base}&formato=xlsx`} className="botao-secundario no-underline">Exportar XLSX</a>
          <a href={`${base}&formato=pdf`} className="botao-secundario no-underline">Relatório em PDF</a>
        </div>
      </form>

      {erro && <p role="alert" className="mt-4 font-semibold text-erro">Não foi possível calcular: {erro}</p>}

      {d && (
        <>
          <section aria-labelledby="titulo-quant" className="mt-8">
            <h2 id="titulo-quant" className="text-xl font-semibold">Tramitação e produção documental</h2>
            <ul className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Cartao rotulo="Criados ou registrados" valor={numero(d.quantitativos.criados)}
                detalhe={`${numero(d.quantitativos.emitidos)} já emitidos · ${numero(d.quantitativos.criados_em_tramitacao)} em tramitação`} />
              <Cartao rotulo="Recebidos por tramitação" valor={numero(d.quantitativos.recebidos)} />
              <Cartao rotulo="Concluídos no período" valor={numero(d.quantitativos.concluidos)} />
              <Cartao rotulo="Em tramitação no fim do período" valor={numero(d.quantitativos.em_tramitacao)}
                detalhe={`${numero(d.quantitativos.vencidos)} com prazo vencido`} />
              <Cartao rotulo="Anexos incluídos" valor={numero(d.quantitativos.anexos)} />
            </ul>
          </section>

          <section aria-labelledby="titulo-desemp" className="mt-8">
            <h2 id="titulo-desemp" className="text-xl font-semibold">Desempenho</h2>
            <ul className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <Cartao rotulo="Tempo médio até a primeira leitura" valor={horasLegiveis(d.desempenho.primeira_leitura_horas)} />
              <Cartao rotulo="Tempo médio até a primeira movimentação" valor={horasLegiveis(d.desempenho.primeira_movimentacao_horas)} />
              <Cartao rotulo="Tempo médio de conclusão" valor={d.desempenho.conclusao_dias == null ? "—" : `${numero(d.desempenho.conclusao_dias, 1)} dias`} />
              <Cartao rotulo="Percentual concluído" valor={d.desempenho.percentual_concluidos == null ? "—" : `${numero(d.desempenho.percentual_concluidos, 1)}%`}
                detalhe="Dos registrados no período" />
            </ul>
          </section>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <section aria-labelledby="titulo-evol" className="rounded-lg border border-borda bg-fundo p-5">
              <h2 id="titulo-evol" className="text-lg font-semibold">Evolução mensal</h2>
              <table className="mt-3 w-full border-collapse text-left text-sm">
                <caption className="sr-only">Criados, concluídos e anexos por mês</caption>
                <thead><tr className="border-b border-borda"><th scope="col" className="py-1 pr-3">Mês</th><th scope="col" className="pr-3">Criados</th><th scope="col" className="pr-3">Concluídos</th><th scope="col">Anexos</th></tr></thead>
                <tbody>
                  {d.evolucao.map((m) => (
                    <tr key={m.mes} className="border-b border-borda">
                      <th scope="row" className="py-1 pr-3 font-normal">{m.mes.split("-").reverse().join("/")}</th>
                      <td className="pr-3">{numero(m.criados)}</td><td className="pr-3">{numero(m.concluidos)}</td><td>{numero(m.anexos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section aria-labelledby="titulo-tipo" className="rounded-lg border border-borda bg-fundo p-5">
              <h2 id="titulo-tipo" className="text-lg font-semibold">Criados por tipo de documento</h2>
              <Barras titulo="Criados por tipo de documento" itens={d.por_tipo.map((t) => ({ rotulo: t.tipo, valor: t.criados }))} />
              <h2 className="mt-6 text-lg font-semibold">Criados por assunto</h2>
              <Barras titulo="Criados por assunto" itens={d.por_assunto.slice(0, 10).map((t) => ({ rotulo: t.assunto, valor: t.criados }))} />
            </section>
          </div>

          <section aria-labelledby="titulo-setor" className="mt-8">
            <h2 id="titulo-setor" className="text-xl font-semibold">Comparação entre setores</h2>
            <p className="text-sm text-texto-suave">Gargalos: setores com mais documentos vencidos ou parados há mais de 7 dias aparecem destacados.</p>
            <div className="overflow-x-auto">
              <table className="mt-3 w-full border-collapse text-left text-sm">
                <caption className="sr-only">Indicadores por setor</caption>
                <thead>
                  <tr className="border-b border-borda">
                    <th scope="col" className="py-2 pr-3">Setor</th><th scope="col" className="pr-3">Em tramitação</th><th scope="col" className="pr-3">Vencidos</th>
                    <th scope="col" className="pr-3">Parados há mais de 7 dias</th><th scope="col" className="pr-3">Concluídos</th><th scope="col">Conclusão média</th>
                  </tr>
                </thead>
                <tbody>
                  {d.por_setor.map((s) => {
                    const gargalo = s.vencidos > 0 || s.parados_mais_7_dias > 0;
                    return (
                      <tr key={s.setor_id} className={`border-b border-borda ${gargalo ? "font-semibold" : ""}`}>
                        <th scope="row" className="py-2 pr-3 text-left">{s.setor} ({s.sigla}){gargalo && <span className="ml-2 rounded border border-erro px-1.5 text-xs text-erro">Atenção</span>}</th>
                        <td className="pr-3">{numero(s.em_tramitacao)}</td><td className={`pr-3 ${s.vencidos ? "text-erro" : ""}`}>{numero(s.vencidos)}</td>
                        <td className="pr-3">{numero(s.parados_mais_7_dias)}</td><td className="pr-3">{numero(s.concluidos)}</td>
                        <td>{s.conclusao_dias == null ? "—" : `${numero(s.conclusao_dias, 1)} dias`}</td>
                      </tr>
                    );
                  })}
                  {d.por_setor.length === 0 && <tr><td colSpan={6} className="py-2 text-texto-suave">Sem documentos nos setores no período.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <section aria-labelledby="titulo-assin" className="rounded-lg border border-borda bg-fundo p-5">
              <h2 id="titulo-assin" className="text-lg font-semibold">Assinatura eletrônica</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-texto-suave">Assinaturas realizadas</dt><dd className="text-2xl font-bold">{numero(d.assinaturas.realizadas)}</dd></div>
                <div><dt className="text-texto-suave">Pedidos enviados</dt><dd className="text-2xl font-bold">{numero(d.assinaturas.solicitadas)}</dd></div>
                <div><dt className="text-texto-suave">Pedidos pendentes</dt><dd className="text-2xl font-bold">{numero(d.assinaturas.pendentes)}</dd></div>
                <div><dt className="text-texto-suave">Tempo médio pedido até assinatura</dt><dd className="text-2xl font-bold">{horasLegiveis(d.assinaturas.tempo_medio_horas)}</dd></div>
              </dl>
            </section>
            <section aria-labelledby="titulo-estr" className="rounded-lg border border-borda bg-fundo p-5">
              <h2 id="titulo-estr" className="text-lg font-semibold">Usuários, estrutura e recursos</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-texto-suave">Servidores habilitados{filtros.setor ? " no setor" : ""}</dt><dd className="text-2xl font-bold">{numero(d.estrutura.servidores)}</dd></div>
                <div><dt className="text-texto-suave">Usuários externos cadastrados</dt><dd className="text-2xl font-bold">{numero(d.estrutura.externos)}</dd></div>
                <div><dt className="text-texto-suave">Setores ativos{filtros.setor ? " (setor e subsetores)" : ""}</dt><dd className="text-2xl font-bold">{numero(d.estrutura.setores)}</dd></div>
                <div>
                  <dt className="text-texto-suave">Armazenamento usado</dt>
                  <dd className="text-2xl font-bold">{bytesLegiveis(d.estrutura.armazenamento_bytes)}</dd>
                  <dd className="text-xs text-texto-suave">de {numero(capacidade)} GB contratados ({numero((d.estrutura.armazenamento_bytes / (capacidade * 1024 ** 3)) * 100, 1)}%)</dd>
                </div>
              </dl>
              <h3 className="mt-4 font-semibold">Acessos diários no período</h3>
              <table className="mt-2 w-full border-collapse text-left text-sm">
                <caption className="sr-only">Acessos por dia</caption>
                <thead><tr className="border-b border-borda"><th scope="col" className="py-1 pr-3">Dia</th><th scope="col" className="pr-3">Usuários</th><th scope="col">Entradas</th></tr></thead>
                <tbody>
                  {d.estrutura.acessos_por_dia.slice(-15).map((a) => (
                    <tr key={a.dia} className="border-b border-borda"><th scope="row" className="py-1 pr-3 font-normal">{a.dia.split("-").reverse().join("/")}</th><td className="pr-3">{a.usuarios}</td><td>{a.acessos}</td></tr>
                  ))}
                  {d.estrutura.acessos_por_dia.length === 0 && <tr><td colSpan={3} className="py-1 text-texto-suave">Nenhuma entrada registrada no período.</td></tr>}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-texto-suave">Mostra os últimos 15 dias do período; a exportação traz todos.</p>
            </section>
          </div>
          {sat && (
            <section aria-labelledby="titulo-satisf" className="mt-8 rounded-lg border border-borda bg-fundo p-5">
              <h2 id="titulo-satisf" className="text-lg font-semibold">Satisfação dos usuários externos</h2>
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-texto-suave">Avaliações recebidas</dt><dd className="text-2xl font-bold">{numero(sat.total)}</dd></div>
                <div><dt className="text-texto-suave">Nota média (1 a 5)</dt><dd className="text-2xl font-bold">{sat.media == null ? "—" : numero(sat.media, 2)}</dd></div>
                <div><dt className="text-texto-suave">Satisfeitos (notas 4 e 5)</dt><dd className="text-2xl font-bold">{sat.satisfeitos_percentual == null ? "—" : `${numero(sat.satisfeitos_percentual, 1)}%`}</dd></div>
              </dl>
              <div className="mt-4 grid gap-6 lg:grid-cols-3">
                <div>
                  <h3 className="font-semibold">Distribuição das notas</h3>
                  <Barras titulo="Distribuição das notas" itens={sat.distribuicao.map((x) => ({ rotulo: `Nota ${x.nota}`, valor: x.quantidade }))} />
                </div>
                <div>
                  <h3 className="font-semibold">Por assunto</h3>
                  <ul className="mt-3 space-y-1 text-sm">
                    {sat.por_assunto.map((x) => <li key={x.assunto}>{x.assunto}: <strong>{numero(x.media, 1)}</strong> ({x.quantidade})</li>)}
                    {!sat.por_assunto.length && <li className="text-texto-suave">Sem avaliações no período.</li>}
                  </ul>
                  <h3 className="mt-4 font-semibold">Por mês</h3>
                  <ul className="mt-2 space-y-1 text-sm">
                    {sat.por_mes.map((x) => <li key={x.mes}>{x.mes.split("-").reverse().join("/")}: <strong>{numero(x.media, 1)}</strong> ({x.quantidade})</li>)}
                  </ul>
                </div>
                <div>
                  <h3 className="font-semibold">Por setor responsável</h3>
                  <ul className="mt-3 space-y-1 text-sm">
                    {sat.por_setor.map((x) => <li key={x.setor}>{x.setor}: <strong>{numero(x.media, 1)}</strong> ({x.quantidade})</li>)}
                  </ul>
                </div>
              </div>
              {sat.comentarios.length > 0 && (
                <>
                  <h3 className="mt-5 font-semibold">Comentários recentes</h3>
                  <ul className="mt-2 space-y-2 text-sm">
                    {sat.comentarios.map((c) => (
                      <li key={c.documento_id} className="border-l-2 border-orgao pl-3">
                        <a href={`/${slug}/painel/documentos/${c.documento_id}`}>{c.protocolo}</a> · nota {c.nota}
                        <span className="block text-texto-suave">“{c.comentario}”</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </>
      )}

      <section aria-labelledby="titulo-criterios" className="mt-10 max-w-4xl">
        <h2 id="titulo-criterios" className="text-xl font-semibold">Definições e critérios de apuração</h2>
        <dl className="mt-3 space-y-2 text-sm">
          {CRITERIOS.map((c) => (
            <div key={c.nome}><dt className="inline font-semibold">{c.nome}: </dt><dd className="inline">{c.criterio}</dd></div>
          ))}
        </dl>
      </section>
    </>
  );
}
