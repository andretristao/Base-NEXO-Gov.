import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao } from "@/components/Formulario";
import { lerAgente } from "@/lib/agente";
import {
  camposAlterados, consultarAuditoria, documentoDaLinha, POR_PAGINA, rotuloAcao, rotuloTabela, type FiltrosAuditoria,
} from "@/lib/auditoria-dados";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarConfiguracao, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Auditoria" };

export default async function Auditoria({ params, searchParams }: PageProps<"/[orgao]/painel/auditoria">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador", "auditor"]);
  const sp = await searchParams;
  const ler = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const filtros: FiltrosAuditoria = { de: ler("de"), ate: ler("ate"), acao: ler("acao"), usuario: ler("usuario"), setor: ler("setor"), tabela: ler("tabela") };
  const pagina = Math.max(1, Number(ler("pagina")) || 1);

  const [{ linhas, total }, config, pessoas] = await Promise.all([
    consultarAuditoria(orgao.id, filtros, pagina), carregarConfiguracao(orgao.id), carregarPessoas(orgao.id),
  ]);
  const supabase = await createClient();
  const ids = [...new Set(linhas.map((r) => r.usuario_id).filter(Boolean))] as string[];
  const { data: perfis } = ids.length ? await supabase.from("usuarios").select("id, nome, email").in("id", ids) : { data: [] };
  const nomes = new Map((perfis ?? []).map((p) => [p.id, p.nome || p.email]));
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const formatar = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" });
  const qs = (extra: Record<string, string>) => `?${new URLSearchParams({ ...filtros, ...extra })}`;

  return (
    <>
      <h1 className="text-2xl font-bold">Trilha de auditoria</h1>
      <p className="mt-1 text-texto-suave">
        Registros imutáveis de acessos, alterações e movimentações, com IP, sessão e ambiente de acesso. {total} evento(s) no filtro.
      </p>

      <form aria-label="Filtrar auditoria" className="mt-6 grid items-end gap-3 rounded border border-borda p-4 sm:grid-cols-3 lg:grid-cols-6">
        <Campo id="de" rotulo="De" type="date" defaultValue={filtros.de} />
        <Campo id="ate" rotulo="Até" type="date" defaultValue={filtros.ate} />
        <CampoSelecao id="acao" rotulo="Tipo de evento" vazio="Todos" defaultValue={filtros.acao}
          opcoes={Object.entries(rotuloAcao).map(([valor, rotulo]) => ({ valor, rotulo }))} />
        <CampoSelecao id="tabela" rotulo="Objeto" vazio="Todos" defaultValue={filtros.tabela}
          opcoes={Object.entries(rotuloTabela).map(([valor, rotulo]) => ({ valor, rotulo }))} />
        <CampoSelecao id="setor" rotulo="Setor" vazio="Todos" defaultValue={filtros.setor}
          opcoes={arvoreSetores(config.setores).map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.sigla}` }))} />
        <CampoSelecao id="usuario" rotulo="Usuário" vazio="Todos" defaultValue={filtros.usuario}
          opcoes={pessoas.map((p) => ({ valor: p.usuario_id, rotulo: p.nome }))} />
        <div className="flex flex-wrap items-center gap-4 sm:col-span-3 lg:col-span-6">
          <button type="submit" className="botao-primario">Filtrar</button>
          <Link href="?">Limpar</Link>
          <a href={`/${slug}/painel/auditoria/exportar${qs({})}`} className="font-semibold">Exportar CSV do filtro</a>
        </div>
      </form>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">Eventos de auditoria de {orgao.nome}, mais recentes primeiro</caption>
          <thead>
            <tr className="border-b border-borda">
              <th scope="col" className="py-2 pr-3">Evento</th>
              <th scope="col" className="pr-3">Data e hora</th>
              <th scope="col" className="pr-3">Usuário</th>
              <th scope="col" className="pr-3">Ação</th>
              <th scope="col" className="pr-3">Objeto e campos</th>
              <th scope="col" className="pr-3">IP e sessão</th>
              <th scope="col">Ambiente</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((r) => {
              const campos = camposAlterados(r.dados_antes, r.dados_depois);
              const doc = documentoDaLinha(r);
              const ag = lerAgente(r.user_agent);
              return (
                <tr key={r.id} className="border-b border-borda align-top">
                  <td className="py-2 pr-3">#{r.id}</td>
                  <td className="pr-3 whitespace-nowrap">{formatar.format(new Date(r.criado_em))}</td>
                  <td className="pr-3">{r.usuario_id ? nomes.get(r.usuario_id) ?? "—" : "Sistema"}</td>
                  <td className="pr-3">
                    {rotuloAcao[r.acao] ?? r.acao}
                    {typeof r.detalhes?.justificativa === "string" && <span className="block text-texto-suave">{r.detalhes.justificativa}</span>}
                  </td>
                  <td className="pr-3">
                    {r.tabela ? rotuloTabela[r.tabela] ?? r.tabela.replace("public.", "") : typeof r.detalhes?.arquivo === "string" ? r.detalhes.arquivo : "—"}
                    {campos?.length ? <span className="block text-texto-suave">{campos.join(", ")}</span> : null}
                    {doc && <Link href={`/${slug}/painel/documentos/${doc}`} className="block">ver documento</Link>}
                  </td>
                  <td className="pr-3">
                    {r.ip || "—"}
                    {r.sessao && <span className="block text-xs text-texto-suave">sessão {r.sessao.slice(0, 8)}</span>}
                  </td>
                  <td>{r.user_agent ? `${ag.navegador} · ${ag.so} · ${ag.dispositivo}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <nav aria-label="Paginação" className="mt-4 flex gap-4">
        {pagina > 1 && <Link href={qs({ pagina: String(pagina - 1) })}>Anterior</Link>}
        <span>Página {pagina} de {totalPaginas}</span>
        {pagina < totalPaginas && <Link href={qs({ pagina: String(pagina + 1) })}>Próxima</Link>}
      </nav>
    </>
  );
}
