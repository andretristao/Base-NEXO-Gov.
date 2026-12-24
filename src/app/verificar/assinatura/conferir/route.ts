import { NextResponse, type NextRequest } from "next/server";
import { hex, sha256 } from "@/lib/assinatura/cms";
import { verificarPdf } from "@/lib/assinatura/verificar";
import { createClient } from "@/lib/supabase/server";

const LIMITE = 15 * 1024 * 1024;

// Verificação pública de PDF assinado (req. 142): integridade, autenticidade, cadeia ICP-Brasil,
// revogação e, se o arquivo for uma versão registrada na plataforma, os signatários. Fica
// registrado o resultado com data e hora.
export async function POST(req: NextRequest) {
  const dados = await req.formData().catch(() => null);
  const arquivo = dados?.get("arquivo");
  if (!(arquivo instanceof File) || arquivo.size === 0) return NextResponse.json({ erro: "Envie um arquivo PDF." }, { status: 400 });
  if (arquivo.size > LIMITE) return NextResponse.json({ erro: "O arquivo passa de 15 MB." }, { status: 413 });
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) return NextResponse.json({ erro: "O arquivo não é um PDF." }, { status: 400 });

  const resultado = await verificarPdf(bytes);
  const supabase = await createClient();
  const { data: registro } = await supabase.rpc("versao_por_hash", { p_sha256: resultado.sha256 });
  // Assinatura avançada: o arquivo pode ser uma versão posterior que contém a assinada.
  const prefixos: unknown[] = [];
  if (!registro) {
    for (const a of resultado.assinaturas) {
      const parcial = hex(await sha256(bytes.subarray(0, a.bytesCobertos)));
      const { data } = await supabase.rpc("versao_por_hash", { p_sha256: parcial });
      if (data) { prefixos.push(data); break; }
    }
  }
  const { data: id } = await supabase.rpc("registrar_verificacao", {
    p_sha256: resultado.sha256, p_nome: arquivo.name, p_valido: resultado.valido, p_assinaturas: resultado.assinaturas.length,
    p_resultado: resultado as unknown as Record<string, unknown>,
  });
  return NextResponse.json({ ...resultado, registro: registro ?? prefixos[0] ?? null, registroExato: !!registro, verificacao: id, verificadoEm: new Date().toISOString() });
}
