import type { Metadata } from "next";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores, formatarDataExtenso, preencherModelo, rotuloCategoria, rotuloNivel } from "@/lib/protocolo";
import { carregarConfiguracao, carregarLotacao, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { criarDocumento } from "../actions";

export const metadata: Metadata = { title: "Novo documento" };

export default async function NovoDocumento({ params, searchParams }: PageProps<"/[orgao]/painel/documentos/novo">) {
  const { orgao: slug } = await params;
  const { orgao, usuario } = await exigirAcessoOrgao(slug, ["administrador", "gestor", "editor"]);
  const filtros = await searchParams;
  const ler = (k: string) => (typeof filtros[k] === "string" ? (filtros[k] as string) : "");
  const [config, pessoas, lotacao] = await Promise.all([
    carregarConfiguracao(orgao.id),
    carregarPessoas(orgao.id),
    carregarLotacao(orgao.id, usuario.id),
  ]);

  const ativos = config.tipos.filter((t) => t.ativo);
  const tipo = ativos.find((t) => t.id === ler("tipo")) ?? null;

  const supabase = await createClient();
  const { data: modelos } = tipo
    ? await supabase
        .from("modelos_documento")
        .select("id, nome, assunto, texto, setor_id")
        .eq("orgao_id", orgao.id)
        .eq("ativo", true)
        .or(`tipo_id.eq.${tipo.id},tipo_id.is.null`)
        .order("nome")
    : { data: [] };
  const modelo = (modelos ?? []).find((m) => m.id === ler("modelo")) ?? null;

  const meuSetor = config.setores.find((s) => s.id === lotacao.setor_id);
  const valores = {
    orgao: orgao.nome,
    municipio: `${orgao.municipio}/${orgao.uf}`,
    data: formatarDataExtenso(new Date().toISOString()),
    usuario: usuario.nome,
    cargo: lotacao.cargo ?? "",
    setor: meuSetor?.nome ?? "",
    assunto: modelo?.assunto ?? "",
  };

  const setoresAtivos = arvoreSetores(config.setores.filter((s) => s.ativo));
  const opcoesSetor = setoresAtivos.map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));
  const siglaSetor = new Map(config.setores.map((s) => [s.id, s.sigla]));
  const opcoesPessoa = pessoas
    .filter((p) => p.usuario_id !== usuario.id)
    .map((p) => ({
      valor: p.usuario_id,
      rotulo: `${p.nome}${p.setor_id ? ` · ${siglaSetor.get(p.setor_id) ?? ""}` : ""}${p.cargo ? ` · ${p.cargo}` : ""}`,
    }));
  const opcoesTipo = ativos.map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})`, grupo: rotuloCategoria[t.categoria] }));

  return (
    <>
      <h1 className="text-2xl font-bold">Novo documento</h1>
      <p className="mt-1 text-texto-suave">
        O número de protocolo e o número do documento (por tipo e ano) são gerados ao salvar.
      </p>

      <form method="get" className="mt-6 grid max-w-3xl items-end gap-3 rounded border border-borda p-4 sm:grid-cols-[1fr_1fr_auto]">
        <CampoSelecao id="tipo" rotulo="1. Tipo de documento" opcoes={opcoesTipo} vazio="Escolha o tipo"
          defaultValue={tipo?.id ?? ""} required />
        <CampoSelecao id="modelo" rotulo="Modelo de texto (opcional)" vazio={tipo ? "Sem modelo" : "Escolha o tipo antes"}
          defaultValue={modelo?.id ?? ""} opcoes={(modelos ?? []).map((m) => ({ valor: m.id, rotulo: m.nome }))} />
        <button type="submit" className="rounded border border-borda px-4 py-2 font-semibold">Continuar</button>
      </form>

      {tipo && (
        <Formulario acao={criarDocumento} botao={tipo.destinos_multiplos ? "Criar e enviar circular" : "Protocolar"}
          className="mt-6 max-w-3xl space-y-4">
          <input type="hidden" name="orgao" value={slug} />
          <input type="hidden" name="tipo_id" value={tipo.id} />
          <h2 className="text-xl font-semibold">2. {tipo.nome}</h2>
          <Campo id="assunto" rotulo="Assunto" required maxLength={500}
            defaultValue={modelo?.assunto ?? ""} key={`a-${modelo?.id}`} />

          {tipo.destinatario_externo && (
            <Campo id="destinatario" rotulo="Destinatário externo"
              ajuda="Nome, cargo e órgão ou empresa. Ex.: Sr. João Silva, Diretor da Escola Estadual X." />
          )}
          <Campo id="interessado" rotulo="Interessado (opcional)" ajuda="Pessoa ou entidade a quem o assunto se refere." />

          {tipo.destinos_multiplos ? (
            <fieldset className="rounded border border-borda p-4">
              <legend className="px-1 font-semibold">Setores de destino</legend>
              <p className="text-sm text-texto-suave">Cada setor marcado recebe a circular e registra a ciência.</p>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                {setoresAtivos.map((s) => (
                  <label key={s.id} className="flex items-center gap-2" style={{ paddingLeft: `${s.nivel}rem` }}>
                    <input type="checkbox" name="destinos" value={s.id} /> {s.nome} ({s.sigla})
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <CampoSelecao id="setor_destino" rotulo="Enviar para o setor" vazio="Não enviar agora (fica comigo)"
                opcoes={opcoesSetor} />
              <CampoSelecao id="usuario_destino" rotulo="Responsável (opcional)" vazio="Qualquer pessoa do setor"
                opcoes={opcoesPessoa} />
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <Campo id="prazo" rotulo="Prazo para resposta" type="date" />
            <CampoSelecao id="prioridade" rotulo="Prioridade" defaultValue="normal"
              opcoes={[{ valor: "normal", rotulo: "Normal" }, { valor: "urgente", rotulo: "Urgente" }]} />
            <CampoSelecao id="nivel_acesso" rotulo="Nível de acesso" defaultValue={tipo.publico ? "publico" : "restrito"}
              opcoes={Object.entries(rotuloNivel).map(([valor, rotulo]) => ({ valor, rotulo }))} />
          </div>
          <p className="text-sm text-texto-suave">
            Sigiloso: só você, o responsável atual e as pessoas autorizadas veem o documento. Nem o administrador vê sem autorização.
          </p>

          <CampoTexto id="texto" rotulo="Texto" rows={16} key={`t-${modelo?.id}`}
            defaultValue={modelo ? preencherModelo(modelo.texto, valores) : ""} />
        </Formulario>
      )}
    </>
  );
}
