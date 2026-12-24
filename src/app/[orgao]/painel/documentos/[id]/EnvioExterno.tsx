import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { formatarDataHora } from "@/lib/protocolo";
import { enviarOficioExterno, revogarEnvioOficio } from "../actions";

export type EnvioOficio = {
  id: string; destinatario_nome: string; destinatario_email: string; situacao: "pendente" | "enviado" | "falhou" | "revogado";
  erro: string | null; enviado_em: string | null; expira_em: string; primeiro_acesso_em: string | null; ultimo_acesso_em: string | null;
  acessos: number; respondido_em: string | null; criado_em: string;
};
export type RespostaOficio = { id: string; envio_id: string; autor_nome: string; texto: string; criado_em: string };
export type ContatoEnvio = { id: string; nome: string; email: string | null; organizacao: string | null };

const rotuloSituacao: Record<EnvioOficio["situacao"], string> = {
  pendente: "Enviando", enviado: "Entregue ao provedor", falhou: "Falhou", revogado: "Link revogado",
};

// Ofício eletrônico externo (req. 081-084): envio por e-mail com link pessoal, leitura e resposta.
export function EnvioExterno({ slug, documentoId, envios, respostas, contatos, podeEnviar, emailPronto }: {
  slug: string; documentoId: string; envios: EnvioOficio[]; respostas: RespostaOficio[]; contatos: ContatoEnvio[];
  podeEnviar: boolean; emailPronto: boolean;
}) {
  const agora = new Date().toISOString();
  return (
    <section aria-labelledby="titulo-envio-externo" className="mt-8 rounded border border-borda p-5">
      <h2 id="titulo-envio-externo" className="text-xl font-semibold">Envio eletrônico ao destinatário</h2>
      <p className="mt-1 text-sm text-texto-suave">
        O destinatário recebe um e-mail com um link pessoal, lê o documento com esta mesma numeração e responde pela página, sem criar conta.
        Ficam registrados o envio, cada acesso e as respostas.
      </p>

      {envios.length ? (
        <table className="mt-3 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Envios deste documento a destinatários externos</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Destinatário</th>
              <th scope="col" className="pr-3">Situação</th>
              <th scope="col" className="pr-3">Leitura</th>
              <th scope="col" className="pr-3">Resposta</th>
              <th scope="col"><span className="sr-only">Ações</span></th>
            </tr>
          </thead>
          <tbody>
            {envios.map((e) => {
              const ativo = (e.situacao === "enviado" || e.situacao === "pendente") && e.expira_em > agora;
              return (
                <tr key={e.id} className="border-b border-borda align-top">
                  <td className="py-2 pr-3">{e.destinatario_nome}<span className="block text-texto-suave">{e.destinatario_email}</span></td>
                  <td className="pr-3">
                    {e.situacao === "enviado" && !ativo ? "Link expirado" : rotuloSituacao[e.situacao]}
                    <span className="block text-texto-suave">{formatarDataHora(e.enviado_em ?? e.criado_em)}</span>
                    {e.erro && <span className="block text-erro">{e.erro}</span>}
                  </td>
                  <td className="pr-3">
                    {e.primeiro_acesso_em
                      ? <>Aberto em {formatarDataHora(e.primeiro_acesso_em)}<span className="block text-texto-suave">{e.acessos} {e.acessos === 1 ? "acesso" : "acessos"}, último em {formatarDataHora(e.ultimo_acesso_em!)}</span></>
                      : "Ainda não aberto"}
                  </td>
                  <td className="pr-3">{e.respondido_em ? `Respondido em ${formatarDataHora(e.respondido_em)}` : "—"}</td>
                  <td>
                    {podeEnviar && ativo && (
                      <Formulario acao={revogarEnvioOficio} botao={<>Revogar link<span className="sr-only"> de {e.destinatario_nome}</span></>} classeBotao="underline">
                        <input type="hidden" name="orgao" value={slug} />
                        <input type="hidden" name="id" value={documentoId} />
                        <input type="hidden" name="envio" value={e.id} />
                      </Formulario>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="mt-2 text-texto-suave">Ainda não enviado eletronicamente.</p>}

      {respostas.length > 0 && (
        <div className="mt-4">
          <h3 className="font-semibold">Respostas recebidas pelo link</h3>
          <ul className="mt-2 space-y-3">
            {respostas.map((r) => (
              <li key={r.id} className="rounded bg-fundo-suave p-3">
                <p className="text-sm text-texto-suave">{r.autor_nome} · {formatarDataHora(r.criado_em)}</p>
                <p className="mt-1 whitespace-pre-line">{r.texto}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {podeEnviar && (
        emailPronto ? (
          <details className="mt-4">
            <summary className="cursor-pointer font-semibold">Enviar por e-mail</summary>
            <Formulario acao={enviarOficioExterno} botao="Enviar" className="mt-2 grid max-w-3xl gap-3 sm:grid-cols-2">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="id" value={documentoId} />
              {contatos.length > 0 && (
                <div className="sm:col-span-2">
                  <CampoSelecao id="envio-contato" name="contato_id" rotulo="Da base de contatos" vazio="Digitar nome e e-mail abaixo" defaultValue=""
                    opcoes={contatos.map((c) => ({ valor: c.id, rotulo: `${c.nome}${c.organizacao ? ` · ${c.organizacao}` : ""} <${c.email}>` }))} />
                </div>
              )}
              <Campo id="envio-nome" name="nome" rotulo="Nome do destinatário" ajuda={contatos.length ? "Deixe em branco para usar o do contato." : undefined} />
              <Campo id="envio-email" name="email" rotulo="E-mail do destinatário" type="email" autoComplete="off" />
            </Formulario>
          </details>
        ) : (
          <p className="mt-4 text-sm text-texto-suave">O envio por e-mail ainda não foi configurado no servidor.</p>
        )
      )}
    </section>
  );
}
