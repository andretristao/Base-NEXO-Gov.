import type { Metadata } from "next";
import Link from "next/link";
import { exigirOrgao } from "@/lib/dal";
import { agrupar, carregarEsic, lerFiltroEsic, nomeMes } from "@/lib/esic";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "e-SIC: acesso à informação" };

function Tabela({ titulo, linhas, rotulo }: { titulo: string; rotulo: string; linhas: ReturnType<typeof agrupar> }) {
  return (
    <table className="mt-3 w-full border-collapse text-left text-sm">
      <caption className="text-left font-semibold">{titulo}</caption>
      <thead>
        <tr className="border-b border-borda">
          <th scope="col" className="py-2 pr-3">{rotulo}</th>
          <th scope="col" className="pr-3 text-right">Pedidos</th>
          <th scope="col" className="pr-3 text-right">No prazo</th>
          <th scope="col" className="pr-3 text-right">Fora do prazo</th>
          <th scope="col" className="pr-3 text-right">Prorrogados</th>
          <th scope="col" className="text-right">Média de dias</th>
        </tr>
      </thead>
      <tbody>
        {linhas.map((l) => (
          <tr key={l.nome} className="border-b border-borda">
            <th scope="row" className="py-2 pr-3 font-normal">{rotulo === "Mês" ? nomeMes(l.nome) : l.nome}</th>
            <td className="pr-3 text-right tabular-nums">{l.total}</td>
            <td className="pr-3 text-right tabular-nums">{l.noPrazo}</td>
            <td className="pr-3 text-right tabular-nums">{l.foraPrazo}</td>
            <td className="pr-3 text-right tabular-nums">{l.prorrogados}</td>
            <td className="text-right tabular-nums">{l.media === null ? "—" : l.media.toFixed(1).replace(".", ",")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// e-SIC (req. 088-092): como pedir e estatísticas públicas dos pedidos, sem dados pessoais.
export default async function Esic({ params, searchParams }: PageProps<"/[orgao]/e-sic">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const busca = await searchParams;
  const filtro = lerFiltroEsic(busca);
  const { linhas, opcoes } = await carregarEsic(orgao.id, filtro);
  const supabase = await createClient();
  const { data: servico } = orgao.tipo_esic_id
    ? await supabase.from("servicos").select("id").eq("orgao_id", orgao.id).eq("tipo_id", orgao.tipo_esic_id).neq("situacao", "inativo").limit(1).maybeSingle()
    : { data: null };
  const total = linhas.reduce((s, l) => s + l.total, 0);
  const respondidos = linhas.reduce((s, l) => s + l.respondidos_no_prazo + l.respondidos_fora_prazo, 0);
  const noPrazo = linhas.reduce((s, l) => s + l.respondidos_no_prazo, 0);
  const qs = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v) as [string, string][]).toString();
  const campo = "mt-1 block rounded border border-borda bg-fundo px-3 py-2";

  return (
    <>
      <h1 className="text-2xl font-bold">e-SIC: Serviço de Informação ao Cidadão</h1>
      <p className="mt-2 max-w-3xl">
        Qualquer pessoa pode pedir informações públicas ao {orgao.nome}, sem precisar dizer o motivo (Lei nº 12.527/2011).
        A resposta vem em até 20 dias, prorrogáveis por mais 10 com justificativa. O pedido também pode ser feito no
        atendimento presencial, por telefone ou por carta.
      </p>
      <p className="mt-4 flex flex-wrap gap-4">
        {servico
          ? <Link href={`/${slug}/central/servicos/${servico.id}`} className="botao-primario no-underline">Fazer um pedido de informação</Link>
          : <span className="text-texto-suave">O pedido pela internet ainda não foi configurado.</span>}
        <Link href={`/${slug}/central/protocolos`}>Acompanhar meus pedidos</Link>
        <Link href={`/${slug}/protocolo`}>Consultar pelo número</Link>
      </p>

      <section aria-labelledby="t-estat" className="mt-10">
        <h2 id="t-estat" className="text-xl font-semibold">Estatísticas dos pedidos</h2>
        <form aria-label="Filtrar estatísticas" className="mt-3 flex flex-wrap items-end gap-4">
          <div><label htmlFor="de" className="block font-semibold">De</label><input id="de" name="de" type="date" defaultValue={filtro.de} className={campo} /></div>
          <div><label htmlFor="ate" className="block font-semibold">Até</label><input id="ate" name="ate" type="date" defaultValue={filtro.ate} className={campo} /></div>
          {([["assunto", "Assunto", opcoes.assuntos], ["setor", "Setor", opcoes.setores], ["situacao", "Situação", opcoes.situacoes]] as const).map(([nome, rotulo, lista]) => (
            <div key={nome}>
              <label htmlFor={nome} className="block font-semibold">{rotulo}</label>
              <select id={nome} name={nome} defaultValue={filtro[nome] ?? ""} className={campo}>
                <option value="">Todos</option>
                {lista.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          ))}
          <button type="submit" className="botao-primario">Filtrar</button>
          <a href={`/${slug}/e-sic/csv${qs ? `?${qs}` : ""}`} download>Baixar CSV</a>
        </form>

        <dl className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded border border-borda p-4"><dt className="text-sm text-texto-suave">Pedidos recebidos</dt><dd className="text-3xl font-bold tabular-nums">{total}</dd></div>
          <div className="rounded border border-borda p-4"><dt className="text-sm text-texto-suave">Respondidos</dt><dd className="text-3xl font-bold tabular-nums">{respondidos}</dd></div>
          <div className="rounded border border-borda p-4"><dt className="text-sm text-texto-suave">Respondidos no prazo</dt>
            <dd className="text-3xl font-bold tabular-nums">{respondidos ? `${Math.round((noPrazo / respondidos) * 100)}%` : "—"}</dd></div>
        </dl>

        {total ? (
          <div className="mt-6 grid gap-8 lg:grid-cols-2">
            <Tabela titulo="Por situação" rotulo="Situação" linhas={agrupar(linhas, "situacao")} />
            <Tabela titulo="Por assunto" rotulo="Assunto" linhas={agrupar(linhas, "assunto")} />
            <Tabela titulo="Por setor responsável" rotulo="Setor" linhas={agrupar(linhas, "setor")} />
            <Tabela titulo="Por mês" rotulo="Mês" linhas={agrupar(linhas, "mes")} />
          </div>
        ) : <p className="mt-6 text-texto-suave">Nenhum pedido no período escolhido.</p>}
        <p className="mt-4 text-sm text-texto-suave">Os números não trazem nomes, documentos nem o conteúdo dos pedidos (LGPD).</p>
      </section>
    </>
  );
}
