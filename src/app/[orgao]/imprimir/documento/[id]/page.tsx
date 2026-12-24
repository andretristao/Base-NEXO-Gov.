import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataExtenso, formatarDataHora, identificacao } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { formatarCnpj } from "@/lib/tipos";
import { TextoRico } from "@/components/TextoRico";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import { carregarPermissoes } from "@/lib/protocolo-dados";
import { BotaoImprimir } from "./BotaoImprimir";

export const metadata: Metadata = { title: "Imprimir documento" };

// Versão oficial para impressão ou "Salvar como PDF" do navegador: cabeçalho do órgão,
// identificação, destinatário, texto e autoria, sem o menu do painel.
export default async function ImprimirDocumento({ params }: PageProps<"/[orgao]/imprimir/documento/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const verCompleto = (await carregarPermissoes(orgao.id, usuario.id, papel)).verDadosPessoais;
  const supabase = await createClient();
  const [{ data: doc }, config] = await Promise.all([
    supabase.from("documentos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    carregarConfiguracao(orgao.id),
  ]);
  if (!doc) notFound();

  const tipo = config.tipos.find((t) => t.id === doc.tipo_id)!;
  const setor = config.setores.find((s) => s.id === doc.setor_id);
  const [{ data: autor }, { data: lotacao }, { data: destinos }] = await Promise.all([
    doc.criado_por
      ? supabase.from("usuarios").select("nome, email").eq("id", doc.criado_por).maybeSingle()
      : Promise.resolve({ data: null }),
    doc.criado_por
      ? supabase.from("membros").select("cargo, setor_id").eq("orgao_id", orgao.id).eq("usuario_id", doc.criado_por).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("documento_destinos").select("setor_id").eq("documento_id", id),
  ]);
  const setorAutor = config.setores.find((s) => s.id === lotacao?.setor_id);
  const paraSetores = (destinos ?? [])
    .map((d) => config.setores.find((s) => s.id === d.setor_id)?.nome)
    .filter(Boolean)
    .join("; ");

  return (
    <div className="mx-auto w-full max-w-3xl bg-white px-8 py-10 text-black print:p-0">
      <p className="mb-6 flex gap-4 print:hidden">
        <Link href={`/${slug}/painel/documentos/${id}`}>Voltar ao documento</Link>
        <BotaoImprimir />
      </p>
      <main id="conteudo">
        <header className="flex items-center gap-4 border-b-2 border-black pb-4">
          {orgao.brasao_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={orgao.brasao_url} alt={`Brasão de ${orgao.municipio}`} className="h-20 w-auto" />
          )}
          <div>
            <p className="text-lg font-bold uppercase">{orgao.nome}</p>
            {setorAutor && <p>{setorAutor.nome}</p>}
            <p className="text-sm">
              {[orgao.endereco, `${orgao.municipio}/${orgao.uf}`, orgao.cnpj && `CNPJ ${formatarCnpj(orgao.cnpj)}`].filter(Boolean).join(" · ")}
            </p>
          </div>
        </header>

        <h1 className="mt-8 text-xl font-bold uppercase">{tipo.nome} {identificacao(tipo.sigla, doc.numero, doc.ano).replace(`${tipo.sigla} `, "")}</h1>
        <p className="mt-1">{orgao.municipio}/{orgao.uf}, {formatarDataExtenso(doc.criado_em)}.</p>

        <dl className="mt-6 space-y-1">
          {doc.destinatario && <div><dt className="inline font-semibold">Ao: </dt><dd className="inline">{mascararDocumentos(doc.destinatario, verCompleto)}</dd></div>}
          {paraSetores && <div><dt className="inline font-semibold">Para: </dt><dd className="inline">{paraSetores}</dd></div>}
          {!doc.destinatario && !paraSetores && setor && setor.id !== setorAutor?.id && (
            <div><dt className="inline font-semibold">Para: </dt><dd className="inline">{setor.nome}</dd></div>
          )}
          <div><dt className="inline font-semibold">Assunto: </dt><dd className="inline">{doc.assunto}</dd></div>
          {doc.interessado && <div><dt className="inline font-semibold">Interessado: </dt><dd className="inline">{mascararDocumentos(doc.interessado, verCompleto)}</dd></div>}
        </dl>

        <TextoRico texto={mascararDocumentos(doc.texto, verCompleto)} className="mt-8 leading-relaxed" />

        {autor && (
          <p className="mt-12 text-center">
            <span className="block font-semibold">{autor.nome || autor.email}</span>
            {lotacao?.cargo && <span className="block">{lotacao.cargo}</span>}
            {setorAutor && <span className="block">{setorAutor.nome}</span>}
          </p>
        )}

        <footer className="mt-12 border-t border-black pt-2 text-xs">
          Protocolo {doc.protocolo} · Documento gerado na plataforma NEXO Gov em {formatarDataHora(new Date().toISOString())}.
          {doc.nivel_acesso === "sigiloso" && " · DOCUMENTO SIGILOSO: divulgação restrita."}
        </footer>
      </main>
    </div>
  );
}
