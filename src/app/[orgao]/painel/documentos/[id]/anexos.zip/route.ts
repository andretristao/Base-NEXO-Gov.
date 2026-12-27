import { zipSync, strToU8 } from "fflate";
import { NextResponse } from "next/server";
import { exigirAcessoOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

const LIMITE = 60 * 1024 * 1024;
const situacao: Record<string, string> = { pendente: "pendente de avaliação", aprovado: "aprovado", reprovado: "reprovado" };

// Todos os anexos do documento num ZIP (req. 109). O acesso segue o RLS de anexos e do Storage.
export async function GET(_: Request, ctx: RouteContext<"/[orgao]/painel/documentos/[id]/anexos.zip">) {
  const { orgao: slug, id } = await ctx.params;
  const { orgao } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const [{ data: doc }, { data: anexos }] = await Promise.all([
    supabase.from("documentos").select("protocolo").eq("id", id).eq("orgao_id", orgao.id).maybeSingle(),
    supabase.from("anexos").select("id, nome_arquivo, caminho, tamanho, tramitacao_id, interacao_id, ordem, situacao, avaliacao_motivo")
      .eq("documento_id", id).order("ordem").order("criado_em"),
  ]);
  if (!doc) return new NextResponse("Documento não encontrado.", { status: 404 });
  const lista = (anexos ?? []).sort((a, b) => grupo(a) - grupo(b));
  if (!lista.length) return new NextResponse("Este documento não tem anexos.", { status: 404 });
  const total = lista.reduce((s, a) => s + Number(a.tamanho ?? 0), 0);
  if (total > LIMITE) return new NextResponse("Os anexos passam de 60 MB. Baixe-os um a um.", { status: 413 });

  const arquivos: Record<string, Uint8Array> = {};
  const linhas: string[] = [`Anexos do protocolo ${doc.protocolo}`, ""];
  let n = 0;
  for (const a of lista) {
    n += 1;
    const pasta = ["", "despachos/", "requerente/"][grupo(a)];
    const nome = `${pasta}${String(n).padStart(2, "0")} - ${a.nome_arquivo.replace(/[\\/:*?"<>|]+/g, "_")}`;
    const { data, error } = await supabase.storage.from("protocolo").download(a.caminho);
    if (error || !data) {
      linhas.push(`${nome}: não foi possível incluir (${error?.message ?? "arquivo indisponível"})`);
      continue;
    }
    arquivos[nome] = new Uint8Array(await data.arrayBuffer());
    linhas.push(`${nome}: ${situacao[a.situacao] ?? a.situacao}${a.avaliacao_motivo ? ` (${a.avaliacao_motivo})` : ""}`);
  }
  arquivos["LEIA-ME.txt"] = strToU8(linhas.join("\r\n") + "\r\n");
  const zip = zipSync(arquivos, { level: 6 });

  await supabase.rpc("registrar_evento", {
    p_orgao: orgao.id, p_acao: "download_anexos_zip", p_detalhes: { documento: id, arquivos: lista.length },
  });
  return new NextResponse(zip as unknown as BodyInit, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="anexos-${doc.protocolo.replace("/", "-")}.zip"`,
      "cache-control": "private, no-store",
    },
  });
}

function grupo(a: { tramitacao_id: number | null; interacao_id: number | null }) {
  return a.interacao_id ? 2 : a.tramitacao_id ? 1 : 0;
}
