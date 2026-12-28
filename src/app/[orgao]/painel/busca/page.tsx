import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao } from "@/components/Formulario";
import { mascararDocumentos } from "@/lib/dados-pessoais";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores, formatarData, identificacao, situacaoDocumento } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao, carregarEtiquetas, carregarPermissoes, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { carregarClassificacoes, opcoesClassificacao } from "@/lib/classificacao";

export const metadata: Metadata = { title: "Busca avançada" };

const SITUACOES = [
  { valor: "tramitando", rotulo: "Em tramitação" },
  { valor: "concluido", rotulo: "Concluídos" },
  { valor: "arquivado", rotulo: "Arquivados" },
  { valor: "vencido", rotulo: "Com prazo vencido" },
];

type Linha = {
  id: string; protocolo: string; numero: number; ano: number; assunto: string; interessado: string | null; tipo_id: string;
  etapa_id: string; setor_id: string | null; criado_em: string; publicado_em: string | null; arquivado_em: string | null;
};

// Busca nos documentos dos setores a que o usuário tem acesso (ou só no setor em que atua),
// com filtros combináveis. As regras de acesso ficam no banco (RLS).
export default async function BuscaAvancada({ params, searchParams }: PageProps<"/[orgao]/painel/busca">) {
  const { orgao: slug } = await params;
  const { orgao, usuario, papel } = await exigirAcessoOrgao(slug);
  const f = await searchParams;
  const ler = (k: string) => (typeof f[k] === "string" ? (f[k] as string).trim() : "");
  const [config, assuntos, etiquetas, pessoas, permissoes, plano] = await Promise.all([
    carregarConfiguracao(orgao.id), carregarAssuntos(orgao.id), carregarEtiquetas(orgao.id),
    carregarPessoas(orgao.id), carregarPermissoes(orgao.id, usuario.id, papel), carregarClassificacoes(orgao.id),
  ]);

  const escopo = ler("escopo") === "setor" ? "setor" : "todos";
  const setorAtuando = ler("atuando") || permissoes.setorPrincipal || "";
  const filtros = {
    termo: ler("termo"), de: ler("de"), ate: ler("ate"), tipo: ler("tipo"), assunto: ler("assunto"), assunto_id: ler("assunto_id"),
    etapa: ler("etapa"), situacao: ler("situacao"), setor: ler("setor"), usuario: ler("usuario"), numero: ler("numero"),
    ano: ler("ano"), etiqueta: ler("etiqueta"), interessado: ler("interessado"), classificacao: ler("classificacao"),
  };
  const pesquisou = Object.values(filtros).some(Boolean) || ler("buscar") === "1";
  const data = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const inteiro = (v: string) => (/^\d{1,6}$/.test(v) ? Number(v) : null);

  let resultados: Linha[] = [];
  let erro = "";
  if (pesquisou) {
    const supabase = await createClient();
    const { data: linhas, error } = await supabase.rpc("buscar_documentos", {
      p_orgao: orgao.id,
      p_termo: filtros.termo || null,
      p_de: data(filtros.de),
      p_ate: data(filtros.ate),
      p_tipo: filtros.tipo || null,
      p_assunto: filtros.assunto || null,
      p_assunto_id: filtros.assunto_id || null,
      p_etapa: filtros.etapa || null,
      p_situacao: filtros.situacao || null,
      p_setor: escopo === "setor" ? setorAtuando || null : filtros.setor || null,
      p_usuario: filtros.usuario || null,
      p_numero: inteiro(filtros.numero),
      p_ano: inteiro(filtros.ano),
      p_etiqueta: filtros.etiqueta || null,
      p_interessado: filtros.interessado || null,
      p_limite: 200,
      p_classificacao: filtros.classificacao || null,
    });
    if (error) erro = "Não foi possível buscar. Revise os termos (use palavras inteiras).";
    resultados = (linhas ?? []) as Linha[];
  }

  const tipos = new Map(config.tipos.map((t) => [t.id, t]));
  const etapas = new Map(config.etapas.map((e) => [e.id, e]));
  const setores = new Map(config.setores.map((s) => [s.id, s]));
  const opcoesSetor = arvoreSetores(config.setores).map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const meusSetores = [permissoes.setorPrincipal, ...permissoes.setoresSecundarios].filter(Boolean) as string[];
  const opcoesAtuando = (permissoes.acessoTotal ? config.setores.map((s) => s.id) : meusSetores)
    .map((id) => ({ valor: id, rotulo: `${setores.get(id)?.nome} (${setores.get(id)?.sigla})` }));
  const fluxoNome = new Map(config.fluxos.map((x) => [x.id, x.nome]));

  return (
    <>
      <h1 className="text-2xl font-bold">Busca avançada</h1>
      <p className="mt-1 text-texto-suave">
        Combine quantos filtros quiser. A busca por termos procura no número, assunto, interessado, destinatário e no texto do documento.
      </p>

      <form role="search" aria-label="Busca avançada de documentos" className="mt-6 space-y-4 rounded border border-borda p-4">
        <input type="hidden" name="buscar" value="1" />
        <fieldset>
          <legend className="font-semibold">Onde buscar</legend>
          <div className="mt-1 flex flex-wrap items-center gap-6">
            <label className="flex items-center gap-2">
              <input type="radio" name="escopo" value="todos" defaultChecked={escopo === "todos"} />
              Em todos os setores a que tenho acesso
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="escopo" value="setor" defaultChecked={escopo === "setor"} />
              Só no setor em que estou atuando
            </label>
            {opcoesAtuando.length > 0 && (
              <div className="min-w-64">
                <CampoSelecao id="atuando" rotulo="Setor em que estou atuando" defaultValue={setorAtuando} opcoes={opcoesAtuando} />
              </div>
            )}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <Campo id="termo" rotulo="Termos" type="search" defaultValue={filtros.termo}
              ajuda='Palavras do documento. Use aspas para expressão exata e "-" para excluir.' />
          </div>
          <Campo id="de" rotulo="Emitido de" type="date" defaultValue={filtros.de} />
          <Campo id="ate" rotulo="até" type="date" defaultValue={filtros.ate} />
          <CampoSelecao id="tipo" rotulo="Tipo de documento" vazio="Todos" defaultValue={filtros.tipo}
            opcoes={config.tipos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})` }))} />
          <Campo id="numero" rotulo="Número" inputMode="numeric" defaultValue={filtros.numero} />
          <Campo id="ano" rotulo="Ano" inputMode="numeric" defaultValue={filtros.ano} />
          <CampoSelecao id="situacao" rotulo="Situação" vazio="Todas" defaultValue={filtros.situacao} opcoes={SITUACOES} />
          <Campo id="assunto" rotulo="Assunto (texto livre)" defaultValue={filtros.assunto} />
          <CampoSelecao id="assunto_id" rotulo="Assunto (lista)" vazio="Todos" defaultValue={filtros.assunto_id}
            opcoes={assuntos.map((a) => ({ valor: a.id, rotulo: a.pai_id ? `— ${a.nome}` : a.nome }))} />
          {plano.length > 0 && (
            <CampoSelecao id="classificacao" rotulo="Classificação documental" vazio="Todas" defaultValue={filtros.classificacao}
              opcoes={opcoesClassificacao(plano, false)} ajuda="Inclui os níveis abaixo da classificação escolhida." />
          )}
          <CampoSelecao id="etapa" rotulo="Etapa de tramitação" vazio="Todas" defaultValue={filtros.etapa}
            opcoes={config.etapas.map((e) => ({ valor: e.id, rotulo: e.nome, grupo: fluxoNome.get(e.fluxo_id) }))} />
          <CampoSelecao id="setor" rotulo="Setor participante" vazio="Todos" defaultValue={filtros.setor} opcoes={opcoesSetor}
            ajuda="Setor atual, de destino ou por onde passou." />
          <CampoSelecao id="usuario" rotulo="Usuário interno envolvido" vazio="Todos" defaultValue={filtros.usuario}
            opcoes={pessoas.map((p) => ({ valor: p.usuario_id, rotulo: p.nome }))} />
          <Campo id="interessado" rotulo="Interessado ou requerente" defaultValue={filtros.interessado} />
          <CampoSelecao id="etiqueta" rotulo="Etiqueta" vazio="Todas" defaultValue={filtros.etiqueta}
            opcoes={etiquetas.map((e) => ({ valor: e.id, rotulo: e.nome }))} />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="botao-primario">Buscar</button>
          <Link href="?">Limpar filtros</Link>
        </div>
      </form>

      {pesquisou && (
        <>
          <p className="mt-4 text-texto-suave" role="status">
            {erro || `${resultados.length}${resultados.length === 200 ? "+" : ""} documento(s) encontrado(s).`}
          </p>
          {resultados.length > 0 && (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Resultado da busca, mais recentes primeiro</caption>
                <thead>
                  <tr className="border-b border-borda">
                    <th scope="col" className="py-2 pr-3">Documento</th>
                    <th scope="col" className="pr-3">Assunto</th>
                    <th scope="col" className="pr-3">Interessado</th>
                    <th scope="col" className="pr-3">Etapa</th>
                    <th scope="col" className="pr-3">Setor</th>
                    <th scope="col">Emissão</th>
                  </tr>
                </thead>
                <tbody>
                  {resultados.map((d) => {
                    const t = tipos.get(d.tipo_id);
                    return (
                      <tr key={d.id} className="border-b border-borda align-top">
                        <td className="py-2 pr-3 whitespace-nowrap">
                          <Link href={`/${slug}/painel/documentos/${d.id}`}>{t ? identificacao(t.sigla, d.numero, d.ano) : d.protocolo}</Link>
                          <span className="block text-texto-suave">{d.protocolo}</span>
                        </td>
                        <td className="pr-3">{d.assunto}</td>
                        <td className="pr-3">{mascararDocumentos(d.interessado, permissoes.verDadosPessoais) || "—"}</td>
                        <td className="pr-3">
                          {etapas.get(d.etapa_id)?.nome ?? "—"}
                          <span className="block text-texto-suave">{situacaoDocumento(d)}</span>
                        </td>
                        <td className="pr-3">{d.setor_id ? setores.get(d.setor_id)?.sigla ?? "—" : "—"}</td>
                        <td className="whitespace-nowrap">{formatarData(d.criado_em)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
