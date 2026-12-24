import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { aceitaOnline, ROTULO_FORMA, rotuloPrazo } from "@/lib/central";
import { carregarCarta, carregarServico, carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { carregarExigencias } from "@/lib/protocolo-dados";

export async function generateMetadata({ params }: PageProps<"/[orgao]/central/servicos/[id]">): Promise<Metadata> {
  const { orgao: slug, id } = await params;
  const orgao = await exigirOrgao(slug);
  const servico = await carregarServico(orgao.id, id);
  return { title: servico?.nome ?? "Serviço" };
}

function Linhas({ texto }: { texto: string | null }) {
  if (!texto?.trim()) return <p className="text-texto-suave">Não informado.</p>;
  const linhas = texto.split("\n").map((l) => l.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
  return linhas.length > 1
    ? <ul className="list-disc space-y-1 pl-6">{linhas.map((l, i) => <li key={i}>{l}</li>)}</ul>
    : <p>{linhas[0]}</p>;
}

export default async function DetalheServico({ params }: PageProps<"/[orgao]/central/servicos/[id]">) {
  const { orgao: slug, id } = await params;
  const orgao = await exigirOrgao(slug);
  const [servico, carta, { usuario }] = await Promise.all([
    carregarServico(orgao.id, id), carregarCarta(orgao.id), carregarUsuarioCentral(orgao.id),
  ]);
  if (!servico || servico.situacao === "inativo") notFound();
  const exigencias = servico.assunto_id ? (await carregarExigencias(orgao.id)).filter((e) => e.assunto_id === servico.assunto_id) : [];
  const categoria = carta.categorias.find((c) => c.id === servico.categoria_id);
  const setor = carta.setores.find((s) => s.id === servico.setor_id);
  const publicos = carta.publicos.filter((p) => servico.publicos.includes(p.id)).map((p) => p.nome);
  const online = aceitaOnline(servico);
  const base = `/${slug}/central`;
  const solicitar = `${base}/solicitar/${servico.id}`;

  return (
    <article>
      <nav aria-label="Você está em" className="text-sm">
        <Link href={base}>Central de Atendimento</Link>
        {categoria && <> › <Link href={`${base}?categoria=${categoria.id}`}>{categoria.nome}</Link></>}
      </nav>
      <h1 className="mt-2 text-2xl font-bold">{servico.nome}</h1>
      {servico.descricao && <p className="mt-2 max-w-3xl whitespace-pre-line">{servico.descricao}</p>}

      {servico.situacao === "suspenso" && (
        <p role="alert" className="mt-4 rounded border-l-4 border-erro bg-fundo-suave p-3">
          <strong>Serviço temporariamente suspenso.</strong> {servico.motivo_suspensao}
        </p>
      )}

      <dl className="mt-6 grid gap-4 rounded border border-borda p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-sm text-texto-suave">Forma de atendimento</dt><dd className="font-semibold">{ROTULO_FORMA[servico.forma]}</dd></div>
        <div><dt className="text-sm text-texto-suave">Prazo para atendimento</dt><dd className="font-semibold">{rotuloPrazo(servico.prazo_dias, servico.prazo_uteis)}</dd></div>
        <div><dt className="text-sm text-texto-suave">Setor responsável</dt><dd className="font-semibold">{setor?.nome ?? "Protocolo geral"}</dd></div>
        <div><dt className="text-sm text-texto-suave">Custo</dt><dd className="font-semibold">{servico.custo?.trim() || "Gratuito"}</dd></div>
        {publicos.length > 0 && (
          <div className="sm:col-span-2 lg:col-span-4"><dt className="text-sm text-texto-suave">Quem pode solicitar</dt><dd>{publicos.join(", ")}</dd></div>
        )}
      </dl>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="t-requisitos">
          <h2 id="t-requisitos" className="text-lg font-semibold">Requisitos</h2>
          <Linhas texto={servico.requisitos} />
        </section>
        <section aria-labelledby="t-documentos">
          <h2 id="t-documentos" className="text-lg font-semibold">Documentos e informações necessárias</h2>
          <Linhas texto={servico.documentos_necessarios} />
          {exigencias.length > 0 && (
            <ul className="mt-2 list-disc pl-6">
              {exigencias.map((e) => (
                <li key={e.id}>
                  <strong>{e.nome}</strong>{e.obrigatorio ? " (obrigatório)" : " (opcional)"}
                  {e.extensoes.length ? ` · ${e.extensoes.join(", ")}` : ""}{e.orientacao ? ` · ${e.orientacao}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="t-etapas" className="mt-6">
        <h2 id="t-etapas" className="text-lg font-semibold">Etapas do atendimento</h2>
        {servico.etapas.length
          ? <ol className="mt-2 list-decimal space-y-1 pl-6">{servico.etapas.map((e, i) => <li key={i}>{e}</li>)}</ol>
          : <p className="text-texto-suave">Não informado.</p>}
      </section>

      {servico.forma !== "digital" && (
        <section aria-labelledby="t-presencial" className="mt-6">
          <h2 id="t-presencial" className="text-lg font-semibold">Atendimento presencial</h2>
          <Linhas texto={servico.atendimento_presencial || orgao.endereco} />
        </section>
      )}

      <div className="mt-8 rounded border border-borda bg-fundo-suave p-5">
        {online ? (
          usuario
            ? <Link href={solicitar} className="botao-primario inline-block no-underline">Solicitar este serviço</Link>
            : (
              <>
                <p>Para solicitar pela internet, entre na Central de Atendimento.</p>
                <p className="mt-3">
                  <Link href={`${base}/entrar?proximo=${encodeURIComponent(solicitar)}`} className="botao-primario inline-block no-underline">
                    Entrar para solicitar
                  </Link>
                </p>
              </>
            )
        ) : servico.situacao === "suspenso" ? (
          <p>A solicitação está suspensa no momento.</p>
        ) : (
          <p>Este serviço é prestado somente de forma presencial. Compareça ao local indicado acima com os documentos.</p>
        )}
      </div>
    </article>
  );
}
