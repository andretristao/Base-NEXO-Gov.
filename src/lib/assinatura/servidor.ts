import "server-only";
import { gerarPdfDocumento } from "@/lib/pdf/documento";
import type { createClient } from "@/lib/supabase/server";
import type { Orgao } from "@/lib/tipos";
import { hex, sha256 } from "./cms";

type Cliente = Awaited<ReturnType<typeof createClient>>;
export type Solicitacao = {
  id: string; orgao_id: string; documento_id: string; anexo_id: string | null; usuario_id: string;
  funcao: string; ordem: number; modalidade: "qualquer" | "avancada" | "qualificada"; situacao: string;
};
export type Versao = { id: string; versao: number; caminho: string; sha256: string; tamanho: number };

export const BUCKET = "protocolo";

export async function versaoAtual(supabase: Cliente, documentoId: string, anexoId: string | null): Promise<Versao | null> {
  let q = supabase.from("pdf_versoes").select("id, versao, caminho, sha256, tamanho").eq("documento_id", documentoId);
  q = anexoId ? q.eq("anexo_id", anexoId) : q.is("anexo_id", null);
  const { data } = await q.order("versao", { ascending: false }).limit(1).maybeSingle();
  return (data as Versao | null) ?? null;
}

export async function baixar(supabase: Cliente, caminho: string) {
  const { data, error } = await supabase.storage.from(BUCKET).download(caminho);
  if (error || !data) throw new Error("Não foi possível ler o PDF guardado.");
  return new Uint8Array(await data.arrayBuffer());
}

function caminhoNovo(s: Solicitacao, versao: number) {
  const alvo = s.anexo_id ? `anexo-${s.anexo_id.slice(0, 8)}` : "documento";
  return `${s.orgao_id}/${s.documento_id}/assinados/${alvo}-v${versao}-${crypto.randomUUID().slice(0, 8)}.pdf`;
}

// Grava uma nova versão do PDF (a base na primeira assinatura, ou o resultado de uma qualificada).
export async function gravarVersao(supabase: Cliente, s: Solicitacao, bytes: Uint8Array, origem: "base" | "assinatura_qualificada", numero: number) {
  const caminho = caminhoNovo(s, numero);
  const envio = await supabase.storage.from(BUCKET).upload(caminho, bytes, { contentType: "application/pdf", upsert: false });
  if (envio.error) throw new Error("Não foi possível guardar o PDF assinado.");
  const resumo = hex(await sha256(bytes));
  const { data, error } = await supabase.rpc("registrar_versao_pdf", {
    p_solicitacao: s.id, p_caminho: caminho, p_sha256: resumo, p_tamanho: bytes.length, p_origem: origem,
  });
  if (error) throw new Error(error.message);
  return { id: data as string, versao: numero, caminho, sha256: resumo, tamanho: bytes.length } satisfies Versao;
}

// Versão vigente do PDF a assinar; na primeira assinatura, congela o documento (ou o anexo).
export async function garantirBase(supabase: Cliente, orgao: Orgao, s: Solicitacao, origem: string): Promise<{ versao: Versao; bytes: Uint8Array }> {
  const atual = await versaoAtual(supabase, s.documento_id, s.anexo_id);
  if (atual) return { versao: atual, bytes: await baixar(supabase, atual.caminho) };
  let bytes: Uint8Array;
  if (s.anexo_id) {
    const { data: anexo } = await supabase.from("anexos").select("caminho").eq("id", s.anexo_id).single();
    if (!anexo) throw new Error("Anexo não encontrado.");
    bytes = await baixar(supabase, anexo.caminho);
    if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) throw new Error("O anexo não é um PDF.");
  } else {
    const gerado = await gerarPdfDocumento(supabase, orgao, s.documento_id, true, origem);
    if (!gerado) throw new Error("Documento não encontrado.");
    bytes = gerado.bytes;
  }
  try {
    return { versao: await gravarVersao(supabase, s, bytes, "base", 1), bytes };
  } catch (e) {
    // outro signatário pode ter congelado ao mesmo tempo
    const depois = await versaoAtual(supabase, s.documento_id, s.anexo_id);
    if (depois) return { versao: depois, bytes: await baixar(supabase, depois.caminho) };
    throw e;
  }
}

export function paraBase64(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function deBase64(texto: string) {
  return Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));
}
