import type { Metadata } from "next";
import Link from "next/link";
import { Campo, Formulario } from "@/components/Formulario";
import { PaginaSimples } from "@/components/PaginaSimples";
import { destinoSeguro } from "@/lib/redirecionamento";
import { entrar } from "./actions";

export const metadata: Metadata = { title: "Entrar" };

export default async function Entrar({ searchParams }: PageProps<"/entrar">) {
  const busca = await searchParams;
  const proximo = destinoSeguro(busca.proximo);

  return (
    <PaginaSimples titulo="Acesso restrito">
      {busca.link === "invalido" && (
        <p role="alert" className="mb-4 font-semibold text-erro">O link do e-mail expirou ou já foi usado. Peça um novo em &quot;Esqueci minha senha&quot;.</p>
      )}
      <Formulario acao={entrar} botao="Entrar">
        <input type="hidden" name="proximo" value={proximo} />
        <Campo id="email" rotulo="E-mail" type="email" autoComplete="username" required />
        <Campo id="senha" rotulo="Senha" type="password" autoComplete="current-password" required />
      </Formulario>
      <p className="mt-4 text-sm"><Link href={`/entrar/recuperar?proximo=${encodeURIComponent(proximo)}`}>Esqueci minha senha</Link></p>
      <p className="mt-6 text-sm text-texto-suave">
        O acesso de servidores exige autenticação em dois fatores.
      </p>
      <p className="mt-2 text-sm">Não consegue entrar? <Link href="/suporte">Fale com o suporte técnico</Link>.</p>
    </PaginaSimples>
  );
}
