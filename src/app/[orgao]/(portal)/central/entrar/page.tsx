import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Antirrobo } from "@/components/Antirrobo";
import { Campo, Formulario } from "@/components/Formulario";
import { turnstileSiteKey } from "@/lib/antiabuso";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { destinoSeguro } from "@/lib/redirecionamento";
import { criarContaCentral, entrarCentral } from "../actions";

export const metadata: Metadata = { title: "Entrar na Central de Atendimento" };

export default async function EntrarCentral({ params, searchParams }: PageProps<"/[orgao]/central/entrar">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const { proximo: bruto } = await searchParams;
  const proximo = destinoSeguro(bruto, `/${slug}/central`);
  const { usuario } = await carregarUsuarioCentral(orgao.id);
  if (usuario) redirect(proximo);

  const ocultos = <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="proximo" value={proximo} /></>;

  return (
    <>
      <h1 className="text-2xl font-bold">Central de Atendimento</h1>
      <p className="mt-1 max-w-2xl text-texto-suave">
        Use sua conta para solicitar serviços, responder ofícios e acompanhar seus protocolos na {orgao.nome}.
        Servidores usam a mesma conta: aqui você atua como pessoa, separado do seu setor.
      </p>

      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="t-entrar" className="rounded border border-borda p-5">
          <h2 id="t-entrar" className="text-xl font-semibold">Já tenho conta</h2>
          <Formulario acao={entrarCentral} botao="Entrar" className="mt-4 space-y-4">
            {ocultos}
            <Campo id="email" rotulo="E-mail" type="email" autoComplete="email" required />
            <Campo id="senha" rotulo="Senha" type="password" autoComplete="current-password" required />
            <Antirrobo chave={turnstileSiteKey} />
          </Formulario>
          <p className="mt-3 text-sm"><Link href={`/entrar/recuperar?proximo=${encodeURIComponent(`/${slug}/central`)}`}>Esqueci minha senha</Link></p>
        </section>

        <section aria-labelledby="t-criar" className="rounded border border-borda p-5">
          <h2 id="t-criar" className="text-xl font-semibold">Criar conta</h2>
          <Formulario acao={criarContaCentral} botao="Criar conta" className="mt-4 space-y-4">
            {ocultos}
            <Campo id="nome-novo" name="nome" rotulo="Nome completo" autoComplete="name" required />
            <Campo id="email-novo" name="email" rotulo="E-mail" type="email" autoComplete="email" required />
            <Campo id="senha-nova" name="senha" rotulo="Senha" type="password" autoComplete="new-password" minLength={10} required
              ajuda="Ao menos 10 caracteres. Use letras, números e símbolos." />
            <Campo id="senha2" rotulo="Repita a senha" type="password" autoComplete="new-password" minLength={10} required />
            <label className="flex items-start gap-2">
              <input type="checkbox" name="aceite" className="mt-1" required />
              <span>
                Li e aceito a <Link href={`/${slug}/privacidade`}>política de privacidade</Link>. Meus dados serão usados só
                para o atendimento das minhas solicitações (Lei nº 13.709/2018).
              </span>
            </label>
            <Antirrobo chave={turnstileSiteKey} />
          </Formulario>
        </section>
      </div>
    </>
  );
}
