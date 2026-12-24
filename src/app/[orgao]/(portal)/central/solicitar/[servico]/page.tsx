import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Antirrobo } from "@/components/Antirrobo";
import { Campo, CampoTexto, Formulario } from "@/components/Formulario";
import { PreencherFormulario } from "@/components/formularios/PreencherFormulario";
import { turnstileSiteKey } from "@/lib/antiabuso";
import { aceitaOnline, formatarDocumentoPessoa, rotuloPrazo } from "@/lib/central";
import { carregarServico, carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { carregarFormulario } from "@/lib/formularios-dados";
import { carregarExigencias } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { solicitarServico } from "../../actions";

export const metadata: Metadata = { title: "Solicitar serviço" };

export default async function SolicitarServico({ params }: PageProps<"/[orgao]/central/solicitar/[servico]">) {
  const { orgao: slug, servico: id } = await params;
  const orgao = await exigirOrgao(slug);
  const aqui = `/${slug}/central/solicitar/${id}`;
  const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
  if (!usuario) redirect(`/${slug}/central/entrar?proximo=${encodeURIComponent(aqui)}`);
  if (!perfil) redirect(`/${slug}/central/cadastro?proximo=${encodeURIComponent(aqui)}`);
  const servico = await carregarServico(orgao.id, id);
  if (!servico || !aceitaOnline(servico)) notFound();
  const supabase = await createClient();
  const { data: formularioId } = await supabase.rpc("formulario_para", { p_servico: servico.id, p_assunto: null, p_tipo: servico.tipo_id });
  const formulario = formularioId ? await carregarFormulario(orgao.id, formularioId as string) : null;
  const exigencias = servico.assunto_id ? (await carregarExigencias(orgao.id)).filter((e) => e.assunto_id === servico.assunto_id) : [];

  return (
    <>
      <nav aria-label="Você está em" className="text-sm">
        <Link href={`/${slug}/central`}>Central de Atendimento</Link> › <Link href={`/${slug}/central/servicos/${id}`}>{servico.nome}</Link>
      </nav>
      <h1 className="mt-2 text-2xl font-bold">Solicitar: {servico.nome}</h1>
      <p className="mt-1 text-texto-suave">Prazo para atendimento: {rotuloPrazo(servico.prazo_dias, servico.prazo_uteis)}.</p>

      <section aria-labelledby="t-requerente" className="mt-5 max-w-3xl rounded border border-borda bg-fundo-suave p-4">
        <h2 id="t-requerente" className="font-semibold">Requerente</h2>
        <p>{perfil.nome} · {perfil.tipo === "pj" ? "CNPJ" : "CPF"} {formatarDocumentoPessoa(perfil.documento)} · {perfil.email}</p>
        <p className="text-sm"><Link href={`/${slug}/central/cadastro`}>Corrigir meus dados</Link></p>
      </section>

      {servico.documentos_necessarios && (
        <section aria-labelledby="t-docs" className="mt-5 max-w-3xl">
          <h2 id="t-docs" className="font-semibold">Documentos que você deve anexar</h2>
          <p className="whitespace-pre-line">{servico.documentos_necessarios}</p>
        </section>
      )}

      <Formulario acao={solicitarServico} botao="Enviar solicitação" className="mt-6 max-w-3xl space-y-5">
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="servico" value={servico.id} />
        <Campo id="assunto" rotulo="Resumo (opcional)" maxLength={200} ajuda={`Se ficar em branco, usamos “${servico.nome}”.`} />
        {formulario && (
          <fieldset className="rounded border border-borda p-4">
            <legend className="px-1 text-lg font-semibold">{formulario.nome}</legend>
            {formulario.descricao && <p className="mb-3 text-texto-suave">{formulario.descricao}</p>}
            <PreencherFormulario campos={formulario.campos} publico="externo"
              contexto={{ nome: perfil.nome, documento: perfil.documento, email: perfil.email, hoje: new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) }} />
          </fieldset>
        )}
        <CampoTexto id="descricao" rotulo="Descreva sua solicitação *" required minLength={10} maxLength={10000} rows={8}
          ajuda="Informe o que precisa, dados de matrícula ou benefício, se houver, e como prefere ser contatado." />
        {exigencias.length > 0 && (
          <fieldset className="space-y-3 rounded border border-borda p-4">
            <legend className="px-1 font-semibold">Documentos exigidos</legend>
            {exigencias.map((e) => (
              <div key={e.id}>
                <label htmlFor={`exig_${e.id}`} className="block font-semibold">{e.nome}{e.obrigatorio ? " *" : " (opcional)"}</label>
                <p id={`exig_${e.id}-ajuda`} className="text-sm text-texto-suave">
                  {e.orientacao ? `${e.orientacao} ` : ""}{e.extensoes.length ? `Formatos: ${e.extensoes.join(", ")}.` : ""}
                </p>
                <input id={`exig_${e.id}`} name={`exig_${e.id}`} type="file" multiple required={e.obrigatorio}
                  aria-describedby={`exig_${e.id}-ajuda`} className="mt-1 block"
                  accept={e.extensoes.length ? e.extensoes.map((x) => `.${x}`).join(",") : undefined} />
              </div>
            ))}
          </fieldset>
        )}
        <div>
          <label htmlFor="arquivo" className="block font-semibold">{exigencias.length ? "Outros anexos" : "Anexos"}</label>
          <p id="arquivo-ajuda" className="text-sm text-texto-suave">PDF, imagens ou documentos de texto. Até 10 arquivos de 4 MB, somando no máximo 4,5 MB por envio.</p>
          <input id="arquivo" name="arquivo" type="file" multiple aria-describedby="arquivo-ajuda" className="mt-1 block"
            accept=".pdf,.png,.jpg,.jpeg,.odt,.doc,.docx,.txt" />
        </div>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="declaracao" className="mt-1" required />
          <span>Declaro que as informações e os documentos enviados são verdadeiros.</span>
        </label>
        <Antirrobo chave={turnstileSiteKey} />
      </Formulario>
    </>
  );
}
