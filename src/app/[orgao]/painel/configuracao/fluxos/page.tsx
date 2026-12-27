import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { rotuloNatureza, rotuloSentido, type Etapa, type NaturezaEtapa, type SentidoResultado } from "@/lib/protocolo";
import { carregarConfiguracao, carregarResultados } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { excluirConfiguracao, salvarConfiguracao } from "../actions";

export const metadata: Metadata = { title: "Fluxos e etapas" };

const NATUREZAS = (Object.entries(rotuloNatureza) as [NaturezaEtapa, string][])
  .map(([valor, rotulo]) => ({ valor, rotulo }));
const SENTIDOS = (Object.entries(rotuloSentido) as [SentidoResultado, string][])
  .map(([valor, rotulo]) => ({ valor, rotulo }));

type Opcao = { valor: string; rotulo: string };

// Lista de caixas de seleção para um campo com vários ids (setores, etapas).
function Marcar({ nome, legenda, ajuda, opcoes, marcados, prefixo }: {
  nome: string; legenda: string; ajuda: string; opcoes: Opcao[]; marcados: string[]; prefixo: string;
}) {
  return (
    <fieldset className="col-span-full">
      <legend className="font-medium">{legenda}</legend>
      <p className="text-sm text-texto-suave">{ajuda}</p>
      {opcoes.length === 0
        ? <p className="text-sm text-texto-suave">Nenhuma opção disponível.</p>
        : (
          <div className="mt-1 grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
            {opcoes.map((o) => (
              <label key={o.valor} className="flex items-center gap-2" htmlFor={`${prefixo}-${o.valor}`}>
                <input type="checkbox" id={`${prefixo}-${o.valor}`} name={nome} value={o.valor} defaultChecked={marcados.includes(o.valor)} />
                {o.rotulo}
              </label>
            ))}
          </div>
        )}
    </fieldset>
  );
}

function CamposEtapa({ prefixo, etapa, outras, opcoesSetor, opcoesModelo, sequencial, ordem }: {
  prefixo: string; etapa?: Etapa; outras: Etapa[]; opcoesSetor: Opcao[]; opcoesModelo: Opcao[]; sequencial: boolean; ordem?: number;
}) {
  return (
    <>
      <Campo id={`${prefixo}-ordem`} name="ordem" rotulo="Ordem" type="number" min={0} defaultValue={etapa?.ordem ?? ordem} />
      <Campo id={`${prefixo}-nome`} name="nome" rotulo="Status" defaultValue={etapa?.nome} placeholder="Ex.: Jurídico" required />
      <CampoSelecao id={`${prefixo}-setor`} name="setor_id" rotulo="Setor responsável" opcoes={opcoesSetor} vazio="Nenhum" defaultValue={etapa?.setor_id ?? ""} />
      <CampoSelecao id={`${prefixo}-natureza`} name="natureza" rotulo="Natureza" opcoes={NATUREZAS} defaultValue={etapa?.natureza ?? "andamento"} />
      <Campo id={`${prefixo}-prazo`} name="prazo_dias" rotulo="Prazo da etapa (dias)" type="number" min={1} defaultValue={etapa?.prazo_dias ?? ""}
        ajuda="Conta a partir da chegada na etapa." />
      <CampoSelecao id={`${prefixo}-modelo`} name="modelo_id" rotulo="Modelo de despacho" opcoes={opcoesModelo} vazio="Nenhum" defaultValue={etapa?.modelo_id ?? ""}
        ajuda="Preenche o despacho de quem envia para esta etapa." />
      <div className="flex flex-col gap-1 sm:col-span-2">
        <label className="flex items-center gap-2"><input type="checkbox" name="prazo_uteis" defaultChecked={etapa?.prazo_uteis ?? true} /> Prazo em dias úteis</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="obrigatoria" defaultChecked={etapa?.obrigatoria} /> Etapa obrigatória (não pode ser pulada{sequencial ? "" : " quando o fluxo é sequencial"})</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="escolher_setor" defaultChecked={etapa?.escolher_setor} /> Quem envia escolhe o setor de destino</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="pede_resultado" defaultChecked={etapa?.pede_resultado} /> Pede o resultado do processo (deferido, indeferido...)</label>
      </div>
      <details className="col-span-full">
        <summary className="cursor-pointer">
          Setores e retornos: {etapa?.setores_recebem?.length ?? 0} recebem junto, {etapa?.setores_avancam?.length ?? 0} podem avançar, {etapa?.retornos?.length ?? 0} retorno(s)
        </summary>
        <div className="mt-2 grid gap-3">
          <Marcar nome="setores_recebem" prefixo={`${prefixo}-rec`} opcoes={opcoesSetor} marcados={etapa?.setores_recebem ?? []}
            legenda="Setores que também recebem o documento nesta etapa" ajuda="Recebem para ciência ou atuação, junto com o setor responsável." />
          <Marcar nome="setores_avancam" prefixo={`${prefixo}-av`} opcoes={opcoesSetor} marcados={etapa?.setores_avancam ?? []}
            legenda="Setores que podem avançar esta etapa" ajuda="Além do setor onde o documento está. Vazio: só quem está com o documento." />
          {sequencial && (
            <Marcar nome="retornos" prefixo={`${prefixo}-ret`} opcoes={outras.map((o) => ({ valor: o.id, rotulo: `${o.ordem}. ${o.nome}` }))} marcados={etapa?.retornos ?? []}
              legenda="Etapas anteriores para as quais pode voltar" ajuda="No fluxo sequencial, voltar só é possível para as etapas marcadas." />
          )}
        </div>
      </details>
    </>
  );
}

