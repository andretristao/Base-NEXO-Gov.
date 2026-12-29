import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Formulario } from "@/components/Formulario";
import { PaginaSimples } from "@/components/PaginaSimples";
import { destinoSeguro } from "@/lib/redirecionamento";
import { pedirRecuperacao } from "./actions";

export const metadata: Metadata = { title: "Recuperar senha" };

export default async function Recuperar({ searchParams }: PageProps<"/entrar/recuperar">) {
  const proximo = destinoSeguro((await searchParams).proximo);
  return (
    <PaginaSimples titulo="Recuperar senha">
      <p className="mb-4">Informe o e-mail da sua conta. Enviaremos um link para você criar uma nova senha.</p>
      <Formulario acao={pedirRecuperacao} botao="Enviar link">
        <input type="hidden" name="proximo" value={proximo} />
        <Campo id="email" rotulo="E-mail" type="email" autoComplete="email" required />
      </Formulario>
      <p className="mt-6 text-sm"><Link href={`/entrar?proximo=${encodeURIComponent(proximo)}`}>Voltar para o acesso</Link></p>
    </PaginaSimples>
  );
}
