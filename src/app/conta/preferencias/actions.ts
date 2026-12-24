"use server";

import { revalidatePath } from "next/cache";
import type { EstadoFormulario } from "@/components/Formulario";
import { exigirUsuario } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

const data = (v: FormDataEntryValue | null) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function salvarPreferencias(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const usuario = await exigirUsuario("/conta/preferencias");
  const de = data(dados.get("afastado_de"));
  const ate = data(dados.get("afastado_ate"));
  if ((de && !ate) || (!de && ate)) return { erro: "Informe o início e o fim do afastamento, ou deixe os dois vazios." };
  if (de && ate && ate < de) return { erro: "O fim do afastamento é antes do início." };
  const supabase = await createClient();
  const { error } = await supabase.from("usuarios").update({
    telefone: String(dados.get("telefone") ?? "").trim() || null,
    afastado_de: de,
    afastado_ate: ate,
    afastamento_motivo: de ? String(dados.get("afastamento_motivo") ?? "") || null : null,
    notificar_novo_documento: dados.get("notificar_novo_documento") === "on",
    notificar_tramitacao: dados.get("notificar_tramitacao") === "on",
  }).eq("id", usuario.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath("/conta/preferencias");
  return { ok: "Preferências salvas." };
}
