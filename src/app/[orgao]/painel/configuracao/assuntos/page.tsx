import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarFormularios } from "@/lib/formularios-dados";
import { carregarAssuntos, carregarConfiguracao, carregarExigencias } from "@/lib/protocolo-dados";
import { excluirConfiguracao, salvarConfiguracao } from "../actions";

export const metadata: Metadata = { title: "Assuntos" };

export default async function Assuntos({ params }: PageProps<"/[orgao]/painel/configuracao/assuntos">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const [config, assuntos, exigencias, formularios] = await Promise.all([carregarConfiguracao(orgao.id), carregarAssuntos(orgao.id), carregarExigencias(orgao.id), carregarFormularios(orgao.id)]);
  const opcoesFormulario = formularios.map((f) => ({ valor: f.id, rotulo: f.ativo ? f.nome : `${f.nome} (inativo)` }));
  const opcoesSetor = arvoreSetores(config.setores.filter((s) => s.ativo))
    .map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const opcoesFluxo = config.fluxos.map((f) => ({ valor: f.id, rotulo: f.nome }));
  const setoresAtivos = arvoreSetores(config.setores.filter((s) => s.ativo));
  const arvore = arvoreSetores(assuntos);
  const fluxoEAbertura = (prefixo: string, fluxo?: string | null, abertura?: string[] | null) => (
    <>
      <CampoSelecao id={`${prefixo}fluxo`} name="fluxo_id" rotulo="Fluxo próprio" vazio="O do tipo de documento" opcoes={opcoesFluxo} defaultValue={fluxo ?? ""}
        ajuda="Com fluxo próprio, o processo começa no setor responsável do assunto." />
      <details className="col-span-full">
        <summary className="cursor-pointer">Setores que podem abrir: {abertura?.length ? `${abertura.length} setor(es)` : "todos"}</summary>
        <fieldset className="mt-2">
          <legend className="text-sm text-texto-suave">Sem nenhum marcado, qualquer setor abre. A administração sempre abre, e a Central segue a Carta de Serviços.</legend>
          <div className="mt-1 grid gap-1 sm:grid-cols-2 lg:grid-cols-4">
            {setoresAtivos.map((s) => (
              <label key={s.id} className="flex items-center gap-2">
                <input type="checkbox" name="setores_abertura" value={s.id} defaultChecked={abertura?.includes(s.id)} /> {s.nome} ({s.sigla})
              </label>
            ))}
          </div>
        </fieldset>
      </details>
    </>
  );
  // até três níveis: assunto principal > grupo > assunto
  const opcoesPai = (excluir?: string) => arvore.filter((a) => a.id !== excluir && a.nivel < 2).map((a) => ({ valor: a.id, rotulo: `${"— ".repeat(a.nivel)}${a.nome}` }));
  const ocultos = (tabela = "assuntos") => <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="tabela" value={tabela} /></>;

  return (
    <>
      <h1 className="text-2xl font-bold">Assuntos</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Lista hierárquica para classificar documentos e protocolos. O setor responsável recebe automaticamente os protocolos
        do assunto; sem setor, eles vão ao setor central de distribuição. O prazo gera o vencimento no documento, e os
        documentos exigidos aparecem para o requerente na Central de Atendimento.
      </p>

      <ul className="mt-6 space-y-3">
        {arvore.map((a) => {
          const exig = exigencias.filter((e) => e.assunto_id === a.id);
          return (
            <li key={a.id} className="rounded border border-borda p-4" style={{ marginLeft: `${a.nivel * 1.5}rem` }}>
              <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> {a.nome}</span></>}
                className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_2fr_2fr_2fr_6rem_auto_auto_auto]">
                {ocultos()}
                <input type="hidden" name="id" value={a.id} />
                <Campo id={`nome-${a.id}`} name="nome" rotulo="Assunto" defaultValue={a.nome} required />
                <CampoSelecao id={`pai-${a.id}`} name="pai_id" rotulo="Agrupado em" vazio="Assunto principal" opcoes={opcoesPai(a.id)} defaultValue={a.pai_id ?? ""} />
                <CampoSelecao id={`setor-${a.id}`} name="setor_id" rotulo="Setor responsável" vazio="Não definido" opcoes={opcoesSetor} defaultValue={a.setor_id ?? ""} />
                <CampoSelecao id={`form-${a.id}`} name="formulario_id" rotulo="Formulário" vazio="Nenhum" opcoes={opcoesFormulario} defaultValue={a.formulario_id ?? ""} />
                <Campo id={`prazo-${a.id}`} name="prazo_dias" rotulo="Prazo (dias)" type="number" min={1} defaultValue={a.prazo_dias ?? ""} />
                <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="prazo_uteis" defaultChecked={a.prazo_uteis} /> Dias úteis</label>
                <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="ativo" defaultChecked={a.ativo} /> Ativo</label>
                <input type="hidden" name="descricao" value={a.descricao ?? ""} />
                {fluxoEAbertura(`${a.id}-`, a.fluxo_id, a.setores_abertura)}
              </Formulario>

              <details className="mt-3">
                <summary className="cursor-pointer font-semibold">Documentos exigidos ({exig.length})</summary>
                <ul className="mt-2 space-y-2">
                  {exig.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-end gap-3 rounded border border-borda p-2">
                      <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> documento {e.nome}</span></>}
                        className="grid flex-1 items-end gap-3 sm:grid-cols-[2fr_2fr_1fr_5rem_auto_auto]">
                        {ocultos("assunto_anexos")}
                        <input type="hidden" name="id" value={e.id} />
                        <input type="hidden" name="assunto_id" value={a.id} />
                        <Campo id={`ex-nome-${e.id}`} name="nome" rotulo="Documento" defaultValue={e.nome} required />
                        <Campo id={`ex-ori-${e.id}`} name="orientacao" rotulo="Orientação" defaultValue={e.orientacao ?? ""} />
                        <Campo id={`ex-ext-${e.id}`} name="extensoes" rotulo="Extensões" defaultValue={e.extensoes.join(", ")} ajuda="Vazio aceita qualquer uma." />
                        <Campo id={`ex-ordem-${e.id}`} name="ordem" rotulo="Ordem" type="number" defaultValue={e.ordem} />
                        <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="obrigatorio" defaultChecked={e.obrigatorio} /> Obrigatório</label>
                      </Formulario>
                      <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> documento {e.nome}</span></>} classeBotao="text-erro underline pb-2" className="">
                        {ocultos("assunto_anexos")}
                        <input type="hidden" name="id" value={e.id} />
                      </Formulario>
                    </li>
                  ))}
                </ul>
                <Formulario acao={salvarConfiguracao} botao={<>Incluir documento<span className="sr-only"> exigido em {a.nome}</span></>}
                  className="mt-2 grid items-end gap-3 sm:grid-cols-[2fr_1fr_auto_auto]">
                  {ocultos("assunto_anexos")}
                  <input type="hidden" name="assunto_id" value={a.id} />
                  <input type="hidden" name="ordem" value={exig.length + 1} />
                  <Campo id={`ex-novo-${a.id}`} name="nome" rotulo="Novo documento exigido" required />
                  <Campo id={`ex-novo-ext-${a.id}`} name="extensoes" rotulo="Extensões" placeholder="pdf, jpg" />
                  <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="obrigatorio" defaultChecked /> Obrigatório</label>
                </Formulario>
              </details>

              <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> assunto {a.nome}</span></>}
                classeBotao="text-erro underline" className="mt-2 flex items-center gap-3">
                {ocultos()}
                <input type="hidden" name="id" value={a.id} />
              </Formulario>
            </li>
          );
        })}
        {assuntos.length === 0 && <li className="text-texto-suave">Nenhum assunto cadastrado.</li>}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">Novo assunto</h2>
      <Formulario acao={salvarConfiguracao} botao="Incluir assunto" className="mt-3 grid max-w-4xl items-end gap-4 sm:grid-cols-[2fr_2fr_2fr_2fr_6rem_auto]">
        {ocultos()}
        <input type="hidden" name="ativo" value="on" />
        <Campo id="nome" rotulo="Assunto" required />
        <CampoSelecao id="pai_id" rotulo="Agrupado em" vazio="Assunto principal" opcoes={opcoesPai()} />
        <CampoSelecao id="setor_id" rotulo="Setor responsável" vazio="Não definido" opcoes={opcoesSetor} />
        <CampoSelecao id="formulario_id" rotulo="Formulário" vazio="Nenhum" opcoes={opcoesFormulario} />
        <Campo id="prazo_dias" rotulo="Prazo (dias)" type="number" min={1} />
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="prazo_uteis" defaultChecked /> Dias úteis</label>
        {fluxoEAbertura("novo-")}
      </Formulario>
    </>
  );
}
