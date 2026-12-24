import type { Metadata } from "next";
import Link from "next/link";
import { exigirAcessoOrgao, podeAdministrar } from "@/lib/dal";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarConfiguracao, carregarPessoas } from "@/lib/protocolo-dados";

export const metadata: Metadata = { title: "Organograma" };

// Estrutura administrativa com responsáveis, ramais e quem está lotado em cada setor.
export default async function Organograma({ params }: PageProps<"/[orgao]/painel/organograma">) {
  const { orgao: slug } = await params;
  const { orgao, papel } = await exigirAcessoOrgao(slug);
  const [{ setores }, pessoas] = await Promise.all([carregarConfiguracao(orgao.id), carregarPessoas(orgao.id)]);
  const arvore = arvoreSetores(setores.filter((s) => s.ativo));
  const nomes = new Map(pessoas.map((p) => [p.usuario_id, p.nome]));
  const semLotacao = pessoas.filter((p) => !p.setor_id || !arvore.some((s) => s.id === p.setor_id));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Organograma</h1>
        {podeAdministrar(papel) && <Link href={`/${slug}/painel/configuracao/setores`}>Editar setores</Link>}
      </div>
      <p className="mt-1 text-texto-suave">{arvore.length} setores ativos e {pessoas.length} usuários.</p>

      <ul className="mt-6 space-y-2" aria-label="Setores em ordem hierárquica">
        {arvore.map((s) => {
          const lotados = pessoas.filter((p) => p.setor_id === s.id);
          return (
            <li key={s.id} style={{ marginLeft: `${Math.min(s.nivel, 5) * 1.75}rem` }}
              className={`rounded border p-3 ${s.nivel === 0 ? "border-primaria bg-fundo" : "border-borda bg-fundo"}`}>
              <p className="font-semibold">
                {s.nome} <span className="font-normal text-texto-suave">({s.sigla})</span>
                {s.nivel > 0 && <span className="sr-only">, nível {s.nivel + 1}</span>}
              </p>
              <p className="text-sm">
                {[
                  s.responsavel_id && `Responsável: ${nomes.get(s.responsavel_id) ?? "—"}`,
                  s.ramal && `Ramal ${s.ramal}`,
                  s.email,
                ].filter(Boolean).join(" · ") || <span className="text-texto-suave">Sem responsável ou contato cadastrado</span>}
              </p>
              {lotados.length > 0 && (
                <details className="mt-1 text-sm">
                  <summary className="cursor-pointer underline">{lotados.length} pessoa(s) lotada(s)<span className="sr-only"> em {s.nome}</span></summary>
                  <ul className="mt-1 list-disc pl-6">
                    {lotados.map((p) => <li key={p.usuario_id}>{p.nome}{p.cargo ? ` · ${p.cargo}` : ""}</li>)}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>

      {semLotacao.length > 0 && (
        <section aria-labelledby="titulo-sem" className="mt-8">
          <h2 id="titulo-sem" className="text-lg font-semibold">Usuários sem lotação</h2>
          <p className="text-sm text-texto-suave">Defina o setor em Usuários e perfis para que recebam documentos do setor.</p>
          <ul className="mt-2 list-disc pl-6">
            {semLotacao.map((p) => <li key={p.usuario_id}>{p.nome}</li>)}
          </ul>
        </section>
      )}
    </>
  );
}
