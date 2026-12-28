import type { Metadata } from "next";
import Link from "next/link";
import { Icone, type NomeIcone } from "@/components/Icone";
import { aceitaOnline, ROTULO_FORMA, rotuloPrazo } from "@/lib/central";
import { carregarCarta, carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { normalizar } from "@/lib/portal";

export const metadata: Metadata = { title: "Central de Atendimento" };

const ICONES = new Set<string>(["inicio", "busca", "documento", "sessao", "protocolo", "diario", "transparencia", "ouvidoria", "informacao", "configuracao", "usuarios", "auditoria", "predio", "relogio", "telefone", "email", "local", "alerta", "estrela"]);

export default async function Central({ params, searchParams }: PageProps<"/[orgao]/central">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const filtros = await searchParams;
  const ler = (k: string) => (typeof filtros[k] === "string" ? (filtros[k] as string).trim() : "");
  const q = ler("q");
  const categoria = ler("categoria");
  const setor = ler("setor");
  const publico = ler("publico");
  const forma = ler("forma");

  const [{ categorias, publicos, servicos, setores }, { usuario, perfil }] = await Promise.all([
    carregarCarta(orgao.id),
    carregarUsuarioCentral(orgao.id),
  ]);
  const visiveis = servicos.filter((s) => s.situacao !== "inativo" && s.publico_alvo === "todos");
  const nomeSetor = new Map(setores.map((s) => [s.id, s.nome]));
  const termo = normalizar(q);
  const encontrados = visiveis.filter((s) =>
    (!termo || normalizar([s.nome, s.descricao, s.palavras_chave ?? "", s.requisitos ?? ""].join(" ")).includes(termo))
    && (!categoria || s.categoria_id === categoria)
    && (!setor || s.setor_id === setor)
    && (!publico || s.publicos.includes(publico))
    && (!forma || (forma === "online" ? aceitaOnline(s) : s.forma === forma)));
  const setoresUsados = setores.filter((s) => visiveis.some((v) => v.setor_id === s.id));
  const categoriasAtivas = categorias.filter((c) => c.ativo);
  const grupos = [
    ...categoriasAtivas.map((c) => ({ id: c.id, nome: c.nome, icone: c.icone, itens: encontrados.filter((s) => s.categoria_id === c.id) })),
    { id: "outros", nome: "Outros serviços", icone: "documento", itens: encontrados.filter((s) => !s.categoria_id || !categoriasAtivas.some((c) => c.id === s.categoria_id)) },
  ].filter((g) => g.itens.length);
  const filtrando = !!(q || categoria || setor || publico || forma);
  const base = `/${slug}/central`;
  const campo = "mt-1 w-full rounded border border-borda bg-fundo px-3 py-2";

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Central de Atendimento</h1>
          <p className="mt-1 max-w-2xl text-texto-suave">
            Consulte os serviços da {orgao.nome}, solicite pela internet e acompanhe seus protocolos.
            As informações seguem a Carta de Serviços ao Usuário (Lei nº 13.460/2017).
          </p>
        </div>
        <nav aria-label="Sua conta na Central" className="rounded border border-borda p-4 text-sm">
          {usuario ? (
            <>
              <p>Você entrou como <strong>{perfil?.nome ?? usuario.email}</strong>.</p>
              <ul className="mt-2 space-y-1">
                <li><Link href={`${base}/protocolos`}>Meus protocolos</Link></li>
                {perfil && <li><Link href={`${base}/assinaturas`}>Documentos para assinar</Link></li>}
                {perfil && <li><Link href={`${base}/procuradores`}>Procuradores e interessados</Link></li>}
                <li><Link href={`${base}/cadastro`}>{perfil ? "Meu cadastro" : "Completar meu cadastro"}</Link></li>
                <li>
                  <form action={`/${slug}/central/sair`} method="post">
                    <button type="submit" className="underline">Sair</button>
                  </form>
                </li>
              </ul>
            </>
          ) : (
            <>
              <p>Para solicitar serviços e acompanhar pedidos:</p>
              <p className="mt-2"><Link href={`${base}/entrar`} className="botao-primario inline-block no-underline">Entrar ou criar conta</Link></p>
            </>
          )}
        </nav>
      </div>

      <form role="search" aria-label="Pesquisar serviços" className="mt-6 grid gap-3 rounded border border-borda bg-fundo-suave p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2">
          <label htmlFor="q" className="block font-semibold">Palavra-chave</label>
          <input id="q" name="q" type="search" defaultValue={q} className={campo} placeholder="Ex.: aposentadoria, certidão" />
        </div>
        <div>
          <label htmlFor="categoria" className="block font-semibold">Categoria</label>
          <select id="categoria" name="categoria" defaultValue={categoria} className={campo}>
            <option value="">Todas</option>
            {categoriasAtivas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="setor" className="block font-semibold">Setor responsável</label>
          <select id="setor" name="setor" defaultValue={setor} className={campo}>
            <option value="">Todos</option>
            {setoresUsados.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="publico" className="block font-semibold">Para quem</label>
          <select id="publico" name="publico" defaultValue={publico} className={campo}>
            <option value="">Todos</option>
            {publicos.filter((p) => p.ativo).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="forma" className="block font-semibold">Atendimento</label>
          <select id="forma" name="forma" defaultValue={forma} className={campo}>
            <option value="">Qualquer</option>
            <option value="online">Solicitação on-line</option>
            <option value="presencial">Só presencial</option>
          </select>
        </div>
        <div className="flex items-end gap-3 sm:col-span-2 lg:col-span-6">
          <button type="submit" className="botao-primario">Pesquisar</button>
          {filtrando && <Link href={base}>Limpar filtros</Link>}
        </div>
      </form>

      <p role="status" className="mt-4 text-sm text-texto-suave">
        {encontrados.length} serviço{encontrados.length === 1 ? "" : "s"} {filtrando ? "encontrado" + (encontrados.length === 1 ? "" : "s") : "disponíve" + (encontrados.length === 1 ? "l" : "is")}.
      </p>

      {grupos.map((g) => (
        <section key={g.id} aria-labelledby={`cat-${g.id}`} className="mt-6">
          <h2 id={`cat-${g.id}`} className="flex items-center gap-2 text-xl font-semibold">
            <Icone nome={(ICONES.has(g.icone) ? g.icone : "documento") as NomeIcone} className="h-6 w-6 text-orgao" />
            {g.nome}
          </h2>
          <ul className="mt-3 grid gap-3 md:grid-cols-2">
            {g.itens.map((s) => (
              <li key={s.id} className="rounded border border-borda p-4">
                <h3 className="font-semibold"><Link href={`${base}/servicos/${s.id}`}>{s.nome}</Link></h3>
                {s.descricao && <p className="mt-1 line-clamp-2 text-sm">{s.descricao}</p>}
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-texto-suave">
                  <span>{ROTULO_FORMA[s.forma]}</span>
                  <span>Prazo: {rotuloPrazo(s.prazo_dias, s.prazo_uteis)}</span>
                  {s.setor_id && nomeSetor.get(s.setor_id) && <span>{nomeSetor.get(s.setor_id)}</span>}
                </p>
                {s.situacao === "suspenso" && <p className="mt-2 text-sm font-semibold text-erro">Temporariamente suspenso.</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!encontrados.length && (
        <p className="mt-6">Nenhum serviço encontrado. Tente outra palavra ou <Link href={base}>veja todos os serviços</Link>.</p>
      )}

      <p className="mt-10 text-sm">
        Já tem um número de protocolo ou código verificador? <Link href={`/${slug}/protocolo`}>Consulte o andamento</Link>.
        {" "}Prefere a lista completa para imprimir? <Link href={`/${slug}/carta-de-servicos`}>Carta de Serviços</Link>.
      </p>
    </>
  );
}
