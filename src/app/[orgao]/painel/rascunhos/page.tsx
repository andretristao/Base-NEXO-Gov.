import type { Metadata } from "next";
import Link from "next/link";
import { Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora, minutosAtras } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { excluirRascunho } from "../documentos/actions";

export const metadata: Metadata = { title: "Rascunhos" };

export default async function Rascunhos({ params }: PageProps<"/[orgao]/painel/rascunhos">) {
  const { orgao: slug } = await params;
  const { orgao, usuario } = await exigirAcessoOrgao(slug, ["administrador", "gestor", "editor"]);
  const supabase = await createClient();
  const [{ data }, config] = await Promise.all([
    supabase.from("rascunhos").select("id, tipo_id, titulo, autor_id, compartilhado, editando_por, editando_desde, atualizado_em, versao")
      .eq("orgao_id", orgao.id).order("atualizado_em", { ascending: false }),
    carregarConfiguracao(orgao.id),
  ]);
  const ids = [...new Set((data ?? []).flatMap((r) => [r.autor_id, r.editando_por]).filter(Boolean))] as string[];
  const { data: pessoas } = ids.length ? await supabase.from("usuarios").select("id, nome, email").in("id", ids) : { data: [] };
  const nomes = new Map((pessoas ?? []).map((p) => [p.id, p.nome || p.email]));
  const tipos = new Map(config.tipos.map((t) => [t.id, t.nome]));
  const doisMinutos = minutosAtras(2);

  return (
    <>
      <h1 className="text-2xl font-bold">Rascunhos</h1>
      <p className="mt-1 text-texto-suave">
        Documentos ainda não protocolados, salvos automaticamente enquanto eram redigidos. Rascunhos compartilhados
        podem ser continuados por pessoas do mesmo setor; só uma pessoa edita por vez.
      </p>
      {(data ?? []).length === 0 ? (
        <p className="mt-6 text-texto-suave">Nenhum rascunho.</p>
      ) : (
        <table className="mt-6 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Rascunhos, mais recentes primeiro</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Assunto</th>
              <th scope="col" className="pr-3">Tipo</th>
              <th scope="col" className="pr-3">Autor</th>
              <th scope="col" className="pr-3">Salvo em</th>
              <th scope="col"><span className="sr-only">Ações</span></th>
            </tr>
          </thead>
          <tbody>
            {data!.map((r) => {
              const emEdicao = r.editando_por && r.editando_por !== usuario.id && r.editando_desde && new Date(r.editando_desde).getTime() > doisMinutos;
              return (
                <tr key={r.id} className="border-b border-borda align-top">
                  <td className="py-2 pr-3">
                    <Link href={`/${slug}/painel/documentos/novo?rascunho=${r.id}`}>{r.titulo || "(sem assunto)"}</Link>
                    {r.compartilhado && <span className="ml-2 rounded border border-borda px-1.5 text-xs">Compartilhado com o setor</span>}
                    {emEdicao && <span className="block text-erro">Em edição por {nomes.get(r.editando_por!) ?? "outra pessoa"}</span>}
                  </td>
                  <td className="pr-3">{r.tipo_id ? tipos.get(r.tipo_id) ?? "—" : "—"}</td>
                  <td className="pr-3">{nomes.get(r.autor_id) ?? "—"}</td>
                  <td className="pr-3 whitespace-nowrap">{formatarDataHora(r.atualizado_em)} · versão {r.versao}</td>
                  <td>
                    {r.autor_id === usuario.id && (
                      <Formulario acao={excluirRascunho} botao={<>Excluir<span className="sr-only"> rascunho {r.titulo}</span></>}
                        classeBotao="text-erro underline" className="flex items-center">
                        <input type="hidden" name="orgao" value={slug} />
                        <input type="hidden" name="id" value={r.id} />
                      </Formulario>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
