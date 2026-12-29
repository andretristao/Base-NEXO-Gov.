import type { Metadata } from "next";
import { configuracaoPsc } from "@/lib/assinatura/psc";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Campo, Formulario } from "@/components/Formulario";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { PainelAssinaturas, type ItemFila } from "../../../painel/assinaturas/PainelAssinaturas";
import { recusarAssinaturaCentral } from "../actions";

export const metadata: Metadata = { title: "Documentos para assinar" };

type Pedido = {
  id: string; documento_id: string; anexo_id: string | null; protocolo: string; tipo: string; assunto: string; anexo: string | null;
  funcao: string; modalidade: ItemFila["modalidade"]; situacao: "pendente" | "assinada" | "recusada" | "cancelada"; motivo: string | null;
  prazo: string | null; solicitado_em: string; concluido_em: string | null; na_vez: boolean; versao_id: string | null; sha256: string | null;
};

const SITUACAO = { pendente: "Pendente", assinada: "Assinada", recusada: "Recusada", cancelada: "Cancelada" } as const;

// Assinatura pelo signatário externo na Central (req. 062a, 139): o requerente, um procurador
// ou outro usuário externo assina com 2FA (avançada) ou certificado ICP-Brasil (qualificada).
export default async function AssinaturasCentral({ params }: PageProps<"/[orgao]/central/assinaturas">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
  const aqui = `/${slug}/central/assinaturas`;
  if (!usuario) redirect(`/${slug}/central/entrar?proximo=${encodeURIComponent(aqui)}`);
  if (!perfil) redirect(`/${slug}/central/cadastro?proximo=${encodeURIComponent(aqui)}`);

  const supabase = await createClient();
  const { data } = await supabase.rpc("central_minhas_assinaturas", { p_orgao: orgao.id });
  const pedidos = (data ?? []) as Pedido[];
  const pendentes = pedidos.filter((p) => p.situacao === "pendente");
  const historico = pedidos.filter((p) => p.situacao !== "pendente");
  const rotulo = (p: Pedido) => `${p.tipo} ${p.protocolo} · ${p.assunto}${p.anexo ? ` (anexo ${p.anexo})` : ""} · ${p.funcao}`;
  const sem2fa = !usuario.temFator2fa;
  const precisaVerificar = usuario.temFator2fa && usuario.aal !== "aal2";

  return (
    <>
      <nav aria-label="Você está em" className="text-sm"><Link href={`/${slug}/central`}>Central de Atendimento</Link></nav>
      <h1 className="mt-2 text-2xl font-bold">Documentos para assinar</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Pedidos de assinatura que o {orgao.nome_curto || orgao.nome} enviou para você. A assinatura fica registrada no documento,
        com data, hora e o código de verificação, e vale conforme a Lei nº 14.063/2020.
      </p>

      {pendentes.length > 0 && sem2fa && (
        <div role="alert" className="mt-5 max-w-3xl rounded border border-erro p-4">
          <p className="font-semibold">Para assinar, ative a verificação em duas etapas (2FA) na sua conta.</p>
          <p className="mt-1 text-sm">É o que garante que só você assina com a sua conta. Leva um minuto, com um aplicativo autenticador no celular.</p>
          <p className="mt-2"><Link href={`/conta/seguranca?proximo=${encodeURIComponent(aqui)}`}>Ativar a verificação em duas etapas</Link></p>
        </div>
      )}
      {pendentes.length > 0 && precisaVerificar && (
        <div role="alert" className="mt-5 max-w-3xl rounded border border-erro p-4">
          <p className="font-semibold">Confirme o código do autenticador para liberar a assinatura nesta sessão.</p>
          <p className="mt-2"><Link href={`/entrar/verificar?proximo=${encodeURIComponent(aqui)}`}>Informar o código</Link></p>
        </div>
      )}

      <section aria-labelledby="titulo-pendentes" className="mt-6">
        <h2 id="titulo-pendentes" className="text-xl font-semibold">Aguardando sua assinatura ({pendentes.length})</h2>
        {pendentes.length ? (
          <>
            <ul className="mt-3 space-y-3">
              {pendentes.map((p) => (
                <li key={p.id} className="rounded border border-borda p-4">
                  <p className="font-semibold">{rotulo(p)}</p>
                  <p className="text-sm text-texto-suave">
                    Pedido em {formatarDataHora(p.solicitado_em)}{p.prazo ? ` · prazo ${p.prazo.split("-").reverse().join("/")}` : ""}
                    {!p.na_vez && " · aguardando assinaturas anteriores"}
                  </p>
                  {p.versao_id
                    ? <p className="mt-1 text-sm"><a href={`${aqui}/${p.id}/pdf`} target="_blank" rel="noreferrer">Ler o PDF que será assinado</a>
                        <span className="block break-all text-texto-suave">SHA-256 {p.sha256}</span></p>
                    : <p className="mt-1 text-sm text-texto-suave">O PDF ainda está sendo preparado pelo órgão.</p>}
                  <details className="mt-2">
                    <summary className="cursor-pointer underline">Recusar<span className="sr-only"> {rotulo(p)}</span></summary>
                    <Formulario acao={recusarAssinaturaCentral} botao="Recusar assinatura" className="mt-2 max-w-xl space-y-2">
                      <input type="hidden" name="orgao" value={slug} />
                      <input type="hidden" name="solicitacao" value={p.id} />
                      <Campo id={`motivo-${p.id}`} name="motivo" rotulo="Motivo da recusa" required minLength={3} />
                    </Formulario>
                  </details>
                </li>
              ))}
            </ul>
            {!sem2fa && !precisaVerificar && (
              <PainelAssinaturas slug={slug} externo nuvem={configuracaoPsc().ativo}
                itens={pendentes.filter((p) => p.versao_id).map((p) => ({ id: p.id, rotulo: rotulo(p), modalidade: p.modalidade, naVez: p.na_vez }))} />
            )}
          </>
        ) : <PainelAssinaturas slug={slug} externo itens={[]} />}
      </section>

      {historico.length > 0 && (
        <section aria-labelledby="titulo-historico" className="mt-10">
          <h2 id="titulo-historico" className="text-xl font-semibold">Histórico</h2>
          <table className="mt-3 w-full border-collapse text-left text-sm">
            <caption className="sr-only">Pedidos de assinatura já encerrados</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Documento</th>
                <th scope="col" className="pr-3">Situação</th>
                <th scope="col">PDF</th>
              </tr>
            </thead>
            <tbody>
              {historico.map((p) => (
                <tr key={p.id} className="border-b border-borda align-top">
                  <td className="py-2 pr-3">{rotulo(p)}</td>
                  <td className="pr-3">{SITUACAO[p.situacao]}{p.concluido_em ? ` em ${formatarDataHora(p.concluido_em)}` : ""}{p.motivo ? ` · ${p.motivo}` : ""}</td>
                  <td>{p.situacao === "assinada" && p.versao_id ? <a href={`${aqui}/${p.id}/pdf`}>Baixar a versão assinada</a> : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
