import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArquivosOrdenaveis } from "@/components/ArquivosOrdenaveis";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { formatarDataHora } from "@/lib/protocolo";
import {
  CATEGORIAS, COLUNAS_CHAMADO, PRIORIDADES, numeroChamado, rotuloCategoria, rotuloNivel, rotuloPrioridade, rotuloSituacaoChamado,
  type Chamado, type SituacaoChamado,
} from "@/lib/suporte";
import { createClient } from "@/lib/supabase/server";
import { CanalAlternativo } from "./CanalAlternativo";
import { abrirChamado } from "./actions";

export const metadata: Metadata = { title: "Suporte técnico" };

const FILTROS = [
  { valor: "abertos", rotulo: "Em andamento" },
  { valor: "encerrado", rotulo: "Encerrados" },
  { valor: "todos", rotulo: "Todos" },
];

// Canal de suporte técnico dentro da plataforma (req. 157 e 159): abrir chamado, lista com
// situação e consulta pelo número.
export default async function Suporte({ params, searchParams }: PageProps<"/[orgao]/painel/suporte">) {
  const { orgao: slug } = await params;
  const f = await searchParams;
  const { orgao, papel, usuario } = await exigirAcessoOrgao(slug);
  const suporte = papel === "superadmin";
  const filtro = typeof f.situacao === "string" && FILTROS.some((x) => x.valor === f.situacao) ? f.situacao : "abertos";
  const numero = typeof f.numero === "string" ? f.numero.trim() : "";
  const supabase = await createClient();

  // Busca pelo número: "12", "0012" ou "12/2026".
  const casamento = numero.match(/^0*(\d{1,6})(?:\/(\d{4}))?$/);
  if (numero && casamento) {
    let consulta = supabase.from("chamados").select("id").eq("orgao_id", orgao.id).eq("numero", Number(casamento[1]));
    if (casamento[2]) consulta = consulta.eq("ano", Number(casamento[2]));
    const { data: achado } = await consulta.order("ano", { ascending: false }).limit(1).maybeSingle();
    if (achado) {
      redirect(`/${slug}/painel/suporte/${achado.id}`);
    }
  }

  let consulta = supabase.from("chamados").select(COLUNAS_CHAMADO).eq("orgao_id", orgao.id);
  if (filtro === "abertos") consulta = consulta.neq("situacao", "encerrado");
  if (filtro === "encerrado") consulta = consulta.eq("situacao", "encerrado");
  const { data } = await consulta.order("ultima_mensagem_em", { ascending: false }).limit(200);
  const chamados = (data ?? []) as Chamado[];
  const novidade = (c: Chamado) =>
    suporte ? !c.lido_suporte_em || c.ultima_mensagem_em > c.lido_suporte_em
      : c.solicitante_id === usuario.id && c.ultima_mensagem_em > c.lido_solicitante_em;

  return (
    <>
      <h1 className="text-2xl font-bold">Suporte técnico</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        {suporte
          ? "Você está na equipe de suporte: assuma, responda, encaminhe a outro nível ou encerre os chamados deste órgão."
          : "Registre dúvidas, falhas ou sugestões e acompanhe o atendimento pela equipe NEXO. Cada chamado tem número, histórico das mensagens e anexos."}
      </p>

      <CanalAlternativo />

      <section aria-labelledby="titulo-lista" className="mt-8">
        <h2 id="titulo-lista" className="text-xl font-semibold">{suporte || papel === "administrador" ? "Chamados do órgão" : "Meus chamados"}</h2>
        <form className="mt-3 flex flex-wrap items-end gap-3" method="get">
          <CampoSelecao id="situacao" rotulo="Situação" opcoes={FILTROS} defaultValue={filtro} />
          <Campo id="numero" rotulo="Número do chamado" placeholder="0001/2026" defaultValue={numero} inputMode="numeric" />
          <button type="submit" className="botao-secundario">Filtrar</button>
        </form>
        {numero && !casamento && <p className="mt-2 text-erro" role="status">Número inválido. Use, por exemplo, 12 ou 0012/2026.</p>}
        {numero && casamento && <p className="mt-2 text-erro" role="status">Nenhum chamado com o número {numero}.</p>}
        <table className="mt-4 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Chamados de suporte</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Número</th>
              <th scope="col" className="py-2 pr-3">Título</th>
              <th scope="col" className="py-2 pr-3">Categoria e prioridade</th>
              <th scope="col" className="py-2 pr-3">Situação</th>
              <th scope="col" className="py-2 pr-3">Atendente</th>
              <th scope="col" className="py-2">Última mensagem</th>
            </tr>
          </thead>
          <tbody>
            {chamados.map((c) => (
              <tr key={c.id} className="border-b border-borda align-top">
                <td className="py-2 pr-3"><Link href={`/${slug}/painel/suporte/${c.id}`}>{numeroChamado(c)}</Link></td>
                <td className="py-2 pr-3">
                  {c.titulo}
                  {novidade(c) && <span className="ml-2 rounded bg-primaria px-1.5 text-xs font-semibold text-white">Novidade</span>}
                  {(suporte || papel === "administrador") && <span className="block text-texto-suave">{c.solicitante_nome}</span>}
                </td>
                <td className="py-2 pr-3">{rotuloCategoria[c.categoria]} · {rotuloPrioridade[c.prioridade]}</td>
                <td className="py-2 pr-3">{rotuloSituacaoChamado[c.situacao as SituacaoChamado]}<span className="block text-texto-suave">{rotuloNivel(c.nivel)}</span></td>
                <td className="py-2 pr-3">{c.atendente_nome ?? "Ainda não designado"}</td>
                <td className="py-2">{formatarDataHora(c.ultima_mensagem_em)}</td>
              </tr>
            ))}
            {chamados.length === 0 && <tr><td colSpan={6} className="py-3 text-texto-suave">Nenhum chamado nesta situação.</td></tr>}
          </tbody>
        </table>
      </section>

      {!suporte && (
        <section aria-labelledby="titulo-abrir" className="mt-10">
          <h2 id="titulo-abrir" className="text-xl font-semibold">Abrir chamado</h2>
          <Formulario acao={abrirChamado} botao="Abrir chamado" className="mt-3 grid max-w-3xl gap-4 sm:grid-cols-2">
            <input type="hidden" name="orgao" value={slug} />
            <div className="sm:col-span-2"><Campo id="titulo" rotulo="Título" required minLength={3} maxLength={200} /></div>
            <CampoSelecao id="categoria" rotulo="Categoria" opcoes={CATEGORIAS} defaultValue="duvida"
              ajuda="&quot;Sistema fora do ar&quot; recebe prioridade crítica." />
            <CampoSelecao id="prioridade" rotulo="Prioridade" opcoes={PRIORIDADES} defaultValue="normal" />
            <div className="sm:col-span-2"><CampoTexto id="descricao" rotulo="Descreva a demanda" required minLength={5} rows={5}
              ajuda="Conte o que tentou fazer, o que aconteceu e, se houver, o número do documento." /></div>
            <div className="sm:col-span-2">
              <ArquivosOrdenaveis id="arquivo" rotulo="Anexos (opcional)" accept=".pdf,.png,.jpg,.jpeg,.txt,.doc,.docx,.odt,.xlsx,.ods"
                ajuda="Prints ou documentos, até 4 MB cada, no máximo 10." />
            </div>
          </Formulario>
        </section>
      )}
    </>
  );
}
