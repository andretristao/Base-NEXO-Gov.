import type { Metadata } from "next";
import Link from "next/link";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarData, identificacao, rotuloPrazo, situacaoPrazo } from "@/lib/protocolo";
import { carregarConfiguracao, carregarPermissoes } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Prazos" };

type Item = { data: string; titulo: string; detalhe: string; href: string; feito: boolean };
const SEMANA = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

// Prazos dos documentos e das atividades do usuário e dos seus setores, em lista ou calendário.
export default async function Prazos({ params, searchParams }: PageProps<"/[orgao]/painel/prazos">) {
  const { orgao: slug } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const sp = await searchParams;
  const ler = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const mes = /^\d{4}-\d{2}$/.test(ler("mes")) ? ler("mes") : hoje.slice(0, 7);
  const visao = ler("visao") === "lista" ? "lista" : "calendario";
  const alcance = ler("alcance") === "eu" ? "eu" : "setores";

  const [config, permissoes] = await Promise.all([carregarConfiguracao(orgao.id), carregarPermissoes(orgao.id, usuario.id, papel)]);
  const meus = [permissoes.setorPrincipal, ...permissoes.setoresSecundarios].filter(Boolean) as string[];
  const [ano, m] = mes.split("-").map(Number);
  const primeiro = `${mes}-01`;
  const ultimo = new Date(Date.UTC(ano, m, 0)).toISOString().slice(0, 10);
  const supabase = await createClient();

  const filtroDoc = alcance === "eu" || !meus.length
    ? `responsavel_id.eq.${usuario.id}`
    : `responsavel_id.eq.${usuario.id},setor_id.in.(${meus.join(",")})`;
  const filtroAtiv = alcance === "eu" || !meus.length
    ? `responsavel_id.eq.${usuario.id}`
    : `responsavel_id.eq.${usuario.id},setor_id.in.(${meus.join(",")})`;
  const [{ data: docs }, { data: ativs }] = await Promise.all([
    supabase.from("documentos").select("id, tipo_id, numero, ano, assunto, prazo, setor_id")
      .eq("orgao_id", orgao.id).is("arquivado_em", null).is("publicado_em", null)
      .gte("prazo", primeiro).lte("prazo", ultimo).or(filtroDoc),
    supabase.from("documento_prazos").select("id, documento_id, descricao, vence_em, concluido_em, setor_id, documentos(tipo_id, numero, ano)")
      .eq("orgao_id", orgao.id).gte("vence_em", primeiro).lte("vence_em", ultimo).or(filtroAtiv),
  ]);
  const tipos = new Map(config.tipos.map((t) => [t.id, t.sigla]));
  const itens: Item[] = [
    ...(docs ?? []).map((d) => ({
      data: d.prazo as string, titulo: `${identificacao(tipos.get(d.tipo_id) ?? "", d.numero, d.ano)}: ${d.assunto}`,
      detalhe: "Prazo do documento", href: `/${slug}/painel/documentos/${d.id}`, feito: false,
    })),
    ...(ativs ?? []).map((a) => {
      const doc = a.documentos as unknown as { tipo_id: string; numero: number; ano: number } | null;
      return {
        data: a.vence_em as string, titulo: a.descricao as string,
        detalhe: doc ? identificacao(tipos.get(doc.tipo_id) ?? "", doc.numero, doc.ano) : "Atividade",
        href: `/${slug}/painel/documentos/${a.documento_id}`, feito: !!a.concluido_em,
      };
    }),
  ].sort((a, b) => a.data.localeCompare(b.data));
  const porDia = new Map<string, Item[]>();
  for (const i of itens) porDia.set(i.data, [...(porDia.get(i.data) ?? []), i]);

  const anterior = new Date(Date.UTC(ano, m - 2, 1)).toISOString().slice(0, 7);
  const proximo = new Date(Date.UTC(ano, m, 1)).toISOString().slice(0, 7);
  const qs = (extra: Record<string, string>) => `?${new URLSearchParams({ mes, visao, alcance, ...extra })}`;
  const nomeMes = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${primeiro}T12:00:00Z`));
  const rotuloMes = nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1);
  const deslocamento = (new Date(`${primeiro}T12:00:00Z`).getUTCDay() + 6) % 7;
  const totalDias = Number(ultimo.slice(8));
  const celulas = [...Array(deslocamento).fill(null), ...Array.from({ length: totalDias }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`)];
  while (celulas.length % 7) celulas.push(null);

  const Rotulo = ({ i }: { i: Item }) => {
    const sit = i.feito ? null : situacaoPrazo(i.data);
    return (
      <Link href={i.href} className={`block ${i.feito ? "line-through text-texto-suave" : sit === "vencido" ? "font-semibold text-erro" : ""}`}>
        {i.titulo}<span className="sr-only"> ({i.detalhe}{i.feito ? ", realizado" : sit ? `, ${rotuloPrazo[sit]}` : ""})</span>
      </Link>
    );
  };

  return (
    <>
      <h1 className="text-2xl font-bold">Prazos e atividades</h1>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        <nav aria-label="Visualização" className="flex gap-3">
          <Link href={qs({ visao: "calendario" })} aria-current={visao === "calendario" ? "page" : undefined} className={visao === "calendario" ? "font-bold" : ""}>Calendário</Link>
          <Link href={qs({ visao: "lista" })} aria-current={visao === "lista" ? "page" : undefined} className={visao === "lista" ? "font-bold" : ""}>Lista</Link>
        </nav>
        <nav aria-label="Alcance" className="flex gap-3">
          <Link href={qs({ alcance: "setores" })} aria-current={alcance === "setores" ? "page" : undefined} className={alcance === "setores" ? "font-bold" : ""}>Meus setores</Link>
          <Link href={qs({ alcance: "eu" })} aria-current={alcance === "eu" ? "page" : undefined} className={alcance === "eu" ? "font-bold" : ""}>Só comigo</Link>
        </nav>
        <nav aria-label="Mês" className="ml-auto flex items-center gap-3">
          <Link href={qs({ mes: anterior })}>‹ Anterior</Link>
          <strong>{rotuloMes}</strong>
          <Link href={qs({ mes: proximo })}>Próximo ›</Link>
        </nav>
      </div>

      {visao === "lista" ? (
        itens.length ? (
          <ul className="mt-6 space-y-2">
            {itens.map((i, n) => (
              <li key={n} className="rounded border border-borda p-3">
                <span className="font-semibold">{formatarData(`${i.data}T12:00:00-03:00`)}</span> · <span className="text-texto-suave">{i.detalhe}</span>
                <Rotulo i={i} />
              </li>
            ))}
          </ul>
        ) : <p className="mt-6 text-texto-suave">Nenhum prazo neste mês.</p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-left text-xs">
            <caption className="sr-only">Calendário de prazos de {nomeMes}</caption>
            <thead>
              <tr>{SEMANA.map((d) => <th key={d} scope="col" className="border border-borda bg-fundo-suave p-1 text-center">{d}</th>)}</tr>
            </thead>
            <tbody>
              {Array.from({ length: celulas.length / 7 }, (_, s) => (
                <tr key={s}>
                  {celulas.slice(s * 7, s * 7 + 7).map((dia, d) => (
                    <td key={d} className={`h-24 border border-borda p-1 align-top ${dia === hoje ? "bg-fundo-suave" : ""}`}>
                      {dia && (
                        <>
                          <span className={`block text-right ${dia === hoje ? "font-bold" : "text-texto-suave"}`}>{Number(dia.slice(8))}</span>
                          {(porDia.get(dia) ?? []).map((i, n) => <Rotulo key={n} i={i} />)}
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
