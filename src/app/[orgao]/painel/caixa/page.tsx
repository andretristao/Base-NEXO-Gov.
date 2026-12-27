import type { Metadata } from "next";
import Link from "next/link";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarData, identificacao, rotuloPrazo, situacaoPrazo, tempoDecorrido } from "@/lib/protocolo";
import { carregarConfiguracao, carregarLotacao, carregarPermissoes } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Caixa de entrada" };

const ABAS = [
  { valor: "comigo", rotulo: "Comigo" },
  { valor: "setor", rotulo: "Meu setor" },
  { valor: "ciencia", rotulo: "Circulares e encaminhados" },
  { valor: "prazos", rotulo: "Prazos" },
  { valor: "enviados", rotulo: "Criados por mim" },
] as const;
type Aba = (typeof ABAS)[number]["valor"];

// Data de hoje em Brasília (AAAA-MM-DD), para o arquivamento automático das circulares.
function hojeBrasilia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

const CAMPOS = "id, protocolo, numero, ano, identificador, assunto, tipo_id, setor_id, responsavel_id, prazo, prioridade, nivel_acesso, atualizado_em, publicado_em, arquivado_em";

type Linha = {
  id: string; protocolo: string; numero: number; ano: number; identificador: string | null; assunto: string; tipo_id: string;
  setor_id: string | null; responsavel_id: string | null; prazo: string | null; prioridade: string;
  nivel_acesso: string; atualizado_em: string; publicado_em: string | null; arquivado_em: string | null;
};

