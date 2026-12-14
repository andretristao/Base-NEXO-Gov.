import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarConfiguracao, carregarPessoas } from "@/lib/protocolo-dados";
import { excluirConfiguracao, salvarConfiguracao } from "../actions";

export const metadata: Metadata = { title: "Setores" };

export default async function Setores({ params }: PageProps<"/[orgao]/painel/configuracao/setores">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const [{ setores }, pessoas] = await Promise.all([carregarConfiguracao(orgao.id), carregarPessoas(orgao.id)]);
  const arvore = arvoreSetores(setores);
  const opcoesPai = (excluir?: string) =>
    arvore.filter((s) => s.id !== excluir).map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const opcoesPessoa = pessoas.map((p) => ({ valor: p.usuario_id, rotulo: p.nome }));

  return (
    <>
      <h1 className="text-2xl font-bold">Setores</h1>
      <p className="mt-1 text-texto-suave">
        Secretarias, departamentos e demais unidades. Use &quot;Subordinado a&quot; para montar o organograma.
        Setor inativo deixa de aparecer na tramitação, mas o histórico continua com o nome dele.{" "}
        <Link href={`/${slug}/painel/organograma`}>Ver organograma</Link>
      </p>

      <ul className="mt-6 space-y-3">
        {arvore.map((s) => (
          <li key={s.id} className="rounded border border-borda p-4" style={{ marginLeft: `${Math.min(s.nivel, 4) * 1.5}rem` }}>
            <Formulario acao={salvarConfiguracao} botao="Salvar" className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_7rem_1fr_auto]">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="tabela" value="setores" />
              <input type="hidden" name="id" value={s.id} />
              <Campo id={`nome-${s.id}`} name="nome" rotulo="Nome" defaultValue={s.nome} required />
              <Campo id={`sigla-${s.id}`} name="sigla" rotulo="Sigla" defaultValue={s.sigla} required />
              <CampoSelecao id={`pai-${s.id}`} name="pai_id" rotulo="Subordinado a" vazio="Nenhum (topo)"
                opcoes={opcoesPai(s.id)} defaultValue={s.pai_id ?? ""} />
              <CampoSelecao id={`resp-${s.id}`} name="responsavel_id" rotulo="Responsável" vazio="Não definido"
                opcoes={opcoesPessoa} defaultValue={s.responsavel_id ?? ""} />
              <Campo id={`ramal-${s.id}`} name="ramal" rotulo="Ramal" defaultValue={s.ramal ?? ""} />
              <Campo id={`email-${s.id}`} name="email" rotulo="E-mail do setor" type="email" defaultValue={s.email ?? ""} />
              <label className="flex items-center gap-2 pb-2">
                <input type="checkbox" name="ativo" defaultChecked={s.ativo} /> Ativo
              </label>
            </Formulario>
            <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> setor {s.nome}</span></>} classeBotao="text-erro underline" className="mt-2 flex items-center gap-3">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="tabela" value="setores" />
              <input type="hidden" name="id" value={s.id} />
            </Formulario>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">Novo setor</h2>
      <Formulario acao={salvarConfiguracao} botao="Incluir setor" className="mt-3 max-w-xl space-y-4">
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="tabela" value="setores" />
        <input type="hidden" name="ativo" value="on" />
        <Campo id="nome" rotulo="Nome" placeholder="Ex.: Procuradoria Jurídica" required />
        <Campo id="sigla" rotulo="Sigla" placeholder="Ex.: PJ" required />
        <CampoSelecao id="pai_id" rotulo="Subordinado a" vazio="Nenhum (topo)" opcoes={opcoesPai()} />
        <Campo id="ramal" rotulo="Ramal" />
        <Campo id="email" rotulo="E-mail do setor" type="email" />
      </Formulario>
    </>
  );
}
