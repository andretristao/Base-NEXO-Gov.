import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EnderecoCep } from "@/components/EnderecoCep";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { formatarDocumentoPessoa } from "@/lib/central";
import { carregarCarta, carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { destinoSeguro } from "@/lib/redirecionamento";
import { salvarCadastro } from "../actions";

export const metadata: Metadata = { title: "Meu cadastro na Central" };

export default async function CadastroCentral({ params, searchParams }: PageProps<"/[orgao]/central/cadastro">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const { proximo: bruto } = await searchParams;
  const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
  if (!usuario) redirect(`/${slug}/central/entrar?proximo=${encodeURIComponent(`/${slug}/central/cadastro`)}`);
  const { publicos } = await carregarCarta(orgao.id);
  const proximo = typeof bruto === "string" ? destinoSeguro(bruto, "") : "";

  return (
    <>
      <nav aria-label="Você está em" className="text-sm"><Link href={`/${slug}/central`}>Central de Atendimento</Link></nav>
      <h1 className="mt-2 text-2xl font-bold">{perfil ? "Meu cadastro" : "Complete seu cadastro"}</h1>
      <p className="mt-1 max-w-2xl text-texto-suave">
        {perfil
          ? "Mantenha seus dados atualizados para receber as respostas."
          : "Antes da primeira solicitação, informe seus dados. Eles identificam você nos protocolos."}
        {" "}Campos com * são obrigatórios.
      </p>

      <Formulario acao={salvarCadastro} botao={perfil ? "Salvar alterações" : "Concluir cadastro"} className="mt-6 max-w-3xl space-y-5">
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="proximo" value={proximo} />
        <fieldset>
          <legend className="font-semibold">Você é *</legend>
          <div className="mt-1 flex gap-6">
            <label className="flex items-center gap-2"><input type="radio" name="tipo" value="pf" defaultChecked={perfil?.tipo !== "pj"} /> Pessoa física</label>
            <label className="flex items-center gap-2"><input type="radio" name="tipo" value="pj" defaultChecked={perfil?.tipo === "pj"} /> Pessoa jurídica</label>
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo id="nome" rotulo="Nome completo ou razão social *" defaultValue={perfil?.nome ?? usuario.nome} autoComplete="name" required />
          <Campo id="documento" rotulo="CPF ou CNPJ *" defaultValue={formatarDocumentoPessoa(perfil?.documento)} inputMode="numeric" required
            ajuda="Só números ou com pontuação." />
          <div>
            <p className="block font-semibold">E-mail</p>
            <p className="mt-1 py-2">{usuario.email}</p>
          </div>
          <Campo id="telefone" rotulo="Telefone" type="tel" defaultValue={perfil?.telefone ?? ""} autoComplete="tel" />
          <CampoSelecao id="publico_id" rotulo="Seu vínculo com o órgão" vazio="Prefiro não informar"
            opcoes={publicos.filter((p) => p.ativo).map((p) => ({ valor: p.id, rotulo: p.nome }))} defaultValue={perfil?.publico_id ?? ""} />
        </div>
        <EnderecoCep inicial={perfil ?? undefined} />
        {!perfil && (
          <label className="flex items-start gap-2">
            <input type="checkbox" name="aceite" className="mt-1" required />
            <span>Autorizo o uso destes dados para o atendimento das minhas solicitações, conforme a <Link href={`/${slug}/privacidade`}>política de privacidade</Link>.</span>
          </label>
        )}
      </Formulario>
    </>
  );
}
