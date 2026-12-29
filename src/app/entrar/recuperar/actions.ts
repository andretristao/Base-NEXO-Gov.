"use server";

import type { EstadoFormulario } from "@/components/Formulario";
import { createClient } from "@/lib/supabase/server";
import { destinoSeguro } from "@/lib/redirecionamento";
import { origemAtual } from "@/lib/verificacao";

export async function pedirRecuperacao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const email = String(dados.get("email") ?? "").trim().toLowerCase();
  const proximo = destinoSeguro(dados.get("proximo"));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { erro: "Informe um e-mail válido." };
  const supabase = await createClient();
  const origem = await origemAtual();
  await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origem}/auth/confirmar?senha=1&proximo=${encodeURIComponent(proximo)}`,
  });
  // mesma resposta exista ou não a conta, para não revelar quem tem cadastro
  return { ok: "Se houver uma conta com esse e-mail, enviamos um link para criar uma nova senha. Confira também a caixa de spam." };
}
