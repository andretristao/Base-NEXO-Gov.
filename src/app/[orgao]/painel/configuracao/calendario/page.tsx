import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarData } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";
import { carregarFeriadosNacionais, excluirConfiguracao, salvarConfiguracao, salvarExpediente } from "../actions";

export const metadata: Metadata = { title: "Calendário e expediente" };

const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
const TIPOS = [
  { valor: "feriado", rotulo: "Feriado" },
  { valor: "ponto_facultativo", rotulo: "Ponto facultativo" },
  { valor: "recesso", rotulo: "Recesso" },
];
const rotuloTipo = Object.fromEntries(TIPOS.map((t) => [t.valor, t.rotulo]));

export default async function Calendario({ params, searchParams }: PageProps<"/[orgao]/painel/configuracao/calendario">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const f = await searchParams;
  const ler = (k: string) => (typeof f[k] === "string" ? (f[k] as string) : "");
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const ano = Number(ler("ano")) || Number(hoje.slice(0, 4));

  const supabase = await createClient();
  const [{ data: org }, { data: feriados }] = await Promise.all([
    supabase.from("orgaos").select("expediente_inicio, expediente_fim, dias_expediente").eq("id", orgao.id).single(),
    supabase.from("feriados").select("id, data, descricao, tipo").eq("orgao_id", orgao.id)
      .gte("data", `${ano}-01-01`).lte("data", `${ano}-12-31`).order("data"),
  ]);

  // Simulador: mostra como o sistema calcula um vencimento.
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(ler("inicio")) ? ler("inicio") : hoje;
  const dias = Number(ler("dias")) || 0;
  const uteis = ler("contagem") !== "corridos";
  let vencimento: string | null = null;
  if (dias > 0) {
    const { data } = await supabase.rpc("calcular_prazo", { p_orgao: orgao.id, p_inicio: inicio, p_dias: dias, p_uteis: uteis });
    vencimento = data as string | null;
  }
  const diasExpediente = (org?.dias_expediente as number[] | null) ?? [1, 2, 3, 4, 5];
  const ocultos = <><input type="hidden" name="orgao" value={slug} /><input type="hidden" name="tabela" value="feriados" /></>;

  return (
    <>
      <h1 className="text-2xl font-bold">Calendário institucional e expediente</h1>
      <p className="mt-1 text-texto-suave">
        Dias úteis, feriados, pontos facultativos e horário de funcionamento. Os prazos contados em dias úteis
        (protocolo, e-SIC, atividades) usam este calendário.
      </p>

      <section aria-labelledby="titulo-expediente" className="mt-6 rounded border border-borda p-4">
        <h2 id="titulo-expediente" className="text-xl font-semibold">Expediente</h2>
        <Formulario acao={salvarExpediente} botao="Salvar expediente" className="mt-3 space-y-4">
          <input type="hidden" name="orgao" value={slug} />
          <div className="grid max-w-md gap-4 sm:grid-cols-2">
            <Campo id="expediente_inicio" rotulo="Abre às" type="time" defaultValue={String(org?.expediente_inicio ?? "08:00").slice(0, 5)} required />
            <Campo id="expediente_fim" rotulo="Fecha às" type="time" defaultValue={String(org?.expediente_fim ?? "17:00").slice(0, 5)} required />
          </div>
          <fieldset>
            <legend className="font-semibold">Dias com expediente</legend>
            <div className="mt-1 flex flex-wrap gap-4">
              {DIAS.map((d, i) => (
                <label key={d} className="flex items-center gap-2">
                  <input type="checkbox" name="dias_expediente" value={i + 1} defaultChecked={diasExpediente.includes(i + 1)} /> {d}
                </label>
              ))}
            </div>
          </fieldset>
        </Formulario>
      </section>

      <section aria-labelledby="titulo-feriados" className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="titulo-feriados" className="text-xl font-semibold">Feriados e pontos facultativos de {ano}</h2>
          <form method="get" className="flex items-end gap-2">
            <Campo id="ano" rotulo="Ano" type="number" min={2020} max={2100} defaultValue={ano} />
            <button type="submit" className="rounded border border-borda px-3 py-2 font-semibold">Ver</button>
          </form>
        </div>
        <Formulario acao={carregarFeriadosNacionais} botao={`Carregar feriados nacionais de ${ano}`}
          classeBotao="mt-3 rounded border border-borda px-4 py-2 font-semibold" className="mt-2">
          <input type="hidden" name="orgao" value={slug} />
          <input type="hidden" name="ano" value={ano} />
        </Formulario>
        {(feriados ?? []).length ? (
          <table className="mt-4 w-full max-w-3xl border-collapse text-left text-sm">
            <caption className="sr-only">Dias sem expediente em {ano}</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Data</th>
                <th scope="col" className="pr-3">Descrição</th>
                <th scope="col" className="pr-3">Tipo</th>
                <th scope="col"><span className="sr-only">Ação</span></th>
              </tr>
            </thead>
            <tbody>
              {feriados!.map((d) => (
                <tr key={d.id} className="border-b border-borda">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatarData(`${d.data}T12:00:00-03:00`)}</td>
                  <td className="pr-3">{d.descricao}</td>
                  <td className="pr-3">{rotuloTipo[d.tipo] ?? d.tipo}</td>
                  <td>
                    <Formulario acao={excluirConfiguracao} botao={<>Excluir<span className="sr-only"> {d.descricao}</span></>}
                      classeBotao="text-erro underline" className="flex items-center">
                      {ocultos}
                      <input type="hidden" name="id" value={d.id} />
                    </Formulario>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-3 text-texto-suave">Nenhuma data cadastrada para {ano}.</p>}

        <h3 className="mt-6 text-lg font-semibold">Incluir data</h3>
        <Formulario acao={salvarConfiguracao} botao="Incluir" className="mt-2 grid max-w-3xl items-end gap-3 sm:grid-cols-[10rem_1fr_12rem_auto]">
          {ocultos}
          <Campo id="data" rotulo="Data" type="date" required />
          <Campo id="descricao" rotulo="Descrição" required placeholder="Ex.: Aniversário do município" />
          <CampoSelecao id="tipo" rotulo="Tipo" opcoes={TIPOS} defaultValue="feriado" />
        </Formulario>
      </section>

      <section aria-labelledby="titulo-simulador" className="mt-8 rounded border border-borda bg-fundo-suave p-4">
        <h2 id="titulo-simulador" className="text-xl font-semibold">Simular um prazo</h2>
        <form method="get" className="mt-3 grid max-w-3xl items-end gap-3 sm:grid-cols-4">
          <input type="hidden" name="ano" value={ano} />
          <Campo id="inicio" rotulo="A partir de" type="date" defaultValue={inicio} />
          <Campo id="dias" rotulo="Quantidade de dias" type="number" min={1} max={365} defaultValue={dias || ""} required />
          <CampoSelecao id="contagem" rotulo="Contagem" defaultValue={uteis ? "uteis" : "corridos"}
            opcoes={[{ valor: "uteis", rotulo: "Dias úteis" }, { valor: "corridos", rotulo: "Dias corridos" }]} />
          <button type="submit" className="botao-primario">Calcular</button>
        </form>
        {vencimento && (
          <p role="status" className="mt-3 font-semibold">
            {dias} dia(s) {uteis ? "úteis" : "corridos"} a partir de {formatarData(`${inicio}T12:00:00-03:00`)}: vence em {formatarData(`${vencimento}T12:00:00-03:00`)}.
          </p>
        )}
      </section>
    </>
  );
}
