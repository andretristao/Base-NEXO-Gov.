import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores, rotuloCategoria, rotuloNumeracao, type CategoriaDocumento, type TipoDocumento } from "@/lib/protocolo";
import { carregarFormularios } from "@/lib/formularios-dados";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { excluirConfiguracao, salvarConfiguracao } from "../actions";

export const metadata: Metadata = { title: "Tipos de documento" };

const NUMERACOES = (Object.entries(rotuloNumeracao) as [TipoDocumento["numeracao"], string][])
  .map(([valor, rotulo]) => ({ valor, rotulo }));

const CATEGORIAS = (Object.entries(rotuloCategoria) as [CategoriaDocumento, string][])
  .map(([valor, rotulo]) => ({ valor, rotulo }));

const AJUDA_MASCARA = "Opcional. Use {NUMERO} ou {NUMERO:5} (com zeros), {ANO}, {SIGLA} e {SETOR}. Vazio: SIGLA nº/ano.";

export default async function Tipos({ params }: PageProps<"/[orgao]/painel/configuracao/tipos">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const [{ tipos, fluxos, setores }, formularios] = await Promise.all([carregarConfiguracao(orgao.id), carregarFormularios(orgao.id)]);
  const opcoesFormulario = formularios.map((f) => ({ valor: f.id, rotulo: f.ativo ? f.nome : `${f.nome} (inativo)` }));
  const setoresAtivos = arvoreSetores(setores.filter((s) => s.ativo));
  const opcoesFluxo = fluxos.map((f) => ({ valor: f.id, rotulo: f.nome }));

  if (fluxos.length === 0) {
    return (
      <>
        <h1 className="text-2xl font-bold">Tipos de documento</h1>
        <p className="mt-4">
          Cada tipo segue um fluxo. <Link href={`/${slug}/painel/configuracao/fluxos`}>Crie um fluxo</Link> ou
          carregue o <Link href={`/${slug}/painel/configuracao`}>modelo padrão</Link> primeiro.
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-bold">Tipos de documento</h1>
      <p className="mt-1 text-texto-suave">
        Cada tipo define a numeração (por tipo, geral, por assunto ou manual) e quais setores podem emitir. Tipos públicos aparecem no portal quando concluídos.
      </p>

      <ul className="mt-6 space-y-3">
        {tipos.map((t) => (
          <li key={t.id} className="rounded border border-borda p-4">
            <Formulario acao={salvarConfiguracao} botao="Salvar" className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="tabela" value="tipos_documento" />
              <input type="hidden" name="id" value={t.id} />
              <Campo id={`nome-${t.id}`} name="nome" rotulo="Nome" defaultValue={t.nome} required />
              <Campo id={`sigla-${t.id}`} name="sigla" rotulo="Sigla" defaultValue={t.sigla} required />
              <CampoSelecao id={`categoria-${t.id}`} name="categoria" rotulo="Categoria" opcoes={CATEGORIAS} defaultValue={t.categoria} />
              <CampoSelecao id={`fluxo-${t.id}`} name="fluxo_id" rotulo="Fluxo" opcoes={opcoesFluxo} defaultValue={t.fluxo_id} />
              <div className="flex gap-4 pb-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="publico" defaultChecked={t.publico} /> Público
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="ativo" defaultChecked={t.ativo} /> Ativo
                </label>
              </div>
              <div className="flex flex-wrap gap-4 pb-2 sm:col-span-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="destinos_multiplos" defaultChecked={t.destinos_multiplos} /> Vários setores de destino (circular)
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="destinatario_externo" defaultChecked={t.destinatario_externo} /> Destinatário externo (ofício)
                </label>
              </div>
              <CampoSelecao id={`numeracao-${t.id}`} name="numeracao" rotulo="Numeração" opcoes={NUMERACOES} defaultValue={t.numeracao} />
              <CampoSelecao id={`form-${t.id}`} name="formulario_id" rotulo="Formulário" vazio="Nenhum" opcoes={opcoesFormulario} defaultValue={t.formulario_id ?? ""}
                ajuda="Usado quando o assunto ou o serviço não têm formulário próprio." />
              <Campo id={`mascara-${t.id}`} name="mascara" rotulo="Máscara do número" defaultValue={t.mascara ?? ""} placeholder="{SIGLA} {NUMERO:4}/{ANO}"
                ajuda={AJUDA_MASCARA} />
              <details className="sm:col-span-2 lg:col-span-3">
                <summary className="cursor-pointer">
                  Setores que emitem este tipo: {t.setores_emissores?.length ? `${t.setores_emissores.length} setor(es)` : "todos"}
                </summary>
                <fieldset className="mt-2">
                  <legend className="text-sm text-texto-suave">Sem nenhum marcado, qualquer setor emite. A administração sempre emite.</legend>
                  <div className="mt-1 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                    {setoresAtivos.map((s) => (
                      <label key={s.id} className="flex items-center gap-2">
                        <input type="checkbox" name="setores_emissores" value={s.id} defaultChecked={t.setores_emissores?.includes(s.id)} />
                        {s.nome} ({s.sigla})
                      </label>
                    ))}
                  </div>
                </fieldset>
              </details>
            </Formulario>
            <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> tipo {t.nome}</span></>} classeBotao="text-erro underline" className="mt-2 flex items-center gap-3">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="tabela" value="tipos_documento" />
              <input type="hidden" name="id" value={t.id} />
            </Formulario>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">Novo tipo</h2>
      <Formulario acao={salvarConfiguracao} botao="Incluir tipo" className="mt-3 max-w-xl space-y-4">
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="tabela" value="tipos_documento" />
        <input type="hidden" name="ativo" value="on" />
        <Campo id="nome" rotulo="Nome" placeholder="Ex.: Projeto de Emenda à Lei Orgânica" required />
        <Campo id="sigla" rotulo="Sigla" placeholder="Ex.: PELO" required />
        <CampoSelecao id="categoria" rotulo="Categoria" opcoes={CATEGORIAS} defaultValue="proposicao" />
        <CampoSelecao id="fluxo_id" rotulo="Fluxo" opcoes={opcoesFluxo} />
        <CampoSelecao id="numeracao" rotulo="Numeração" opcoes={NUMERACOES} defaultValue="tipo" />
        <CampoSelecao id="formulario_id" rotulo="Formulário" vazio="Nenhum" opcoes={opcoesFormulario} />
        <Campo id="mascara" rotulo="Máscara do número" placeholder="{SIGLA} {NUMERO:4}/{ANO}" ajuda={AJUDA_MASCARA} />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="publico" defaultChecked /> Publicar no portal quando concluído
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="destinos_multiplos" /> Vários setores de destino (circular)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="destinatario_externo" /> Destinatário externo (ofício)
        </label>
      </Formulario>
    </>
  );
}
