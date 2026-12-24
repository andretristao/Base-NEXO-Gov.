"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { conferirHumano } from "@/lib/antiabuso";
import { exigirOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

// Resposta do destinatário externo pelo link pessoal do ofício (req. 082, 083).
export async function responderOficio(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = String(dados.get("orgao") ?? "");
  await exigirOrgao(slug);
  const humano = await conferirHumano(dados);
  if (humano) return { erro: humano };
  const token = String(dados.get("token") ?? "");
  const texto = String(dados.get("texto") ?? "").trim();
  if (texto.length < 2) return { erro: "Escreva a resposta." };
  if (texto.length > 20000) return { erro: "A resposta passou de 20 mil caracteres." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("oficio_responder", { p_token: token, p_texto: texto });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/oficio/${token}`);
  return { ok: "Resposta enviada. Ela já está no processo, com data e hora." };
}
