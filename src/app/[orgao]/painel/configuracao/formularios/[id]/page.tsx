import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { carregarFormulario } from "@/lib/formularios-dados";
import { excluirFormulario } from "../actions";
import { EditorFormulario } from "./EditorFormulario";

export const metadata: Metadata = { title: "Montar formulário" };

export default async function MontarFormulario({ params }: PageProps<"/[orgao]/painel/configuracao/formularios/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const formulario = await carregarFormulario(orgao.id, id);
  if (!formulario) notFound();

  return (
    <>
      <nav aria-label="Você está em" className="text-sm"><Link href={`/${slug}/painel/configuracao/formularios`}>Formulários</Link> › {formulario.nome}</nav>
      <h1 className="mt-2 text-2xl font-bold">Montar formulário</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Versão {formulario.versao}. Inclua campos, títulos de seção e textos de orientação; abra um campo para definir se é
        obrigatório, bloqueado, quem vê e as regras que o mostram, ocultam ou tornam obrigatório. Use a aba Prévia para testar.
      </p>
      <div className="mt-6">
        <EditorFormulario slug={slug} inicial={formulario} />
      </div>
      <Formulario acao={excluirFormulario} botao="Excluir formulário" classeBotao="text-erro underline" className="mt-8">
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="id" value={formulario.id} />
        <p className="text-sm text-texto-suave">Documentos já preenchidos guardam as respostas mesmo se o formulário for excluído.</p>
      </Formulario>
    </>
  );
}
