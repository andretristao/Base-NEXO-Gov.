import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarioMes } from "@/components/CalendarioMes";
import { Icone } from "@/components/Icone";
import { formatarDia, ROTULO_PAPEL_EXTERNO, type ItemMeusProtocolos, type ProtocoloRepresentado } from "@/lib/central";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Meus protocolos" };

export default async function MeusProtocolos({ params, searchParams }: PageProps<"/[orgao]/central/protocolos">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const { ordem, situacao, visao: visaoBruta, mes: mesBruto } = await searchParams;
  const visao = visaoBruta === "calendario" ? "calendario" : "lista";
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const mes = typeof mesBruto === "string" && /^\d{4}-\d{2}$/.test(mesBruto) ? mesBruto : hoje.slice(0, 7);
  const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
  if (!usuario) redirect(`/${slug}/central/entrar?proximo=${encodeURIComponent(`/${slug}/central/protocolos`)}`);

  const supabase = await createClient();
  const [{ data }, { data: representados }] = await Promise.all([
    supabase.rpc("central_meus_protocolos", { p_orgao: orgao.id }),
    supabase.rpc("central_protocolos_representados", { p_orgao: orgao.id }),
  ]);
  const acompanho = (representados ?? []) as ProtocoloRepresentado[];
  let lista = (data ?? []) as ItemMeusProtocolos[];
  if (situacao === "andamento") lista = lista.filter((p) => !p.concluido);
  if (situacao === "concluidos") lista = lista.filter((p) => p.concluido);
  if (ordem === "movimentacao") {
    lista = [...lista].sort((a, b) => (b.ultima_movimentacao ?? b.criado_em).localeCompare(a.ultima_movimentacao ?? a.criado_em));
  } else {
    lista = [...lista].sort((a, b) => b.protocolo.localeCompare(a.protocolo));
  }
  const campo = "mt-1 rounded border border-borda bg-fundo px-3 py-2";
  // Mantém filtros ao trocar entre lista e calendário (req. 116).
  const qs = (extra: Record<string, string>) => `?${new URLSearchParams({
    ...(typeof situacao === "string" && situacao ? { situacao } : {}), ...(typeof ordem === "string" && ordem ? { ordem } : {}),
    visao, mes, ...extra,
  })}`;

  return (
    <>
      <nav aria-label="Você está em" className="text-sm"><Link href={`/${slug}/central`}>Central de Atendimento</Link></nav>
      <h1 className="mt-2 text-2xl font-bold">Meus protocolos</h1>
      <p className="mt-1 text-texto-suave">
        Solicitações em nome de {perfil?.nome ?? usuario.email}, abertas pela internet ou no atendimento presencial.
      </p>

      <form aria-label="Filtrar protocolos" className="mt-5 flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="situacao" className="block font-semibold">Situação</label>
          <select id="situacao" name="situacao" defaultValue={typeof situacao === "string" ? situacao : ""} className={campo}>
            <option value="">Todos</option>
            <option value="andamento">Em andamento</option>
            <option value="concluidos">Concluídos</option>
          </select>
        </div>
        <div>
          <label htmlFor="ordem" className="block font-semibold">Ordenar por</label>
          <select id="ordem" name="ordem" defaultValue={typeof ordem === "string" ? ordem : ""} className={campo}>
            <option value="">Número do protocolo</option>
            <option value="movimentacao">Última movimentação</option>
          </select>
        </div>
        <input type="hidden" name="visao" value={visao} />
        <button type="submit" className="botao-primario">Aplicar</button>
        <Link href={`/${slug}/central`} className="ml-auto">Solicitar outro serviço</Link>
      </form>

      <nav aria-label="Forma de visualização" className="mt-5 flex gap-2">
        {(["lista", "calendario"] as const).map((v) => (
          <Link key={v} href={qs({ visao: v })} aria-current={v === visao ? "page" : undefined}
            className={`rounded border px-3 py-1 no-underline ${v === visao ? "border-primaria bg-primaria text-white" : "border-borda"}`}>
            {v === "lista" ? "Lista" : "Calendário de prazos"}
          </Link>
        ))}
      </nav>

      {visao === "calendario" ? (
        <CalendarioMes mes={mes} titulo="Prazos dos meus protocolos" hrefMes={(m) => qs({ mes: m })}
          itens={lista.filter((p) => p.vence_em && !p.concluido).map((p) => ({
            data: p.vence_em!, titulo: p.protocolo, detalhe: p.assunto, href: `/${slug}/central/protocolos/${p.id}`, vencido: p.vence_em! < hoje,
          }))} />
      ) : lista.length ? (
        <table className="mt-6 w-full border-collapse text-left text-sm">
          <caption className="text-left font-semibold">{lista.length} protocolo{lista.length === 1 ? "" : "s"}</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Protocolo</th>
              <th scope="col" className="pr-3">Assunto</th>
              <th scope="col" className="pr-3">Situação</th>
              <th scope="col" className="pr-3">Setor</th>
              <th scope="col" className="pr-3">Prazo</th>
              <th scope="col">Última movimentação</th>
            </tr>
          </thead>
          <tbody>
            {lista.map((p) => (
              <tr key={p.id} className="border-b border-borda align-top">
                <td className="py-2 pr-3">
                  <Link href={`/${slug}/central/protocolos/${p.id}`} className="font-semibold">{p.protocolo}</Link>
                  {p.anexos > 0 && (
                    <span className="ml-2 inline-flex items-center gap-0.5 text-texto-suave" title={`${p.anexos} anexo(s)`}>
                      <Icone nome="clipe" className="h-4 w-4" /><span className="sr-only">, </span>{p.anexos}<span className="sr-only"> anexo{p.anexos > 1 ? "s" : ""}</span>
                    </span>
                  )}
                  {p.vence_em && !p.concluido && (
                    <span className={`ml-2 inline-flex items-center gap-0.5 ${p.vence_em < hoje ? "font-semibold text-erro" : "text-texto-suave"}`} title="Tem prazo">
                      <Icone nome="relogio" className="h-4 w-4" /><span className="sr-only">, {p.vence_em < hoje ? "prazo vencido" : "tem prazo"}</span>
                    </span>
                  )}
                  {p.respostas_novas > 0 && (
                    <span className="ml-2 rounded bg-orgao px-2 py-0.5 text-xs font-semibold text-white">
                      {p.respostas_novas} resposta{p.respostas_novas > 1 ? "s" : ""} nova{p.respostas_novas > 1 ? "s" : ""}
                    </span>
                  )}
                </td>
                <td className="pr-3">{p.assunto}{p.servico && p.servico !== p.assunto && <span className="block text-texto-suave">{p.servico}</span>}</td>
                <td className="pr-3">{p.concluido ? `Concluído (${p.situacao})` : p.situacao}</td>
                <td className="pr-3">{p.setor ?? "—"}</td>
                <td className="pr-3">{p.vence_em && !p.concluido ? formatarDia(p.vence_em) : "—"}</td>
                <td>{formatarDataHora(p.ultima_movimentacao ?? p.criado_em)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-6">Nenhum protocolo por aqui. <Link href={`/${slug}/central`}>Veja os serviços disponíveis</Link>.</p>
      )}

      {acompanho.length > 0 && (
        <table className="mt-10 w-full border-collapse text-left text-sm">
          <caption className="text-left text-lg font-semibold">Protocolos que acompanho como procurador ou interessado</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Protocolo</th>
              <th scope="col" className="pr-3">Assunto</th>
              <th scope="col" className="pr-3">Requerente</th>
              <th scope="col" className="pr-3">Como</th>
              <th scope="col">Situação</th>
            </tr>
          </thead>
          <tbody>
            {acompanho.map((p) => (
              <tr key={`${p.id}-${p.papel}`} className="border-b border-borda align-top">
                <td className="py-2 pr-3"><Link href={`/${slug}/central/protocolos/${p.id}`} className="font-semibold">{p.protocolo}</Link></td>
                <td className="pr-3">{p.assunto}</td>
                <td className="pr-3">{p.representado}</td>
                <td className="pr-3">{ROTULO_PAPEL_EXTERNO[p.papel]}</td>
                <td>{p.concluido ? `Concluído (${p.situacao})` : p.situacao}{p.setor ? ` · ${p.setor}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
