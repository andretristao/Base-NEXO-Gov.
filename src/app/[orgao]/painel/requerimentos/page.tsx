import type { Metadata } from "next";
import Link from "next/link";
import { rotuloPrazo, type ItemMeusProtocolos } from "@/lib/central";
import { carregarCarta, carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Meus requerimentos" };

// Requerimento pessoal do servidor (req. 184-189): usa a Central de Atendimento, com
// serviços só para servidores, comprovante imediato e conteúdo restrito ao setor responsável.
export default async function MeusRequerimentos({ params }: PageProps<"/[orgao]/painel/requerimentos">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug);
  const [carta, { perfil }] = await Promise.all([carregarCarta(orgao.id), carregarUsuarioCentral(orgao.id)]);
  const servicos = carta.servicos.filter((s) => s.publico_alvo === "servidores" && s.situacao === "ativo");
  const nomeSetor = new Map(carta.setores.map((s) => [s.id, s.nome]));
  const supabase = await createClient();
  const { data } = await supabase.rpc("central_meus_protocolos", { p_orgao: orgao.id });
  const meus = (data ?? []) as ItemMeusProtocolos[];
  const central = `/${slug}/central`;

  return (
    <>
      <h1 className="text-2xl font-bold">Meus requerimentos</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Requerimentos pessoais (férias, licenças, declarações e outros) vão direto ao setor responsável. Só você e esse setor
        veem o conteúdo. O acompanhamento, as mensagens e o comprovante ficam na Central de Atendimento.
      </p>
      {!perfil && (
        <p role="status" className="mt-4 rounded border-l-4 border-orgao bg-fundo-suave p-3">
          Antes do primeiro requerimento, <Link href={`${central}/cadastro?proximo=${encodeURIComponent(`/${slug}/painel/requerimentos`)}`}>complete seu cadastro de requerente</Link> (nome, CPF e endereço).
        </p>
      )}

      <section aria-labelledby="t-novos" className="mt-6">
        <h2 id="t-novos" className="text-xl font-semibold">Novo requerimento</h2>
        {servicos.length ? (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {servicos.map((s) => (
              <li key={s.id} className="rounded border border-borda p-4">
                <Link href={`${central}/solicitar/${s.id}`} className="font-semibold">{s.nome}</Link>
                {s.descricao && <p className="mt-1 text-sm">{s.descricao}</p>}
                <p className="mt-2 text-sm text-texto-suave">
                  {s.setor_id ? nomeSetor.get(s.setor_id) ?? "" : "Setor do assunto"} · {rotuloPrazo(s.prazo_dias, s.prazo_uteis)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-texto-suave">
            Nenhum requerimento pessoal configurado. A administração cadastra em Configurar protocolo › Carta de Serviços,
            com “Quem pode solicitar: só servidores”.
          </p>
        )}
      </section>

      <section aria-labelledby="t-meus" className="mt-8">
        <h2 id="t-meus" className="text-xl font-semibold">Meus pedidos</h2>
        {meus.length ? (
          <table className="mt-3 w-full border-collapse text-left text-sm">
            <caption className="sr-only">Requerimentos e protocolos em meu nome</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Protocolo</th>
                <th scope="col" className="pr-3">Assunto</th>
                <th scope="col" className="pr-3">Situação</th>
                <th scope="col" className="pr-3">Setor</th>
                <th scope="col">Última movimentação</th>
              </tr>
            </thead>
            <tbody>
              {meus.map((p) => (
                <tr key={p.id} className="border-b border-borda">
                  <td className="py-2 pr-3"><Link href={`${central}/protocolos/${p.id}`} className="font-semibold">{p.protocolo}</Link></td>
                  <td className="pr-3">{p.assunto}</td>
                  <td className="pr-3">{p.concluido ? `Concluído (${p.situacao})` : p.situacao}</td>
                  <td className="pr-3">{p.setor ?? "—"}</td>
                  <td>{formatarDataHora(p.ultima_movimentacao ?? p.criado_em)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-2 text-texto-suave">Você ainda não fez requerimentos.</p>}
      </section>
    </>
  );
}