export default async function CaixaEntrada({ params, searchParams }: PageProps<"/[orgao]/painel/caixa">) {
  const { orgao: slug } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const { aba: abaBruta, setor: setorBruto, situacao: situacaoBruta } = await searchParams;
  const aba: Aba = ABAS.some((a) => a.valor === abaBruta) ? (abaBruta as Aba) : "comigo";

  const [config, lotacaoBase, permissoes] = await Promise.all([
    carregarConfiguracao(orgao.id), carregarLotacao(orgao.id, usuario.id), carregarPermissoes(orgao.id, usuario.id, papel),
  ]);
  // Setor em que está atuando: lotação principal, um secundário ou (acesso total) qualquer setor.
  const permitidos = permissoes.acessoTotal
    ? config.setores.filter((s) => s.ativo).map((s) => s.id)
    : [permissoes.setorPrincipal, ...permissoes.setoresSecundarios].filter(Boolean) as string[];
  const atuando = typeof setorBruto === "string" && permitidos.includes(setorBruto) ? setorBruto : lotacaoBase.setor_id;
  const lotacao = { ...lotacaoBase, setor_id: atuando };
  const SITUACOES = [
    { valor: "pendentes", rotulo: "Pendentes" },
    { valor: "concluidas", rotulo: "Concluídas" },
    { valor: "arquivadas", rotulo: "Arquivadas" },
  ] as const;
  const situacao = SITUACOES.some((x) => x.valor === situacaoBruta) ? (situacaoBruta as string) : "pendentes";
  const qs = (extra: Record<string, string>) =>
    "?" + new URLSearchParams({ ...(atuando && atuando !== lotacaoBase.setor_id ? { setor: atuando } : {}), ...extra }).toString();
  const tipos = new Map(config.tipos.map((t) => [t.id, t]));
  const setores = new Map(config.setores.map((s) => [s.id, s]));
  const supabase = await createClient();

  const abertos = () =>
    supabase.from("documentos").select(CAMPOS).eq("orgao_id", orgao.id).is("arquivado_em", null).is("publicado_em", null);

  function doSetorConsulta(setorId: string) {
    let q = supabase.from("documentos").select(CAMPOS).eq("orgao_id", orgao.id).eq("setor_id", setorId);
    if (situacao === "pendentes") q = q.is("arquivado_em", null).is("publicado_em", null);
    else if (situacao === "concluidas") q = q.not("publicado_em", "is", null).is("arquivado_em", null);
    else q = q.not("arquivado_em", "is", null);
    return q.order("atualizado_em", { ascending: false }).limit(200);
  }

  // Contagens das abas (sempre visíveis) e a lista da aba atual.
  const [comigo, doSetor, ciencias, prazos, enviados] = await Promise.all([
    abertos().eq("responsavel_id", usuario.id).order("prazo", { ascending: true, nullsFirst: false }).limit(200),
    lotacao.setor_id
      ? doSetorConsulta(lotacao.setor_id)
      : Promise.resolve({ data: [] as Linha[] }),
    lotacao.setor_id
      ? supabase.from("documento_destinos").select(`id, documento_id, documentos!inner(${CAMPOS})`)
          .eq("orgao_id", orgao.id).eq("setor_id", lotacao.setor_id).is("concluido_em", null).is("arquivado_em", null)
          .is("documentos.arquivado_em", null)
          .or(`arquivar_em.is.null,arquivar_em.gt.${hojeBrasilia()}`, { referencedTable: "documentos" })
          .limit(200)
      : Promise.resolve({ data: [] as { id: string; documento_id: string; documentos: unknown }[] }),
    abertos().not("prazo", "is", null)
      .or(`responsavel_id.eq.${usuario.id}${lotacao.setor_id ? `,setor_id.eq.${lotacao.setor_id}` : ""}`)
      .order("prazo").limit(200),
    supabase.from("documentos").select(CAMPOS).eq("orgao_id", orgao.id).eq("criado_por", usuario.id)
      .order("criado_em", { ascending: false }).limit(50),
  ]);

  const listas: Record<Aba, Linha[]> = {
    comigo: (comigo.data ?? []) as Linha[],
    setor: (doSetor.data ?? []) as Linha[],
    ciencia: ((ciencias.data ?? []) as { documentos: unknown }[]).map((c) => c.documentos as Linha),
    prazos: (prazos.data ?? []) as Linha[],
    enviados: (enviados.data ?? []) as Linha[],
  };
  const lista = listas[aba];

  // Lidos por mim depois da última alteração: o resto fica destacado como novo.
  const ids = lista.map((d) => d.id);
  const { data: leituras } = ids.length
    ? await supabase.from("leituras").select("documento_id, ultima_em").eq("usuario_id", usuario.id).in("documento_id", ids)
    : { data: [] };
  const lidoEm = new Map((leituras ?? []).map((l) => [l.documento_id as string, l.ultima_em as string]));
  const novo = (d: Linha) => {
    const l = lidoEm.get(d.id);
    return !l || l < d.atualizado_em;
  };
  const vencidos = listas.prazos.filter((d) => situacaoPrazo(d.prazo) === "vencido").length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Caixa de entrada</h1>
          <p className="text-texto-suave">
            {lotacaoBase.setor_id
              ? <>Lotação: {setores.get(lotacaoBase.setor_id)?.nome}{lotacao.cargo ? ` · ${lotacao.cargo}` : ""}</>
              : "Você ainda não está lotado em um setor. Peça ao administrador para definir sua lotação em Usuários."}
          </p>
        </div>
        {permitidos.length > 1 && (
          <form method="get" className="flex items-end gap-2">
            <input type="hidden" name="aba" value={aba} />
            <div>
              <label htmlFor="setor-atuando" className="block text-sm font-semibold">Atuando no setor</label>
              <select id="setor-atuando" name="setor" defaultValue={atuando ?? ""} className="mt-1 rounded border border-borda bg-fundo px-2 py-1">
                {permitidos.map((id) => <option key={id} value={id}>{setores.get(id)?.nome} ({setores.get(id)?.sigla})</option>)}
              </select>
            </div>
            <button type="submit" className="rounded border border-borda px-3 py-1 font-semibold">Trocar</button>
          </form>
        )}
        <Link href={`/${slug}/painel/documentos/novo`} className="botao-primario no-underline">Novo documento</Link>
      </div>

      {vencidos > 0 && (
        <p role="alert" className="mt-4 rounded border border-erro p-3 font-semibold text-erro">
          {vencidos} documento(s) com prazo vencido sob sua responsabilidade ou do seu setor.{" "}
          <Link href={qs({ aba: "prazos" })} className="text-erro">Ver prazos</Link>
        </p>
      )}

      <nav aria-label="Pastas da caixa de entrada" className="mt-6 border-b border-borda">
        <ul className="flex flex-wrap gap-1">
          {ABAS.map((a) => (
            <li key={a.valor}>
              <Link href={qs({ aba: a.valor })} aria-current={a.valor === aba ? "page" : undefined}
                className={`block rounded-t border border-b-0 px-4 py-2 no-underline ${a.valor === aba ? "border-borda bg-fundo font-semibold" : "border-transparent"}`}>
                {a.rotulo} <span className="text-texto-suave">({listas[a.valor].length})</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {aba === "setor" && (
        <nav aria-label="Situação dos documentos do setor" className="mt-3 flex flex-wrap gap-4 text-sm">
          {SITUACOES.map((x) => (
            <Link key={x.valor} href={qs({ aba: "setor", situacao: x.valor })} aria-current={x.valor === situacao ? "page" : undefined}
              className={x.valor === situacao ? "font-bold" : ""}>{x.rotulo}</Link>
          ))}
        </nav>
      )}

      {lista.length === 0 ? (
        <p className="mt-6 text-texto-suave">Nada por aqui.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{ABAS.find((a) => a.valor === aba)?.rotulo}: documentos</caption>
            <thead>
              <tr className="border-b border-borda">
                <th scope="col" className="py-2 pr-3">Documento</th>
                <th scope="col" className="pr-3">Assunto</th>
                <th scope="col" className="pr-3">Setor</th>
                <th scope="col" className="pr-3">Prazo</th>
                <th scope="col">Última movimentação</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((d) => {
                const t = tipos.get(d.tipo_id);
                const prazo = situacaoPrazo(d.prazo);
                const ehNovo = aba !== "enviados" && novo(d);
                return (
                  <tr key={d.id} className={`border-b border-borda align-top ${ehNovo ? "font-semibold" : ""}`}>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <Link href={`/${slug}/painel/documentos/${d.id}`}>
                        {t ? identificacao(t.sigla, d.numero, d.ano, d.identificador) : d.protocolo}
                      </Link>
                      {ehNovo && <span className="ml-2 rounded bg-primaria px-1.5 text-xs text-white">novo</span>}
                    </td>
                    <td className="pr-3">
                      {d.prioridade === "urgente" && <span className="mr-2 rounded border border-erro px-1.5 text-xs text-erro">Urgente</span>}
                      {d.nivel_acesso === "sigiloso" && <span className="mr-2 rounded border border-borda px-1.5 text-xs">Sigiloso</span>}
                      {d.assunto}
                    </td>
                    <td className="pr-3">{d.setor_id ? setores.get(d.setor_id)?.sigla ?? "—" : "—"}</td>
                    <td className={`pr-3 whitespace-nowrap ${prazo === "vencido" ? "text-erro" : ""}`}>
                      {d.prazo ? <>{formatarData(`${d.prazo}T12:00:00-03:00`)}<span className="block text-xs">{prazo && rotuloPrazo[prazo]}</span></> : "—"}
                    </td>
                    <td className="whitespace-nowrap">{tempoDecorrido(d.atualizado_em)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
