import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Formulario } from "@/components/Formulario";
import type { CampoContato, Contato } from "@/lib/contatos";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { excluirContato } from "../actions";
import { FormContato } from "../FormContato";

export const metadata: Metadata = { title: "Contato" };

export default async function PaginaContato({ params, searchParams }: PageProps<"/[orgao]/painel/contatos/[id]">) {
  const { orgao: slug, id } = await params;
  const { criado } = await searchParams;
  const { orgao, papel } = await exigirAcessoOrgao(slug);
  const podeEditar = papel !== "consulta" && papel !== "auditor";
  const supabase = await createClient();
  const novo = id === "novo";
  const [{ data: contato }, { data: campos }, { data: envios }] = await Promise.all([
    novo ? Promise.resolve({ data: null }) : supabase.from("contatos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    supabase.from("contato_campos").select("id, chave, rotulo, tipo, obrigatorio, ordem").eq("orgao_id", orgao.id).order("ordem"),
    novo ? Promise.resolve({ data: [] }) : supabase.from("oficio_envios")
      .select("id, criado_em, situacao, primeiro_acesso_em, respondido_em, documento_id, documentos(assunto, numero, ano, tipos_documento(sigla))")
      .eq("contato_id", id).order("criado_em", { ascending: false }).limit(50),
  ]);
  if (!novo && !contato) notFound();
  if (novo && !podeEditar) notFound();
  type Envio = { id: string; criado_em: string; situacao: string; primeiro_acesso_em: string | null; respondido_em: string | null; documento_id: string;
    documentos: { assunto: string; numero: number; ano: number; tipos_documento: { sigla: string } } | null };

  return (
    <>
      <p><Link href={`/${slug}/painel/contatos`}>Voltar para contatos</Link></p>
      <h1 className="mt-2 text-2xl font-bold">{novo ? "Novo contato" : (contato as Contato).nome}</h1>
      {criado && <p role="status" className="mt-2 font-semibold">Contato cadastrado.</p>}
      <FormContato slug={slug} contato={contato as Contato | null} campos={(campos ?? []) as CampoContato[]} podeEditar={podeEditar} />

      {!novo && (
        <>
          <section aria-labelledby="titulo-envios" className="mt-8">
            <h2 id="titulo-envios" className="text-xl font-semibold">Documentos enviados a este contato</h2>
            {(envios ?? []).length ? (
              <ul className="mt-2 space-y-1">
                {((envios ?? []) as unknown as Envio[]).map((e) => (
                  <li key={e.id}>
                    <Link href={`/${slug}/painel/documentos/${e.documento_id}`}>
                      {e.documentos ? `${e.documentos.tipos_documento.sigla} nº ${e.documentos.numero}/${e.documentos.ano} · ${e.documentos.assunto}` : "Documento"}
                    </Link>
                    <span className="text-texto-suave"> · {formatarDataHora(e.criado_em)}{e.primeiro_acesso_em ? " · aberto" : ""}{e.respondido_em ? " · respondido" : ""}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-texto-suave">Nenhum envio.</p>}
          </section>
          {podeEditar && (
            <Formulario acao={excluirContato} botao="Excluir contato" classeBotao="text-erro underline" className="mt-8">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="id" value={id} />
            </Formulario>
          )}
        </>
      )}
    </>
  );
}
