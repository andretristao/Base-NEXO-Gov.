import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { EditorTexto } from "@/components/EditorTexto";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { excluirModelo, salvarModelo } from "./actions";

export const metadata: Metadata = { title: "Modelos de documento" };

type Modelo = { id: string; nome: string; tipo_id: string | null; setor_id: string | null; assunto: string | null; texto: string; ativo: boolean };

export default async function Modelos({ params }: PageProps<"/[orgao]/painel/modelos">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "gestor"]);
  const supabase = await createClient();
  const [{ data }, config] = await Promise.all([
    supabase.from("modelos_documento").select("id, nome, tipo_id, setor_id, assunto, texto, ativo").eq("orgao_id", orgao.id).order("nome"),
    carregarConfiguracao(orgao.id),
  ]);
  const modelos = (data ?? []) as Modelo[];
  const opcoesTipo = config.tipos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})` }));
  const opcoesSetor = arvoreSetores(config.setores).map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome}` }));

  const campos = (m?: Modelo) => {
    const k = m?.id ?? "novo";
    return (
      <>
        <input type="hidden" name="orgao" value={slug} />
        {m && <input type="hidden" name="id" value={m.id} />}
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo id={`nome-${k}`} name="nome" rotulo="Nome do modelo" defaultValue={m?.nome ?? ""} required />
          <CampoSelecao id={`tipo-${k}`} name="tipo_id" rotulo="Tipo de documento" vazio="Qualquer tipo" opcoes={opcoesTipo} defaultValue={m?.tipo_id ?? ""} />
          <CampoSelecao id={`setor-${k}`} name="setor_id" rotulo="Setor" vazio="Todos os setores" opcoes={opcoesSetor} defaultValue={m?.setor_id ?? ""} />
        </div>
        <Campo id={`assunto-${k}`} name="assunto" rotulo="Assunto sugerido" defaultValue={m?.assunto ?? ""} />
        <EditorTexto nome="texto" rotulo="Texto" valorInicial={m?.texto ?? ""}
          ajuda="Use Importar DOCX para aproveitar modelos do Word. Variáveis preenchidas automaticamente: {orgao}, {municipio}, {data}, {usuario}, {cargo}, {setor}, {assunto}." />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="ativo" defaultChecked={m?.ativo ?? true} /> Ativo
        </label>
      </>
    );
  };

  return (
    <>
      <h1 className="text-2xl font-bold">Modelos de documento</h1>
      <p className="mt-1 text-texto-suave">
        Ao criar um documento, o modelo preenche assunto e texto. Marcadores substituídos automaticamente:
        {" "}<code>{"{orgao}"}</code>, <code>{"{municipio}"}</code>, <code>{"{data}"}</code>, <code>{"{usuario}"}</code>,
        {" "}<code>{"{cargo}"}</code>, <code>{"{setor}"}</code> e <code>{"{assunto}"}</code>.
      </p>

      <ul className="mt-6 space-y-3">
        {modelos.map((m) => (
          <li key={m.id} className="rounded border border-borda">
            <details>
              <summary className="cursor-pointer p-4 font-semibold">
                {m.nome}
                <span className="font-normal text-texto-suave">
                  {" · "}{config.tipos.find((t) => t.id === m.tipo_id)?.nome ?? "qualquer tipo"}{m.ativo ? "" : " · inativo"}
                </span>
              </summary>
              <div className="border-t border-borda p-4">
                <Formulario acao={salvarModelo} botao="Salvar modelo" className="space-y-3">{campos(m)}</Formulario>
                <Formulario acao={excluirModelo} botao={<>Excluir<span className="sr-only"> modelo {m.nome}</span></>}
                  classeBotao="text-erro underline" className="mt-2 flex items-center gap-3">
                  <input type="hidden" name="orgao" value={slug} />
                  <input type="hidden" name="id" value={m.id} />
                </Formulario>
              </div>
            </details>
          </li>
        ))}
        {modelos.length === 0 && <li className="text-texto-suave">Nenhum modelo ainda.</li>}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">Novo modelo</h2>
      <Formulario acao={salvarModelo} botao="Incluir modelo" className="mt-3 max-w-3xl space-y-3">{campos()}</Formulario>
    </>
  );
}
