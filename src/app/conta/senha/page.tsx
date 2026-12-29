import type { Metadata } from "next";
import { Campo, Formulario } from "@/components/Formulario";
import { PaginaSimples } from "@/components/PaginaSimples";
import { exigirUsuario } from "@/lib/dal";
import { destinoSeguro } from "@/lib/redirecionamento";
import { definirSenha } from "./actions";

export const metadata: Metadata = { title: "Definir senha" };

// Chegada do convite de servidor e da recuperação de senha (link do e-mail).
export default async function DefinirSenha({ searchParams }: PageProps<"/conta/senha">) {
  const busca = await searchParams;
  const proximo = destinoSeguro(busca.proximo);
  const usuario = await exigirUsuario("/conta/senha");
  const novo = busca.novo === "1";

  return (
    <PaginaSimples titulo={novo ? "Crie a sua senha" : "Defina uma nova senha"}>
      <p className="mb-4">Conta: <strong>{usuario.email}</strong>. Use pelo menos 10 caracteres.{novo ? " Em seguida você ativa a autenticação em dois fatores." : ""}</p>
      <Formulario acao={definirSenha} botao="Salvar senha">
        <input type="hidden" name="proximo" value={proximo} />
        <Campo id="senha" rotulo="Nova senha" type="password" autoComplete="new-password" minLength={10} required />
        <Campo id="senha2" rotulo="Repita a senha" type="password" autoComplete="new-password" minLength={10} required />
      </Formulario>
    </PaginaSimples>
  );
}
