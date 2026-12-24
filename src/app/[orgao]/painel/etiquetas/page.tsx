import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { carregarEtiquetas } from "@/lib/protocolo-dados";
import { excluirEtiqueta, salvarEtiqueta } from "./actions";

export const metadata: Metadata = { title: "Etiquetas" };

export default async function Etiquetas({ params }: PageProps<"/[orgao]/painel/etiquetas">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor"]);
  const etiquetas = await carregarEtiquetas(orgao.id);
  const ocultos = <input type="hidden" name="orgao" value={slug} />;

  return (
    <>
      <h1 className="text-2xl font-bold">Etiquetas</h1>
      <p className="mt-1 text-texto-suave">
        Marcadores coloridos para organizar documentos. Qualquer editor aplica etiquetas no documento;
        elas também servem de filtro na <Link href={`/${slug}/painel/busca`}>busca avançada</Link>.
      </p>
      <ul className="mt-6 space-y-3">
        {etiquetas.map((e) => (
          <li key={e.id} className="flex flex-wrap items-end gap-4 rounded border-l-8 border-borda p-3" style={{ borderLeftColor: e.cor }}>
            <Formulario acao={salvarEtiqueta} botao={<>Salvar<span className="sr-only"> {e.nome}</span></>} className="flex flex-wrap items-end gap-3">
              {ocultos}
              <input type="hidden" name="id" value={e.id} />
              <Campo id={`nome-${e.id}`} name="nome" rotulo="Nome" defaultValue={e.nome} required />
              <Campo id={`cor-${e.id}`} name="cor" rotulo="Cor" type="color" defaultValue={e.cor} className="mt-1 h-10 w-16 rounded border border-borda" />
            </Formulario>
            <Formulario acao={excluirEtiqueta} botao={<>Excluir<span className="sr-only"> etiqueta {e.nome}</span></>} classeBotao="text-erro underline" className="flex items-center">
              {ocultos}
              <input type="hidden" name="id" value={e.id} />
            </Formulario>
          </li>
        ))}
        {etiquetas.length === 0 && <li className="text-texto-suave">Nenhuma etiqueta.</li>}
      </ul>
      <h2 className="mt-8 text-xl font-semibold">Nova etiqueta</h2>
      <Formulario acao={salvarEtiqueta} botao="Criar" className="mt-3 flex flex-wrap items-end gap-3">
        {ocultos}
        <Campo id="nome" rotulo="Nome" required />
        <Campo id="cor" rotulo="Cor" type="color" defaultValue="#1f4e79" className="mt-1 h-10 w-16 rounded border border-borda" />
      </Formulario>
    </>
  );
}
