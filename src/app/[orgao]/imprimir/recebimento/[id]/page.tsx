import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatarDocumentoPessoa } from "@/lib/central";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { formatarCnpj } from "@/lib/tipos";
import { BotaoImprimir } from "../../documento/[id]/BotaoImprimir";

export const metadata: Metadata = { title: "Comprovante de recebimento" };

// Comprovante de recebimento de documento ou item físico (req. 189), em duas vias
// para as assinaturas de quem entrega e de quem recebe.
export default async function ComprovanteRecebimento({ params }: PageProps<"/[orgao]/imprimir/recebimento/[id]">) {
  const { orgao: slug, id } = await params;
  const { orgao } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const { data: r } = await supabase.from("recebimentos_fisicos").select("*").eq("id", id).eq("orgao_id", orgao.id).maybeSingle();
  if (!r) notFound();
  const { data: doc } = await supabase.from("documentos").select("id, protocolo, assunto, interessado").eq("id", r.documento_id).maybeSingle();
  if (!doc) notFound();

  const via = (nome: string) => (
    <section aria-label={`Via ${nome}`} className="border border-black p-5 break-inside-avoid">
      <header className="border-b border-black pb-2 text-center">
        <p className="font-bold uppercase">{orgao.nome}</p>
        <p className="text-sm">{[orgao.endereco, `${orgao.municipio}/${orgao.uf}`, orgao.cnpj && `CNPJ ${formatarCnpj(orgao.cnpj)}`].filter(Boolean).join(" · ")}</p>
      </header>
      <h2 className="mt-3 text-center text-lg font-bold uppercase">Comprovante de recebimento nº {r.numero}</h2>
      <p className="text-center text-sm">Via {nome}</p>
      <dl className="mt-4 grid grid-cols-[10rem_1fr] gap-y-1 text-sm">
        <dt className="font-semibold">Protocolo</dt><dd className="font-mono font-bold">{doc.protocolo}</dd>
        <dt className="font-semibold">Assunto</dt><dd>{doc.assunto}</dd>
        <dt className="font-semibold">Item recebido</dt><dd>{r.quantidade} × {r.descricao}</dd>
        {r.observacao && <><dt className="font-semibold">Observação</dt><dd>{r.observacao}</dd></>}
        <dt className="font-semibold">Entregue por</dt>
        <dd>{r.entregue_por}{r.entregue_por_documento ? ` · ${formatarDocumentoPessoa(r.entregue_por_documento)}` : ""}</dd>
        <dt className="font-semibold">Recebido por</dt><dd>{r.recebido_por_nome ?? "—"}{r.setor_nome ? ` · ${r.setor_nome}` : ""}</dd>
        <dt className="font-semibold">Data e hora</dt><dd>{formatarDataHora(r.recebido_em)}</dd>
      </dl>
      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-sm">
        <p className="border-t border-black pt-1">Quem entregou</p>
        <p className="border-t border-black pt-1">Quem recebeu</p>
      </div>
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-3xl bg-white px-8 py-10 text-black print:p-0">
      <p className="mb-6 flex gap-4 print:hidden">
        <Link href={`/${slug}/painel/documentos/${doc.id}`}>Voltar ao documento</Link>
        <BotaoImprimir />
      </p>
      <main id="conteudo" className="space-y-8">
        <h1 className="sr-only">Comprovante de recebimento nº {r.numero} do protocolo {doc.protocolo}</h1>
        {via("do órgão")}
        {via("de quem entregou")}
      </main>
    </div>
  );
}
