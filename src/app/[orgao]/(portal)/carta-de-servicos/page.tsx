import type { Metadata } from "next";
import Link from "next/link";
import { aceitaOnline, ROTULO_FORMA, rotuloPrazo } from "@/lib/central";
import { carregarCarta } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";

export const metadata: Metadata = { title: "Carta de Serviços ao Usuário" };

// Carta de Serviços completa, pública e sem login (Lei 13.460/2017, art. 7º), organizada por
// categoria, com índice navegável e versão para impressão pelo próprio navegador.
export default async function CartaServicos({ params }: PageProps<"/[orgao]/carta-de-servicos">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const { categorias, publicos, servicos, setores } = await carregarCarta(orgao.id);
  const visiveis = servicos.filter((s) => s.situacao !== "inativo" && s.publico_alvo === "todos");
  const ativas = categorias.filter((c) => c.ativo);
  const grupos = [
    ...ativas.map((c) => ({ id: c.id, nome: c.nome, descricao: c.descricao, itens: visiveis.filter((s) => s.categoria_id === c.id) })),
    { id: "outros", nome: "Outros serviços", descricao: null, itens: visiveis.filter((s) => !s.categoria_id || !ativas.some((c) => c.id === s.categoria_id)) },
  ].filter((g) => g.itens.length);
  const nomeSetor = new Map(setores.map((s) => [s.id, s.nome]));
  const nomePublico = new Map(publicos.map((p) => [p.id, p.nome]));

  return (
    <>
      <h1 className="text-2xl font-bold">Carta de Serviços ao Usuário</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Serviços prestados pela {orgao.nome}, com requisitos, documentos, etapas, prazos e formas de atendimento,
        conforme o art. 7º da Lei nº 13.460/2017. Para solicitar, use a <Link href={`/${slug}/central`}>Central de Atendimento</Link>.
      </p>

      <nav aria-labelledby="t-indice" className="mt-6 rounded border border-borda p-4">
        <h2 id="t-indice" className="font-semibold">Índice</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-6">
          {grupos.map((g) => (
            <li key={g.id}>
              <a href={`#categoria-${g.id}`}>{g.nome}</a>
              <ul className="list-disc pl-6 text-sm">
                {g.itens.map((s) => <li key={s.id}><a href={`#servico-${s.id}`}>{s.nome}</a></li>)}
              </ul>
            </li>
          ))}
        </ol>
      </nav>

      {grupos.map((g) => (
        <section key={g.id} id={`categoria-${g.id}`} aria-labelledby={`t-cat-${g.id}`} className="mt-8">
          <h2 id={`t-cat-${g.id}`} className="border-b border-borda pb-1 text-xl font-semibold">{g.nome}</h2>
          {g.descricao && <p className="mt-1 text-texto-suave">{g.descricao}</p>}
          {g.itens.map((s) => (
            <article key={s.id} id={`servico-${s.id}`} aria-labelledby={`t-sv-${s.id}`} className="mt-4 rounded border border-borda p-4">
              <h3 id={`t-sv-${s.id}`} className="text-lg font-semibold">{s.nome}</h3>
              {s.situacao === "suspenso" && <p className="font-semibold text-erro">Suspenso: {s.motivo_suspensao}</p>}
              {s.descricao && <p className="mt-1 whitespace-pre-line">{s.descricao}</p>}
              <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
                <dt className="font-semibold">Forma de prestação</dt><dd>{ROTULO_FORMA[s.forma]}</dd>
                <dt className="font-semibold">Setor responsável</dt><dd>{(s.setor_id && nomeSetor.get(s.setor_id)) || "Protocolo geral"}</dd>
                <dt className="font-semibold">Quem pode solicitar</dt><dd>{s.publicos.map((p) => nomePublico.get(p)).filter(Boolean).join(", ") || "Qualquer interessado"}</dd>
                <dt className="font-semibold">Requisitos</dt><dd className="whitespace-pre-line">{s.requisitos || "Não há."}</dd>
                <dt className="font-semibold">Documentos necessários</dt><dd className="whitespace-pre-line">{s.documentos_necessarios || "Não há."}</dd>
                <dt className="font-semibold">Etapas</dt>
                <dd>{s.etapas.length ? <ol className="list-decimal pl-5">{s.etapas.map((e, i) => <li key={i}>{e}</li>)}</ol> : "Não informado."}</dd>
                <dt className="font-semibold">Prazo de atendimento</dt><dd>{rotuloPrazo(s.prazo_dias, s.prazo_uteis)}</dd>
                <dt className="font-semibold">Custo</dt><dd>{s.custo || "Gratuito"}</dd>
                {s.forma !== "digital" && <><dt className="font-semibold">Atendimento presencial</dt><dd className="whitespace-pre-line">{s.atendimento_presencial || orgao.endereco || "Sede do órgão"}</dd></>}
              </dl>
              <p className="mt-3 text-sm">
                <Link href={`/${slug}/central/servicos/${s.id}`}>
                  {aceitaOnline(s) ? "Solicitar pela internet" : "Ver detalhes"}<span className="sr-only">: {s.nome}</span>
                </Link>
              </p>
            </article>
          ))}
        </section>
      ))}
      {!grupos.length && <p className="mt-6">A Carta de Serviços ainda está sendo publicada.</p>}
    </>
  );
}
