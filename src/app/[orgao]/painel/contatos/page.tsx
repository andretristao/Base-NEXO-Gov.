import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { formatarCpf } from "@/lib/dados-pessoais";
import { rotuloTipoContato, type CampoContato, type Contato } from "@/lib/contatos";
import { exigirAcessoOrgao, podeAdministrar } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { excluirCampoContato, importarContatos, salvarCampoContato, unificarContatos } from "./actions";

export const metadata: Metadata = { title: "Contatos" };

type Duplicado = { criterio: string; valor: string; ids: string[]; nomes: string[] };
const POR_PAGINA = 50;

// Base de contatos externos e internos (req. 036): usada nos envios de ofício.
export default async function Contatos({ params, searchParams }: PageProps<"/[orgao]/painel/contatos">) {
  const { orgao: slug } = await params;
  const filtros = await searchParams;
  const q = String(filtros.q ?? "").trim().slice(0, 100);
  const tipo = String(filtros.tipo ?? "");
  const pagina = Math.max(1, Number(filtros.pagina) || 1);
  const { orgao, papel } = await exigirAcessoOrgao(slug);
  const podeEditar = papel !== "consulta" && papel !== "auditor";
  const supabase = await createClient();

  let consulta = supabase.from("contatos").select("id, tipo, nome, documento, email, telefone, organizacao, municipio, uf, ativo", { count: "exact" })
    .eq("orgao_id", orgao.id).order("nome").range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1);
  if (q) {
    const termo = q.replace(/[%,()*]/g, " ");
    const digitos = q.replace(/\D/g, "");
    consulta = consulta.or([`nome.ilike.%${termo}%`, `email.ilike.%${termo}%`, `organizacao.ilike.%${termo}%`, ...(digitos.length >= 3 ? [`documento.like.%${digitos}%`] : [])].join(","));
  }
  if (tipo in rotuloTipoContato) consulta = consulta.eq("tipo", tipo);
  const [{ data: contatos, count }, { data: duplicados }, { data: campos }] = await Promise.all([
    consulta,
    podeEditar ? supabase.rpc("contatos_duplicados", { p_orgao: orgao.id }) : Promise.resolve({ data: [] }),
    supabase.from("contato_campos").select("id, chave, rotulo, tipo, obrigatorio, ordem").eq("orgao_id", orgao.id).order("ordem"),
  ]);
  const lista = (contatos ?? []) as Pick<Contato, "id" | "tipo" | "nome" | "documento" | "email" | "telefone" | "organizacao" | "municipio" | "uf" | "ativo">[];
  const total = count ?? 0;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const link = (p: number) => `?${new URLSearchParams({ ...(q ? { q } : {}), ...(tipo ? { tipo } : {}), pagina: String(p) })}`;
  const ocultos = <input type="hidden" name="orgao" value={slug} />;

  return (
    <>
      <h1 className="text-2xl font-bold">Contatos</h1>
      <p className="mt-1 text-texto-suave">
        Pessoas físicas, empresas e setores com quem o órgão se comunica. A base é usada no envio eletrônico de ofícios e documentos.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        {podeEditar && <Link href={`/${slug}/painel/contatos/novo`} className="botao-primario no-underline">Novo contato</Link>}
        {podeEditar && <a href={`/${slug}/painel/contatos/exportar`} className="rounded border border-borda px-4 py-2">Exportar CSV</a>}
      </div>

      <form className="mt-6 flex flex-wrap items-end gap-3" role="search">
        <Campo id="q" rotulo="Buscar por nome, e-mail, organização ou CPF/CNPJ" defaultValue={q} className="mt-1 w-80 rounded border border-borda bg-fundo px-3 py-2" />
        <CampoSelecao id="tipo" rotulo="Tipo" vazio="Todos" defaultValue={tipo}
          opcoes={Object.entries(rotuloTipoContato).map(([valor, rotulo]) => ({ valor, rotulo }))} />
        <button className="rounded border border-borda px-4 py-2 font-semibold">Filtrar</button>
      </form>

      <table className="mt-4 w-full border-collapse text-left text-sm">
        <caption className="sr-only">Contatos cadastrados, {total} no total</caption>
        <thead>
          <tr className="border-b border-borda">
            <th scope="col" className="py-2 pr-3">Nome</th>
            <th scope="col" className="pr-3">Tipo</th>
            <th scope="col" className="pr-3">CPF/CNPJ</th>
            <th scope="col" className="pr-3">E-mail e telefone</th>
            <th scope="col">Cidade</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((c) => (
            <tr key={c.id} className="border-b border-borda">
              <td className="py-2 pr-3">
                <Link href={`/${slug}/painel/contatos/${c.id}`}>{c.nome}</Link>
                {c.organizacao && <span className="block text-texto-suave">{c.organizacao}</span>}
                {!c.ativo && <span className="block text-texto-suave">Inativo</span>}
              </td>
              <td className="pr-3">{rotuloTipoContato[c.tipo]}</td>
              <td className="pr-3">{c.documento ? (c.documento.length === 11 ? formatarCpf(c.documento) : c.documento) : "—"}</td>
              <td className="pr-3">{c.email ?? "—"}{c.telefone && <span className="block text-texto-suave">{c.telefone}</span>}</td>
              <td>{c.municipio ? `${c.municipio}/${c.uf ?? ""}` : "—"}</td>
            </tr>
          ))}
          {lista.length === 0 && <tr><td colSpan={5} className="py-3 text-texto-suave">Nenhum contato encontrado.</td></tr>}
        </tbody>
      </table>
      {paginas > 1 && (
        <nav aria-label="Páginas de contatos" className="mt-3 flex gap-4">
          {pagina > 1 && <Link href={link(pagina - 1)}>Anterior</Link>}
          <span>Página {pagina} de {paginas}</span>
          {pagina < paginas && <Link href={link(pagina + 1)}>Próxima</Link>}
        </nav>
      )}

      {podeEditar && (
        <>
          <section aria-labelledby="titulo-duplicados" className="mt-10">
            <h2 id="titulo-duplicados" className="text-xl font-semibold">Possíveis duplicados</h2>
            <p className="mt-1 text-sm text-texto-suave">Mesmo CPF/CNPJ, mesmo e-mail ou mesmo nome. Ao unificar, o contato escolhido recebe os dados que faltam e os envios dos outros.</p>
            {((duplicados ?? []) as Duplicado[]).length ? (
              <ul className="mt-3 space-y-3">
                {((duplicados ?? []) as Duplicado[]).map((d, i) => (
                  <li key={`${d.criterio}-${i}`} className="rounded border border-borda p-3">
                    <p>Mesmo {d.criterio}: <strong>{d.valor}</strong></p>
                    <Formulario acao={unificarContatos} botao="Unificar" className="mt-2 flex flex-wrap items-end gap-3">
                      {ocultos}
                      <input type="hidden" name="ids" value={d.ids.join(",")} />
                      <CampoSelecao id={`manter-${i}`} name="manter" rotulo="Manter" defaultValue={d.ids[0]}
                        opcoes={d.ids.map((id, j) => ({ valor: id, rotulo: d.nomes[j] }))} />
                    </Formulario>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-texto-suave">Nenhum duplicado encontrado.</p>}
          </section>

          <section aria-labelledby="titulo-importar" className="mt-10">
            <h2 id="titulo-importar" className="text-xl font-semibold">Importar contatos</h2>
            <p className="mt-1 text-sm text-texto-suave">
              CSV separado por ponto e vírgula ou vírgula, com cabeçalho. Use as mesmas colunas da exportação (Tipo, Nome, CPF/CNPJ, E-mail, Telefone, Organização,
              Cargo, CEP, Logradouro, Número, Complemento, Bairro, Município, UF, Observação e os campos adicionais pelo rótulo). Só Nome é obrigatório.
            </p>
            <Formulario acao={importarContatos} botao="Importar" className="mt-3 flex flex-wrap items-end gap-3">
              {ocultos}
              <div>
                <label htmlFor="arquivo" className="block font-semibold">Arquivo CSV</label>
                <input id="arquivo" name="arquivo" type="file" accept=".csv,text/csv" required className="mt-1" />
              </div>
            </Formulario>
          </section>
        </>
      )}

      {podeAdministrar(papel) && (
        <section aria-labelledby="titulo-campos" className="mt-10">
          <h2 id="titulo-campos" className="text-xl font-semibold">Campos adicionais</h2>
          <p className="mt-1 text-sm text-texto-suave">Campos próprios do órgão no cadastro de contatos, com tipo e obrigatoriedade.</p>
          <ul className="mt-3 space-y-3">
            {((campos ?? []) as CampoContato[]).map((c) => (
              <li key={c.id} className="flex flex-wrap items-end gap-3 rounded border border-borda p-3">
                <Formulario acao={salvarCampoContato} botao={<>Salvar<span className="sr-only"> {c.rotulo}</span></>} className="flex flex-wrap items-end gap-3">
                  {ocultos}
                  <input type="hidden" name="id" value={c.id} />
                  <Campo id={`rotulo-${c.id}`} name="rotulo" rotulo="Rótulo" defaultValue={c.rotulo} required />
                  <CampoSelecao id={`tipo-${c.id}`} name="tipo" rotulo="Tipo" defaultValue={c.tipo}
                    opcoes={[{ valor: "texto", rotulo: "Texto" }, { valor: "numero", rotulo: "Número" }, { valor: "data", rotulo: "Data" }]} />
                  <CampoSelecao id={`obrig-${c.id}`} name="obrigatorio" rotulo="Obrigatório" defaultValue={c.obrigatorio ? "sim" : "nao"}
                    opcoes={[{ valor: "nao", rotulo: "Não" }, { valor: "sim", rotulo: "Sim" }]} />
                  <Campo id={`ordem-${c.id}`} name="ordem" rotulo="Ordem" type="number" defaultValue={c.ordem} className="mt-1 w-20 rounded border border-borda bg-fundo px-3 py-2" />
                </Formulario>
                <Formulario acao={excluirCampoContato} botao={<>Remover<span className="sr-only"> campo {c.rotulo}</span></>} classeBotao="text-erro underline">
                  {ocultos}
                  <input type="hidden" name="id" value={c.id} />
                </Formulario>
              </li>
            ))}
          </ul>
          <Formulario acao={salvarCampoContato} botao="Adicionar campo" className="mt-3 flex flex-wrap items-end gap-3">
            {ocultos}
            <Campo id="campo-rotulo" name="rotulo" rotulo="Rótulo do novo campo" required />
            <CampoSelecao id="campo-tipo" name="tipo" rotulo="Tipo" defaultValue="texto"
              opcoes={[{ valor: "texto", rotulo: "Texto" }, { valor: "numero", rotulo: "Número" }, { valor: "data", rotulo: "Data" }]} />
            <CampoSelecao id="campo-obrig" name="obrigatorio" rotulo="Obrigatório" defaultValue="nao"
              opcoes={[{ valor: "nao", rotulo: "Não" }, { valor: "sim", rotulo: "Sim" }]} />
          </Formulario>
        </section>
      )}
    </>
  );
}
