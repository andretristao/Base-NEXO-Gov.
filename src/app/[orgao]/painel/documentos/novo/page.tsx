import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { carregarClassificacoes, opcoesClassificacao } from "@/lib/classificacao";
import { SeletorSetor, SeletorSetores } from "@/components/SeletorSetores";
import { EditorTexto } from "@/components/EditorTexto";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores, formatarDataExtenso, identificacao, preencherModelo, rotuloCategoria, rotuloNivel } from "@/lib/protocolo";
import { carregarConfiguracao, carregarLotacao, carregarPessoas } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { criarDocumento } from "../actions";
import { AutoSalvar } from "./AutoSalvar";
import { FormularioDoDocumento } from "./FormularioDoDocumento";
import { carregarFormularios } from "@/lib/formularios-dados";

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

  const supabase = await createClient();

  // Retomar rascunho (?rascunho=id): assume a edição, se ninguém estiver editando.
  type Rascunho = { id: string; tipo_id: string | null; versao: number; compartilhado: boolean; dados: Record<string, string | string[]> };
  let rascunho: Rascunho | null = null;
  let bloqueadoPor: string | null = null;
  if (ler("rascunho")) {
    const { data } = await supabase.from("rascunhos").select("id, tipo_id, versao, compartilhado, dados")
      .eq("id", ler("rascunho")).eq("orgao_id", orgao.id).maybeSingle();
    if (data) {
      rascunho = data as Rascunho;
      const { data: trava } = await supabase.rpc("travar_rascunho", { p_id: rascunho.id });
      const t = trava as { livre: boolean; editando_por?: string; versao?: number } | null;
      if (t && !t.livre) bloqueadoPor = t.editando_por ?? "outra pessoa";
    }
  }
  const r = (k: string) => {
    const v = rascunho?.dados?.[k];
    return typeof v === "string" ? v : undefined;
  };

  const ativos = config.tipos.filter((t) => t.ativo);
  const tipo = ativos.find((t) => t.id === (ler("tipo") || rascunho?.tipo_id)) ?? null;
  const { data: assuntos } = await supabase.from("assuntos").select("id, nome, pai_id, setor_id, formulario_id")
    .eq("orgao_id", orgao.id).eq("ativo", true).order("nome");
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
  const formulariosAtivos = (await carregarFormularios(orgao.id)).filter((f) => f.ativo);
  const mapaFormularios = Object.fromEntries(formulariosAtivos.map((f) => [f.id, { nome: f.nome, descricao: f.descricao, campos: f.campos }]));
  const porAssunto = Object.fromEntries((assuntos ?? []).filter((a) => a.formulario_id && mapaFormularios[a.formulario_id]).map((a) => [a.id, a.formulario_id as string]));
  const plano = opcoesClassificacao(await carregarClassificacoes(orgao.id));
  const { data: perfilUsuario } = await supabase.from("usuarios").select("nome, email, cpf").eq("id", usuario.id).maybeSingle();

  // Documento complementar (?origem=id): aproveita os dados do processo de origem (req. 096).
  const { data: origem } = ler("origem")
    ? await supabase.from("documentos").select("id, protocolo, numero, ano, identificador, assunto, interessado, assunto_id, tipo_id")
        .eq("id", ler("origem")).eq("orgao_id", orgao.id).maybeSingle()
    : { data: null };
  const tipoOrigem = origem ? config.tipos.find((t) => t.id === origem.tipo_id) : undefined;
  const rotuloOrigem = origem ? `${identificacao(tipoOrigem?.sigla ?? "", origem.numero, origem.ano, origem.identificador)} (protocolo ${origem.protocolo})` : "";
  const textoOrigem = origem
    ? `<p>Referência: ${escaparHtml(rotuloOrigem)}${origem.interessado ? `. Interessado: ${escaparHtml(origem.interessado)}` : ""}. Assunto: ${escaparHtml(origem.assunto)}.</p><p></p>`
    : "";

  const meuSetor = config.setores.find((s) => s.id === lotacao.setor_id);
  const valores = {
    orgao: orgao.nome,
    municipio: `${orgao.municipio}/${orgao.uf}`,
    data: formatarDataExtenso(new Date().toISOString()),
    usuario: usuario.nome,
    cargo: lotacao.cargo ?? "",
    setor: meuSetor?.nome ?? "",
    assunto: modelo?.assunto || origem?.assunto || "",
    processo: rotuloOrigem,
    protocolo: origem?.protocolo ?? "",
    interessado: origem?.interessado ?? "",
  };

  const setoresAtivos = arvoreSetores(config.setores.filter((s) => s.ativo));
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

      {origem && (
        <p className="mt-4 rounded border border-borda bg-fundo-suave p-3">
          Documento complementar de <strong>{rotuloOrigem}</strong>. Assunto, interessado e classificação vêm do processo, e o novo
          documento fica ligado ao histórico dele. Nos modelos, use {"{processo}"}, {"{protocolo}"} e {"{interessado}"}.
        </p>
      )}

      <form method="get" className="mt-6 grid max-w-3xl items-end gap-3 rounded border border-borda p-4 sm:grid-cols-[1fr_1fr_auto]">
        <CampoSelecao id="tipo" rotulo="1. Tipo de documento" opcoes={opcoesTipo} vazio="Escolha o tipo"
          defaultValue={tipo?.id ?? ""} required />
        <CampoSelecao id="modelo" rotulo="Modelo de texto (opcional)" vazio={tipo ? "Sem modelo" : "Escolha o tipo antes"}
          defaultValue={modelo?.id ?? ""} opcoes={(modelos ?? []).map((m) => ({ valor: m.id, rotulo: m.nome }))} />
        {rascunho && <input type="hidden" name="rascunho" value={rascunho.id} />}
        {origem && <input type="hidden" name="origem" value={origem.id} />}
        <button type="submit" className="rounded border border-borda px-4 py-2 font-semibold">Continuar</button>
      </form>

      {tipo && (
        <Formulario acao={criarDocumento} botao={tipo.destinos_multiplos ? "Criar e enviar circular" : "Protocolar"}
          className="mt-6 max-w-4xl space-y-4">
          <input type="hidden" name="orgao" value={slug} />
          <input type="hidden" name="tipo_id" value={tipo.id} />
          {origem && <input type="hidden" name="origem_id" value={origem.id} />}
          <h2 className="text-xl font-semibold">2. {tipo.nome}</h2>
          <AutoSalvar slug={slug} tipoId={tipo.id} rascunhoInicial={rascunho?.id} versaoInicial={rascunho?.versao}
            compartilhadoInicial={rascunho?.compartilhado} bloqueadoPor={bloqueadoPor} />
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <Campo id="assunto" rotulo="Assunto" required maxLength={500}
              defaultValue={r("assunto") ?? (modelo?.assunto || origem?.assunto || "")} key={`a-${modelo?.id}`} />
            <CampoSelecao id="assunto_id" rotulo="Classificação do assunto" vazio="Sem classificação"
              defaultValue={r("assunto_id") ?? origem?.assunto_id ?? ""}
              opcoes={(assuntos ?? []).map((a) => ({ valor: a.id, rotulo: a.pai_id ? `— ${a.nome}` : a.nome }))} />
          </div>
          {plano.length > 0 && (
            <CampoSelecao id="classificacao_id" rotulo="Classificação documental (plano de classificação)" vazio="Automática, pelas regras do plano"
              defaultValue={r("classificacao_id") ?? ""} opcoes={plano}
              ajuda="Sem escolha, o sistema aplica a regra do assunto, do tipo ou do serviço." />
          )}

          <FormularioDoDocumento formularios={mapaFormularios} porAssunto={porAssunto}
            doTipo={tipo.formulario_id && mapaFormularios[tipo.formulario_id] ? tipo.formulario_id : null}
            contexto={{ nome: perfilUsuario?.nome ?? "", email: perfilUsuario?.email ?? "", documento: perfilUsuario?.cpf ?? "",
              hoje: new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) }} />

          {tipo.destinatario_externo && (
            <Campo id="destinatario" rotulo="Destinatário externo" defaultValue={r("destinatario")}
              ajuda="Nome, cargo e órgão ou empresa. Ex.: Sr. João Silva, Diretor da Escola Estadual X." />
          )}
          <Campo id="interessado" rotulo="Interessado (opcional)" ajuda="Pessoa ou entidade a quem o assunto se refere." defaultValue={r("interessado") ?? origem?.interessado ?? ""} />
          <Campo id="requerente_documento" rotulo="CPF/CNPJ do requerente externo (opcional)" inputMode="numeric"
            ajuda="Atendimento no balcão, telefone ou carta: o protocolo fica no cadastro da pessoa na Central e ela acompanha por lá." />

          {tipo.numeracao === "manual" && (
            <Campo id="numero_manual" rotulo={`Número do ${tipo.nome.toLowerCase()}`} type="number" min={1} required
              defaultValue={r("numero_manual")} ajuda="Este tipo usa numeração manual. O sistema não aceita número repetido no ano." />
          )}

          {tipo.destinos_multiplos ? (
            <>
              <SeletorSetores nome="destinos" legenda="Setores de destino" setores={setoresAtivos}
                ajuda="Cada setor marcado recebe a circular, registra a ciência e conclui a sua parte."
                iniciais={Array.isArray(rascunho?.dados?.destinos) ? (rascunho!.dados.destinos as string[]) : []} />
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex items-start gap-2 rounded border border-borda p-3">
                  <input type="checkbox" name="informativa" className="mt-1" defaultChecked={r("informativa") === "on"} />
                  <span><strong>Meramente informativa</strong><span className="block text-sm text-texto-suave">Não admite respostas nem encaminhamento. A ciência conclui a parte do setor.</span></span>
                </label>
                <Campo id="arquivar_em" rotulo="Arquivar automaticamente em (opcional)" type="date" defaultValue={r("arquivar_em")}
                  ajuda="Nessa data a circular sai das caixas dos setores de destino." />
              </div>
            </>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <SeletorSetor idCampo="setor_destino" rotulo="Enviar para o setor" vazio="Não enviar agora (fica comigo)"
                  setores={setoresAtivos} inicial={r("setor_destino") ?? ""} />
                <CampoSelecao id="usuario_destino" rotulo="Responsável (opcional)" vazio="Qualquer pessoa do setor"
                  opcoes={opcoesPessoa} defaultValue={r("usuario_destino")} />
              </div>
              <label className="flex items-start gap-2 rounded border border-borda p-3">
                <input type="checkbox" name="privado" className="mt-1" defaultChecked={r("privado") === "on"} />
                <span><strong>Comunicação privada</strong><span className="block text-sm text-texto-suave">Só você e a pessoa responsável escolhida acima veem o documento, os despachos e os anexos. A privacidade não pode ser alterada depois.</span></span>
              </label>
            </>
          )}

          <fieldset className="rounded border border-borda p-4">
            <legend className="px-1 font-semibold">Prazo para resposta</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo id="prazo" rotulo="Data" type="date" defaultValue={r("prazo")} />
              <Campo id="prazo_dias" rotulo="ou em quantos dias" type="number" min={1} max={365} defaultValue={r("prazo_dias")}
                ajuda="Calculado pelo calendário do órgão." />
              <CampoSelecao id="prazo_contagem" rotulo="Contagem" defaultValue={r("prazo_contagem") ?? "uteis"}
                opcoes={[{ valor: "uteis", rotulo: "Dias úteis" }, { valor: "corridos", rotulo: "Dias corridos" }]} />
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <CampoSelecao id="prioridade" rotulo="Prioridade" defaultValue={r("prioridade") ?? "normal"}
              opcoes={[{ valor: "normal", rotulo: "Normal" }, { valor: "urgente", rotulo: "Urgente" }]} />
            <CampoSelecao id="nivel_acesso" rotulo="Nível de acesso" defaultValue={r("nivel_acesso") ?? (tipo.publico ? "publico" : "restrito")}
              opcoes={Object.entries(rotuloNivel).map(([valor, rotulo]) => ({ valor, rotulo }))} />
          </div>
          <p className="text-sm text-texto-suave">
            Sigiloso: só você, o responsável atual e as pessoas autorizadas veem o documento. Nem o administrador vê sem autorização.
          </p>

          <EditorTexto nome="texto" rotulo="Texto" key={`t-${modelo?.id}-${rascunho?.id}`}
            ajuda="Use a barra para formatar. O corretor ortográfico do navegador sublinha palavras com erro."
            valorInicial={r("texto") ?? (modelo ? preencherModelo(modelo.texto, valores) : textoOrigem)} />
        </Formulario>
      )}
    </>
  );
}

function escaparHtml(t: string) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
