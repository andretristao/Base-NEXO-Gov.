import type { Metadata } from "next";
import { Antirrobo } from "@/components/Antirrobo";
import { CampoTexto, Formulario } from "@/components/Formulario";
import { TextoRico } from "@/components/TextoRico";
import { turnstileSiteKey } from "@/lib/antiabuso";
import { exigirOrgao } from "@/lib/dal";
import { formatarData, formatarDataHora, identificacao } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { responderOficio } from "./actions";

// O link é pessoal: não indexar e não repassar o endereço a outros sites.
export const metadata: Metadata = { title: "Documento recebido", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Oficio = {
  envio: string; destinatario: string; tipo: string; sigla: string; numero: number; ano: number; protocolo: string;
  assunto: string; texto: string | null; destinatario_documento: string | null; criado_em: string; codigo_verificador: string | null;
  pode_responder: boolean; respostas: { texto: string; criado_em: string }[];
};

// Página do destinatário externo do ofício eletrônico (req. 081-084).
export default async function OficioRecebido({ params }: PageProps<"/[orgao]/oficio/[token]">) {
  const { orgao: slug, token } = await params;
  const orgao = await exigirOrgao(slug);
  const supabase = await createClient();
  const { data } = await supabase.rpc("oficio_acessar", { p_token: token });
  const oficio = data as Oficio | null;

  if (!oficio) {
    return (
      <>
        <h1 className="text-2xl font-bold">Link indisponível</h1>
        <p className="mt-3 max-w-2xl">
          Este link de acesso não existe, expirou ou foi revogado pelo órgão. Se você precisa do documento, entre em contato com {orgao.nome}
          {orgao.email_contato ? <> pelo e-mail <a href={`mailto:${orgao.email_contato}`}>{orgao.email_contato}</a></> : null}
          {orgao.telefone ? <> ou pelo telefone {orgao.telefone}</> : null}.
        </p>
      </>
    );
  }

  return (
    <>
      <p className="text-texto-suave">Documento enviado a {oficio.destinatario}</p>
      <h1 className="mt-1 text-2xl font-bold">{oficio.tipo} · {identificacao(oficio.sigla, oficio.numero, oficio.ano)}</h1>
      <p className="mt-2 text-lg">{oficio.assunto}</p>
      <dl className="mt-4 grid gap-3 rounded border border-borda p-4 sm:grid-cols-4">
        <div><dt className="text-sm text-texto-suave">Órgão</dt><dd>{orgao.nome}</dd></div>
        <div><dt className="text-sm text-texto-suave">Protocolo</dt><dd>{oficio.protocolo}</dd></div>
        <div><dt className="text-sm text-texto-suave">Data</dt><dd>{formatarData(oficio.criado_em)}</dd></div>
        <div><dt className="text-sm text-texto-suave">Destinatário</dt><dd>{oficio.destinatario_documento || oficio.destinatario}</dd></div>
      </dl>

      <section aria-labelledby="titulo-texto" className="mt-8">
        <h2 id="titulo-texto" className="text-xl font-semibold">Texto</h2>
        {oficio.texto ? <TextoRico texto={oficio.texto} className="mt-3 max-w-3xl" /> : <p className="mt-2 text-texto-suave">Sem texto.</p>}
        {oficio.codigo_verificador && (
          <p className="mt-4 text-sm text-texto-suave">
            Autenticidade: <a href={`/verificar?codigo=${encodeURIComponent(oficio.codigo_verificador)}`}>verificar o código {oficio.codigo_verificador}</a>
          </p>
        )}
      </section>

      <section aria-labelledby="titulo-resposta" className="mt-8">
        <h2 id="titulo-resposta" className="text-xl font-semibold">Sua resposta</h2>
        {oficio.respostas.length > 0 && (
          <ul className="mt-3 space-y-3">
            {oficio.respostas.map((r, i) => (
              <li key={i} className="rounded bg-fundo-suave p-3">
                <p className="text-sm text-texto-suave">Enviada em {formatarDataHora(r.criado_em)}</p>
                <p className="mt-1 whitespace-pre-line">{r.texto}</p>
              </li>
            ))}
          </ul>
        )}
        {oficio.pode_responder ? (
          <Formulario acao={responderOficio} botao="Enviar resposta" className="mt-3 max-w-3xl space-y-3">
            <input type="hidden" name="orgao" value={slug} />
            <input type="hidden" name="token" value={token} />
            <CampoTexto id="texto" rotulo="Resposta ao órgão" rows={8} required minLength={2} maxLength={20000}
              ajuda="A resposta entra no processo com data e hora e fica visível a você nesta página." />
            <Antirrobo chave={turnstileSiteKey} />
          </Formulario>
        ) : <p className="mt-2 text-texto-suave">Este documento não recebe mais respostas.</p>}
      </section>
    </>
  );
}
