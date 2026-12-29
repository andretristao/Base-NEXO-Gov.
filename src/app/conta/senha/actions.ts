"use server";

import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { destinoSeguro } from "@/lib/redirecionamento";
import { createClient } from "@/lib/supabase/server";

export async function definirSenha(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const senha = String(dados.get("senha") ?? "");
  const repetida = String(dados.get("senha2") ?? "");
  const proximo = destinoSeguro(dados.get("proximo"));
  if (senha.length < 10) return { erro: "A senha precisa ter pelo menos 10 caracteres." };
  if (senha !== repetida) return { erro: "As duas senhas não são iguais." };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { erro: "O link expirou. Peça um novo em Esqueci minha senha." };
  const { error } = await supabase.auth.updateUser({ password: senha });
  if (error) {
    if (/aal2|assurance/i.test(error.message)) {
      redirect(`/entrar/verificar?proximo=${encodeURIComponent(`/conta/senha?proximo=${encodeURIComponent(proximo)}`)}`);
    }
    if (/same|different/i.test(error.message)) return { erro: "Escolha uma senha diferente da anterior." };
    if (/weak|pwned|leaked/i.test(error.message)) return { erro: "Senha fraca ou conhecida em vazamentos. Escolha outra." };
    return { erro: "Não foi possível salvar a senha. Tente de novo." };
  }
  await supabase.rpc("registrar_evento", { p_orgao: null, p_acao: "senha_definida", p_detalhes: {} });
  // quem ainda não tem 2FA passa pelo cadastro do autenticador
  redirect(`/conta/seguranca?proximo=${encodeURIComponent(proximo)}`);
}