export default async function Fluxos({ params }: PageProps<"/[orgao]/painel/configuracao/fluxos">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const [{ fluxos, etapas, setores }, resultados, { data: modelos }] = await Promise.all([
    carregarConfiguracao(orgao.id),
    carregarResultados(orgao.id),
    supabase.from("modelos_documento").select("id, nome").eq("orgao_id", orgao.id).eq("ativo", true).order("nome"),
  ]);
  const opcoesSetor = setores.filter((s) => s.ativo).map((s) => ({ valor: s.id, rotulo: `${s.nome} (${s.sigla})` }));
  const opcoesModelo = (modelos ?? []).map((m) => ({ valor: m.id as string, rotulo: m.nome as string }));

  const ocultos = (tabela: string, id?: string) => (
    <>
      <input type="hidden" name="orgao" value={slug} />
      <input type="hidden" name="tabela" value={tabela} />
      {id && <input type="hidden" name="id" value={id} />}
    </>
  );
  const grade = "grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4";

  return (
    <>
      <h1 className="text-2xl font-bold">Fluxos e etapas</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        O documento começa na etapa de menor ordem. O fluxo vem do assunto, quando ele tem um, ou do tipo de documento.
        No fluxo sequencial, etapas obrigatórias não podem ser puladas e só se volta para as etapas previstas.
        Etapas de conclusão publicam o documento e só gestores ou administradores podem enviá-lo para elas.
      </p>

      {fluxos.map((f) => {
        const doFluxo = etapas.filter((e) => e.fluxo_id === f.id);
        return (
          <section key={f.id} aria-labelledby={`fluxo-${f.id}`} className="mt-8 rounded border border-borda p-5">
            <h2 id={`fluxo-${f.id}`} className="text-xl font-semibold">Fluxo {f.nome}{f.sequencial ? " (sequencial)" : ""}</h2>
            <Formulario acao={salvarConfiguracao} botao="Salvar fluxo" className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_2fr_auto_auto]">
              {ocultos("fluxos", f.id)}
              <Campo id={`fluxo-nome-${f.id}`} name="nome" rotulo="Nome do fluxo" defaultValue={f.nome} required />
              <Campo id={`fluxo-descricao-${f.id}`} name="descricao" rotulo="Descrição" defaultValue={f.descricao ?? ""} />
              <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="sequencial" defaultChecked={f.sequencial} /> Sequencial</label>
            </Formulario>

            <h3 className="mt-6 font-semibold">Etapas</h3>
            <ol className="mt-2 space-y-3">
              {doFluxo.map((e) => (
                <li key={e.id} className="rounded bg-fundo-suave p-3">
                  <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> etapa {e.nome}</span></>} className={grade}>
                    {ocultos("etapas", e.id)}
                    <input type="hidden" name="fluxo_id" value={f.id} />
                    <CamposEtapa prefixo={`et-${e.id}`} etapa={e} outras={doFluxo.filter((o) => o.id !== e.id && o.ordem <= e.ordem)}
                      opcoesSetor={opcoesSetor} opcoesModelo={opcoesModelo} sequencial={!!f.sequencial} />
                  </Formulario>
                  <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> etapa {e.nome}</span></>} classeBotao="text-erro underline" className="mt-2 flex items-center gap-3">
                    {ocultos("etapas", e.id)}
                  </Formulario>
                </li>
              ))}
            </ol>

            <h3 className="mt-6 font-semibold">Nova etapa em {f.nome}</h3>
            <Formulario acao={salvarConfiguracao} botao="Incluir etapa" className={`mt-2 ${grade}`}>
              {ocultos("etapas")}
              <input type="hidden" name="fluxo_id" value={f.id} />
              <CamposEtapa prefixo={`nova-${f.id}`} outras={doFluxo} opcoesSetor={opcoesSetor} opcoesModelo={opcoesModelo}
                sequencial={!!f.sequencial} ordem={doFluxo.length + 1} />
            </Formulario>

            <Formulario acao={excluirConfiguracao} botao={<>Excluir fluxo<span className="sr-only"> {f.nome}</span></>} classeBotao="text-erro underline" className="mt-6 flex items-center gap-3">
              {ocultos("fluxos", f.id)}
            </Formulario>
          </section>
        );
      })}

      <h2 className="mt-10 text-xl font-semibold">Novo fluxo</h2>
      <Formulario acao={salvarConfiguracao} botao="Incluir fluxo" className="mt-3 max-w-xl space-y-4">
        {ocultos("fluxos")}
        <Campo id="nome" rotulo="Nome" placeholder="Ex.: Licitações" required />
        <Campo id="descricao" rotulo="Descrição" />
        <label className="flex items-center gap-2"><input type="checkbox" name="sequencial" /> Sequencial (não pula etapas obrigatórias)</label>
      </Formulario>

      <section aria-labelledby="resultados" className="mt-12">
        <h2 id="resultados" className="text-xl font-semibold">Resultados do processo</h2>
        <p className="mt-1 max-w-3xl text-texto-suave">
          Situações finais, como deferido, indeferido, aprovado ou cancelado. São pedidas nas etapas marcadas e aparecem no documento e nos relatórios.
        </p>
        <ul className="mt-4 space-y-2">
          {resultados.map((r) => (
            <li key={r.id} className="flex flex-wrap items-end gap-3 rounded border border-borda p-3">
              <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> resultado {r.nome}</span></>}
                className="grid flex-1 items-end gap-3 sm:grid-cols-[2fr_2fr_5rem_auto_auto]">
                {ocultos("resultados_processo", r.id)}
                <Campo id={`res-nome-${r.id}`} name="nome" rotulo="Resultado" defaultValue={r.nome} required />
                <CampoSelecao id={`res-sentido-${r.id}`} name="sentido" rotulo="Sentido" opcoes={SENTIDOS} defaultValue={r.sentido} />
                <Campo id={`res-ordem-${r.id}`} name="ordem" rotulo="Ordem" type="number" defaultValue={r.ordem} />
                <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="ativo" defaultChecked={r.ativo} /> Ativo</label>
              </Formulario>
              <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> resultado {r.nome}</span></>} classeBotao="text-erro underline pb-2" className="">
                {ocultos("resultados_processo", r.id)}
              </Formulario>
            </li>
          ))}
          {resultados.length === 0 && <li className="text-texto-suave">Nenhum resultado cadastrado.</li>}
        </ul>
        <Formulario acao={salvarConfiguracao} botao="Incluir resultado" className="mt-3 grid max-w-3xl items-end gap-3 sm:grid-cols-[2fr_2fr_auto]">
          {ocultos("resultados_processo")}
          <input type="hidden" name="ativo" value="on" />
          <input type="hidden" name="ordem" value={resultados.length + 1} />
          <Campo id="res-novo" name="nome" rotulo="Novo resultado" placeholder="Ex.: Deferido" required />
          <CampoSelecao id="res-novo-sentido" name="sentido" rotulo="Sentido" opcoes={SENTIDOS} defaultValue="favoravel" />
        </Formulario>
      </section>
    </>
  );
}
