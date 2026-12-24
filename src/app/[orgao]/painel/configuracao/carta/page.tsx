import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { ROTULO_FORMA, rotuloPrazo } from "@/lib/central";
import { carregarCarta } from "@/lib/central-dados";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { excluirConfiguracao, salvarConfiguracao } from "../actions";
import { carregarCartaPadrao, configurarEsic, salvarCentral } from "./actions";

export const metadata: Metadata = { title: "Carta de Serviços e Central" };

const ICONES = ["documento", "protocolo", "relogio", "usuarios", "informacao", "predio", "ouvidoria", "transparencia", "email", "telefone", "local", "estrela", "alerta"];
const SITUACAO = { ativo: "Ativo", suspenso: "Suspenso", inativo: "Inativo" } as const;

export default async function ConfigCarta({ params }: PageProps<"/[orgao]/painel/configuracao/carta">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const [config, carta] = await Promise.all([carregarConfiguracao(orgao.id), carregarCarta(orgao.id)]);
  const opcoesSetor = arvoreSetores(config.setores.filter((s) => s.ativo))
    .map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const nomeCategoria = new Map(carta.categorias.map((c) => [c.id, c.nome]));
  const nomeSetor = new Map(config.setores.map((s) => [s.id, s.sigla]));
  const oculto = (tabela: string) => <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="tabela" value={tabela} /></>;
  const base = `/${slug}/painel/configuracao/carta`;

  return (
    <>
      <h1 className="text-2xl font-bold">Carta de Serviços e Central de Atendimento</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Os serviços cadastrados aqui aparecem na <Link href={`/${slug}/carta-de-servicos`}>Carta de Serviços</Link> pública e
        na <Link href={`/${slug}/central`}>Central de Atendimento</Link>. Serviço digital ou híbrido gera um protocolo do tipo
        escolhido, encaminhado ao setor do serviço, ao setor do assunto ou ao setor de distribuição.
      </p>

      <section aria-labelledby="t-central" className="mt-6 rounded border border-borda p-4">
        <h2 id="t-central" className="text-lg font-semibold">Recebimento dos protocolos externos</h2>
        <Formulario acao={salvarCentral} botao="Salvar" className="mt-3 grid max-w-3xl items-end gap-4 sm:grid-cols-[2fr_1fr_auto]">
          <input type="hidden" name="orgao" value={slug} />
          <CampoSelecao id="setor_distribuicao_id" rotulo="Setor central de distribuição" vazio="Nenhum (fica sem setor)" opcoes={opcoesSetor}
            defaultValue={orgao.setor_distribuicao_id ?? ""} ajuda="Recebe os pedidos cujo serviço e assunto não têm setor." />
          <Campo id="central_limite_hora" rotulo="Limite por pessoa por hora" type="number" min={1} max={200}
            defaultValue={orgao.central_limite_hora ?? 10} ajuda="Proteção contra envio abusivo." />
        </Formulario>
      </section>

      {!carta.servicos.some((s) => s.tipo_id && s.tipo_id === orgao.tipo_esic_id) && (
        <section aria-labelledby="t-esic" className="mt-6 rounded border border-borda p-4">
          <h2 id="t-esic" className="text-lg font-semibold">e-SIC (Lei de Acesso à Informação)</h2>
          <p className="mt-1 text-sm text-texto-suave">Cria o serviço de pedido de acesso à informação, o fluxo da LAI e o prazo de 20 dias corridos, prorrogáveis por mais 10.</p>
          <Formulario acao={configurarEsic} botao="Configurar e-SIC" classeBotao="botao-primario" className="mt-3">
            <input type="hidden" name="orgao" value={slug} />
          </Formulario>
        </section>
      )}

      <section aria-labelledby="t-servicos" className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="t-servicos" className="text-xl font-semibold">Serviços ({carta.servicos.length})</h2>
          <Link href={`${base}/novo`} className="botao-primario no-underline">Novo serviço</Link>
        </div>
        {carta.servicos.length ? (
          <table className="mt-3 w-full border-collapse text-left text-sm">
            <caption className="sr-only">Serviços da Carta</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Serviço</th>
                <th scope="col" className="pr-3">Categoria</th>
                <th scope="col" className="pr-3">Forma</th>
                <th scope="col" className="pr-3">Setor</th>
                <th scope="col" className="pr-3">Prazo</th>
                <th scope="col">Situação</th>
              </tr>
            </thead>
            <tbody>
              {carta.servicos.map((s) => (
                <tr key={s.id} className="border-b border-borda">
                  <td className="py-2 pr-3"><Link href={`${base}/${s.id}`}>{s.nome}</Link>{s.publico_alvo === "servidores" && <span className="block text-xs text-texto-suave">Só servidores</span>}</td>
                  <td className="pr-3">{(s.categoria_id && nomeCategoria.get(s.categoria_id)) || "—"}</td>
                  <td className="pr-3">{ROTULO_FORMA[s.forma]}</td>
                  <td className="pr-3">{(s.setor_id && nomeSetor.get(s.setor_id)) || "—"}</td>
                  <td className="pr-3">{rotuloPrazo(s.prazo_dias, s.prazo_uteis)}</td>
                  <td className={s.situacao === "ativo" ? "" : "font-semibold text-erro"}>{SITUACAO[s.situacao]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-3 text-texto-suave">Nenhum serviço cadastrado.</p>}
      </section>

      <section aria-labelledby="t-categorias" className="mt-10">
        <h2 id="t-categorias" className="text-xl font-semibold">Categorias</h2>
        {!carta.categorias.length && (
          <Formulario acao={carregarCartaPadrao} botao="Carregar categorias e públicos de um RPPS" classeBotao="botao-primario" className="mt-3">
            <input type="hidden" name="orgao" value={slug} />
          </Formulario>
        )}
        <ul className="mt-3 space-y-3">
          {carta.categorias.map((c) => (
            <li key={c.id} className="rounded border border-borda p-3">
              <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> {c.nome}</span></>}
                className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_1fr_6rem_auto_auto]">
                {oculto("carta_categorias")}
                <input type="hidden" name="id" value={c.id} />
                <Campo id={`cat-nome-${c.id}`} name="nome" rotulo="Categoria" defaultValue={c.nome} required />
                <Campo id={`cat-desc-${c.id}`} name="descricao" rotulo="Descrição" defaultValue={c.descricao ?? ""} />
                <CampoSelecao id={`cat-icone-${c.id}`} name="icone" rotulo="Ícone" opcoes={ICONES.map((i) => ({ valor: i, rotulo: i }))} defaultValue={c.icone} />
                <Campo id={`cat-ordem-${c.id}`} name="ordem" rotulo="Ordem" type="number" defaultValue={c.ordem} />
                <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="ativo" defaultChecked={c.ativo} /> Ativa</label>
              </Formulario>
              <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> categoria {c.nome}</span></>} classeBotao="text-erro underline" className="mt-1">
                {oculto("carta_categorias")}
                <input type="hidden" name="id" value={c.id} />
              </Formulario>
            </li>
          ))}
        </ul>
        <Formulario acao={salvarConfiguracao} botao="Incluir categoria" className="mt-4 grid max-w-3xl items-end gap-3 sm:grid-cols-[2fr_1fr_6rem_auto]">
          {oculto("carta_categorias")}
          <input type="hidden" name="ativo" value="on" />
          <Campo id="cat-nova" name="nome" rotulo="Nova categoria" required />
          <CampoSelecao id="cat-nova-icone" name="icone" rotulo="Ícone" opcoes={ICONES.map((i) => ({ valor: i, rotulo: i }))} />
          <Campo id="cat-nova-ordem" name="ordem" rotulo="Ordem" type="number" defaultValue={carta.categorias.length + 1} />
        </Formulario>
      </section>

      <section aria-labelledby="t-publicos" className="mt-10">
        <h2 id="t-publicos" className="text-xl font-semibold">Perfis de usuários destinatários</h2>
        <p className="text-texto-suave">Por exemplo: servidores ativos, aposentados, pensionistas e demais interessados.</p>
        <ul className="mt-3 space-y-2">
          {carta.publicos.map((p) => (
            <li key={p.id} className="flex flex-wrap items-end gap-3 rounded border border-borda p-3">
              <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> {p.nome}</span></>}
                className="grid flex-1 items-end gap-3 sm:grid-cols-[2fr_6rem_auto_auto]">
                {oculto("carta_publicos")}
                <input type="hidden" name="id" value={p.id} />
                <Campo id={`pub-${p.id}`} name="nome" rotulo="Perfil" defaultValue={p.nome} required />
                <Campo id={`pub-ordem-${p.id}`} name="ordem" rotulo="Ordem" type="number" defaultValue={p.ordem} />
                <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="ativo" defaultChecked={p.ativo} /> Ativo</label>
              </Formulario>
              <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> perfil {p.nome}</span></>} classeBotao="text-erro underline pb-2" className="">
                {oculto("carta_publicos")}
                <input type="hidden" name="id" value={p.id} />
              </Formulario>
            </li>
          ))}
        </ul>
        <Formulario acao={salvarConfiguracao} botao="Incluir perfil" className="mt-4 grid max-w-xl items-end gap-3 sm:grid-cols-[2fr_6rem_auto]">
          {oculto("carta_publicos")}
          <input type="hidden" name="ativo" value="on" />
          <Campo id="pub-novo" name="nome" rotulo="Novo perfil" required />
          <Campo id="pub-novo-ordem" name="ordem" rotulo="Ordem" type="number" defaultValue={carta.publicos.length + 1} />
        </Formulario>
      </section>
    </>
  );
}
