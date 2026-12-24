import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { carregarCarta, carregarServico } from "@/lib/central-dados";
import { exigirAcessoOrgao } from "@/lib/dal";
import { carregarFormularios } from "@/lib/formularios-dados";
import { arvoreSetores } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao } from "@/lib/protocolo-dados";
import { excluirServico, salvarServico } from "../actions";

export const metadata: Metadata = { title: "Serviço da Carta" };

export default async function EditarServico({ params, searchParams }: PageProps<"/[orgao]/painel/configuracao/carta/[id]">) {
  const { orgao: slug, id } = await params;
  const { salvo } = await searchParams;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const novo = id === "novo";
  const [config, assuntos, carta, servico, formularios] = await Promise.all([
    carregarConfiguracao(orgao.id), carregarAssuntos(orgao.id), carregarCarta(orgao.id), novo ? Promise.resolve(null) : carregarServico(orgao.id, id), carregarFormularios(orgao.id),
  ]);
  const opcoesFormulario = formularios.map((f) => ({ valor: f.id, rotulo: f.ativo ? f.nome : `${f.nome} (inativo)` }));
  if (!novo && !servico) notFound();
  const s = servico;
  const opcoesSetor = arvoreSetores(config.setores.filter((x) => x.ativo))
    .map((x) => ({ valor: x.id, rotulo: `${"— ".repeat(x.nivel)}${x.nome} (${x.sigla})` }));
  const opcoesAssunto = arvoreSetores(assuntos.filter((a) => a.ativo)).map((a) => ({ valor: a.id, rotulo: `${"— ".repeat(a.nivel)}${a.nome}` }));
  const opcoesTipo = config.tipos.filter((t) => t.ativo).map((t) => ({ valor: t.id, rotulo: `${t.nome} (${t.sigla})` }));

  return (
    <>
      <nav aria-label="Você está em" className="text-sm"><Link href={`/${slug}/painel/configuracao/carta`}>Carta de Serviços e Central</Link></nav>
      <h1 className="mt-2 text-2xl font-bold">{novo ? "Novo serviço" : s!.nome}</h1>
      {salvo && <p role="status" className="mt-2 font-semibold text-sucesso">Serviço incluído.</p>}
      {!novo && <p className="mt-1"><Link href={`/${slug}/central/servicos/${id}`}>Ver como o cidadão vê</Link></p>}

      <Formulario acao={salvarServico} botao={novo ? "Incluir serviço" : "Salvar serviço"} className="mt-6 max-w-4xl space-y-5">
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="id" value={novo ? "" : id} />
        <div className="grid gap-4 sm:grid-cols-[3fr_1fr]">
          <Campo id="nome" rotulo="Nome do serviço *" defaultValue={s?.nome ?? ""} required />
          <Campo id="ordem" rotulo="Ordem na categoria" type="number" defaultValue={s?.ordem ?? 0} />
        </div>
        <CampoTexto id="descricao" rotulo="Descrição" defaultValue={s?.descricao ?? ""} rows={3} />
        <div className="grid gap-4 sm:grid-cols-3">
          <CampoSelecao id="categoria_id" rotulo="Categoria" vazio="Sem categoria" defaultValue={s?.categoria_id ?? ""}
            opcoes={carta.categorias.map((c) => ({ valor: c.id, rotulo: c.nome }))} />
          <CampoSelecao id="forma" rotulo="Forma de prestação" defaultValue={s?.forma ?? "digital"}
            opcoes={[{ valor: "digital", rotulo: "Digital" }, { valor: "hibrida", rotulo: "Híbrida (digital ou presencial)" }, { valor: "presencial", rotulo: "Somente presencial" }]} />
          <CampoSelecao id="setor_id" rotulo="Setor responsável" vazio="Setor do assunto ou distribuição" opcoes={opcoesSetor} defaultValue={s?.setor_id ?? ""} />
          <CampoSelecao id="tipo_id" rotulo="Tipo de documento do protocolo" vazio="Nenhum (só presencial)" opcoes={opcoesTipo} defaultValue={s?.tipo_id ?? ""}
            ajuda="Obrigatório para atendimento digital." />
          <CampoSelecao id="assunto_id" rotulo="Assunto relacionado" vazio="Nenhum" opcoes={opcoesAssunto} defaultValue={s?.assunto_id ?? ""} />
          <CampoSelecao id="formulario_id" rotulo="Formulário da solicitação" vazio="O do assunto ou do tipo, se houver" opcoes={opcoesFormulario}
            defaultValue={s?.formulario_id ?? ""} ajuda="Campos que o cidadão preenche ao pedir este serviço na Central." />
          <Campo id="custo" rotulo="Custo" defaultValue={s?.custo ?? ""} placeholder="Gratuito" />
        </div>
        <fieldset>
          <legend className="font-semibold">Perfis de usuários destinatários</legend>
          <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2">
            {carta.publicos.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input type="checkbox" name="publicos" value={p.id} defaultChecked={s?.publicos.includes(p.id)} /> {p.nome}
              </label>
            ))}
            {!carta.publicos.length && <p className="text-texto-suave">Cadastre os perfis na tela anterior.</p>}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <CampoTexto id="requisitos" rotulo="Requisitos" defaultValue={s?.requisitos ?? ""} rows={4} ajuda="Um por linha." />
          <CampoTexto id="documentos_necessarios" rotulo="Documentos e informações necessárias" defaultValue={s?.documentos_necessarios ?? ""} rows={4} ajuda="Um por linha." />
          <CampoTexto id="etapas" rotulo="Etapas do processamento" defaultValue={(s?.etapas ?? []).join("\n")} rows={4} ajuda="Uma etapa por linha, na ordem." />
          <CampoTexto id="atendimento_presencial" rotulo="Local e horário do atendimento presencial" defaultValue={s?.atendimento_presencial ?? ""} rows={4} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Campo id="prazo_dias" rotulo="Prazo para atendimento (dias)" type="number" min={1} max={3650} defaultValue={s?.prazo_dias ?? ""} />
          <CampoSelecao id="prazo_uteis" rotulo="Contagem do prazo" defaultValue={s && !s.prazo_uteis ? "corridos" : "uteis"}
            opcoes={[{ valor: "uteis", rotulo: "Dias úteis (calendário do órgão)" }, { valor: "corridos", rotulo: "Dias corridos" }]} />
          <Campo id="palavras_chave" rotulo="Palavras-chave para a busca" defaultValue={s?.palavras_chave ?? ""} />
        </div>
        <fieldset className="rounded border border-borda p-4">
          <legend className="px-1 font-semibold">Situação</legend>
          <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
            <CampoSelecao id="situacao" rotulo="Situação do serviço" defaultValue={s?.situacao ?? "ativo"}
              opcoes={[{ valor: "ativo", rotulo: "Ativo" }, { valor: "suspenso", rotulo: "Suspenso (aparece com aviso, sem solicitação)" }, { valor: "inativo", rotulo: "Inativo (some da Carta)" }]} />
            <Campo id="motivo_suspensao" rotulo="Motivo da suspensão" defaultValue={s?.motivo_suspensao ?? ""} ajuda="Obrigatório quando suspenso." />
            <CampoSelecao id="publico_alvo" rotulo="Quem pode solicitar" defaultValue={s?.publico_alvo ?? "todos"}
              opcoes={[{ valor: "todos", rotulo: "Qualquer pessoa (aparece na Carta)" }, { valor: "servidores", rotulo: "Só servidores do órgão (requerimento pessoal)" }]}
              ajuda="Requerimento pessoal fica fora da Carta pública, com conteúdo restrito ao setor responsável." />
          </div>
        </fieldset>
      </Formulario>

      {!novo && (
        <Formulario acao={excluirServico} botao="Excluir serviço" classeBotao="text-erro underline" className="mt-6">
          <input type="hidden" name="orgao" value={slug} />
          <input type="hidden" name="id" value={id} />
          <p className="text-sm text-texto-suave">Serviço com protocolos continua no histórico deles. Prefira inativar.</p>
        </Formulario>
      )}
    </>
  );
}
