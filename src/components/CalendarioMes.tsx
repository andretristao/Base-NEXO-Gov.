import Link from "next/link";

export type ItemCalendario = { data: string; titulo: string; href: string; detalhe?: string; vencido?: boolean };

const SEMANA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

// Calendário mensal acessível (tabela com cabeçalho dos dias e legenda) com navegação entre meses.
export function CalendarioMes({ mes, itens, hrefMes, titulo }: {
  mes: string; itens: ItemCalendario[]; hrefMes: (mes: string) => string; titulo: string;
}) {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const [ano, m] = mes.split("-").map(Number);
  const primeiro = `${mes}-01`;
  const ultimo = new Date(Date.UTC(ano, m, 0)).toISOString().slice(0, 10);
  const anterior = new Date(Date.UTC(ano, m - 2, 1)).toISOString().slice(0, 7);
  const proximo = new Date(Date.UTC(ano, m, 1)).toISOString().slice(0, 7);
  const nomeMes = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${primeiro}T12:00:00Z`));
  const deslocamento = (new Date(`${primeiro}T12:00:00Z`).getUTCDay() + 6) % 7;
  const celulas: (string | null)[] = [
    ...Array(deslocamento).fill(null),
    ...Array.from({ length: Number(ultimo.slice(8)) }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`),
  ];
  while (celulas.length % 7) celulas.push(null);
  const porDia = new Map<string, ItemCalendario[]>();
  for (const i of itens) porDia.set(i.data, [...(porDia.get(i.data) ?? []), i]);

  return (
    <div className="mt-6">
      <nav aria-label="Mês do calendário" className="flex items-center justify-end gap-3">
        <Link href={hrefMes(anterior)}>‹ Anterior</Link>
        <strong>{nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1)}</strong>
        <Link href={hrefMes(proximo)}>Próximo ›</Link>
      </nav>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-left text-xs">
          <caption className="sr-only">{titulo} em {nomeMes}</caption>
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
                        {(porDia.get(dia) ?? []).map((i, n) => (
                          <Link key={n} href={i.href} className={`block ${i.vencido ? "font-semibold text-erro" : ""}`}>
                            {i.titulo}<span className="sr-only">{i.detalhe ? ` (${i.detalhe})` : ""}{i.vencido ? ", vencido" : ""}</span>
                          </Link>
                        ))}
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {itens.length === 0 && <p className="mt-2 text-sm text-texto-suave">Nenhum prazo em aberto nos seus protocolos.</p>}
    </div>
  );
}
