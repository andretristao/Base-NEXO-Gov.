import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao } from "@/lib/protocolo-dados";
import { excluirConfiguracao, salvarConfiguracao } from "../actions";

export const metadata: Metadata = { title: "Assuntos" };

export default async function Assuntos({ params }: PageProps<"/[orgao]/painel/configuracao/assuntos">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const [config, assuntos] = await Promise.all([carregarConfiguracao(orgao.id), carregarAssuntos(orgao.id)]);
  const opcoesSetor = arvoreSetores(config.setores.filter((s) => s.ativo))
    .map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const arvore = arvoreSetores(assuntos);
  const opcoesPai = (excluir?: string) => arvore.filter((a) => a.id !== excluir && a.nivel === 0).map((a) => ({ valor: a.id, rotulo: a.nome }));
  const ocultos = <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="tabela" value="assuntos" /></>;

  return (
    <>
      <h1 className="text-2xl font-bold">Assuntos</h1>
      <p className="mt-1 text-texto-suave">
        Lista para classificar documentos e filtrar a busca. Agrupe por assunto principal e indique o setor
        que normalmente atende. Assunto desativado some das listas, mas continua nos documentos já classificados.
      </p>

      <ul className="mt-6 space-y-3">
        {arvore.map((a) => (
          <li key={a.id} className="rounded border border-borda p-4" style={{ marginLeft: `${a.nivel * 1.5}rem` }}>
            <Formulario acao={salvarConfiguracao} botao={<>Salvar<span className="sr-only"> {a.nome}</span></>}
              className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto_auto]">
              {ocultos}
              <input type="hidden" name="id" value={a.id} />
              <Campo id={`nome-${a.id}`} name="nome" rotulo="Assunto" defaultValue={a.nome} required />
              <CampoSelecao id={`pai-${a.id}`} name="pai_id" rotulo="Agrupado em" vazio="Assunto principal" opcoes={opcoesPai(a.id)} defaultValue={a.pai_id ?? ""} />
              <CampoSelecao id={`setor-${a.id}`} name="setor_id" rotulo="Setor responsável" vazio="Não definido" opcoes={opcoesSetor} defaultValue={a.setor_id ?? ""} />
              <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="ativo" defaultChecked={a.ativo} /> Ativo</label>
            </Formulario>
            <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> assunto {a.nome}</span></>}
              classeBotao="text-erro underline" className="mt-2 flex items-center gap-3">
              {ocultos}
              <input type="hidden" name="id" value={a.id} />
            </Formulario>
          </li>
        ))}
        {assuntos.length === 0 && <li className="text-texto-suave">Nenhum assunto cadastrado.</li>}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">Novo assunto</h2>
      <Formulario acao={salvarConfiguracao} botao="Incluir assunto" className="mt-3 grid max-w-3xl gap-4 sm:grid-cols-3">
        {ocultos}
        <input type="hidden" name="ativo" value="on" />
        <Campo id="nome" rotulo="Assunto" required />
        <CampoSelecao id="pai_id" rotulo="Agrupado em" vazio="Assunto principal" opcoes={opcoesPai()} />
        <CampoSelecao id="setor_id" rotulo="Setor responsável" vazio="Não definido" opcoes={opcoesSetor} />
      </Formulario>
    </>
  );
}
