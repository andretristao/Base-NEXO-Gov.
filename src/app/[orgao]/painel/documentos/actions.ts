"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { FORMAS_ALERTA, sincronizarAlertas } from "@/lib/alertas";
import { exigirAcessoOrgao } from "@/lib/dal";
import { cancelarEmailAgendado, emailConfigurado, enviarEmail, escaparHtml } from "@/lib/email";
import { mensagemErro } from "@/lib/erros";
import { origemAtual } from "@/lib/verificacao";
import { createClient } from "@/lib/supabase/server";

const EDITORES = ["administrador", "gestor", "editor"] as const;
const LIMITE_ANEXO = 4 * 1024 * 1024;

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}

const NIVEIS = ["publico", "restrito", "sigiloso"] as const;

function lerNivel(dados: FormData) {
  const valor = texto(dados, "nivel_acesso");
  return (NIVEIS as readonly string[]).includes(valor) ? (valor as (typeof NIVEIS)[number]) : null;
}

function lerData(dados: FormData, campo: string) {
  const valor = texto(dados, campo);
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : null;
}

type Cliente = Awaited<ReturnType<typeof createClient>>;

// Prazo por data ou por quantidade de dias (úteis ou corridos) pelo calendário do órgão.
async function lerPrazo(supabase: Cliente, orgaoId: string, dados: FormData) {
  const data = lerData(dados, "prazo");
  if (data) return data;
  const dias = Number(texto(dados, "prazo_dias"));
  if (!Number.isInteger(dias) || dias <= 0) return null;
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const { data: vencimento } = await supabase.rpc("calcular_prazo", {
    p_orgao: orgaoId, p_inicio: hoje, p_dias: dias, p_uteis: texto(dados, "prazo_contagem") !== "corridos",
  });
  return (vencimento as string | null) ?? null;
}

// Respostas do formulário configurado (JSON gravado pelo componente de preenchimento).
function lerRespostasFormulario(dados: FormData): Record<string, unknown> {
  const bruto = String(dados.get("formulario_respostas") ?? "");
  if (!bruto || bruto.length > 200000) return {};
  try {
    const v = JSON.parse(bruto);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export async function salvarFormularioDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const documento = texto(dados, "documento");
  const supabase = await createClient();
  const { error } = await supabase.rpc("salvar_formulario_documento", {
    p_documento: documento, p_formulario: texto(dados, "formulario_id"), p_respostas: lerRespostasFormulario(dados),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${documento}`);
  return { ok: "Formulário salvo." };
}

export async function criarDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao, usuario } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const tipo = texto(dados, "tipo_id");
  const assunto = texto(dados, "assunto");
  if (!tipo || !assunto) return { erro: "Escolha o tipo e informe o assunto." };
  const setoresDestino = dados.getAll("destinos").map(String).filter(Boolean);
  const setorDestino = texto(dados, "setor_destino");
  const usuarioDestino = texto(dados, "usuario_destino");
  const privado = dados.get("privado") === "on";
  if (privado && !usuarioDestino) return { erro: "Comunicação privada precisa de uma pessoa destinatária." };
  const numeroManual = Number(texto(dados, "numero_manual"));
  const supabase = await createClient();
  const prazo = await lerPrazo(supabase, orgao.id, dados);

  // Atendimento presencial, por telefone ou correspondência: o servidor registra em nome
  // de um usuário externo já cadastrado na Central (req. 089, 115, 119).
  const docRequerente = texto(dados, "requerente_documento").replace(/\D/g, "");
  let perfilExterno: string | null = null;
  if (docRequerente) {
    const { data: perfil } = await supabase.from("perfis_externos").select("id").eq("orgao_id", orgao.id).eq("documento", docRequerente).maybeSingle();
    if (!perfil) return { erro: "Nenhum usuário externo com esse CPF/CNPJ. Peça que ele crie a conta na Central de Atendimento." };
    perfilExterno = perfil.id;
  }

  // Formulário do assunto (ou do tipo): confere as respostas antes de criar o documento.
  const assuntoId = texto(dados, "assunto_id") || null;
  const { data: formularioId } = await supabase.rpc("formulario_para", { p_servico: null, p_assunto: assuntoId, p_tipo: tipo });
  const respostas = lerRespostasFormulario(dados);
  if (formularioId) {
    const { data: form } = await supabase.from("formularios").select("campos").eq("id", formularioId as string).single();
    const { data: perfil } = await supabase.from("usuarios").select("nome, email, cpf").eq("id", usuario.id).maybeSingle();
    const { error: erroForm } = await supabase.rpc("validar_formulario", {
      p_campos: form?.campos ?? [], p_respostas: respostas, p_publico: "interno",
      p_contexto: { nome: perfil?.nome ?? null, email: perfil?.email ?? null, documento: perfil?.cpf ?? null },
    });
    if (erroForm) return { erro: mensagemErro(erroForm) };
  }

  const { data, error } = await supabase
    .from("documentos")
    .insert({
      orgao_id: orgao.id,
      tipo_id: tipo,
      assunto,
      assunto_id: texto(dados, "assunto_id") || null,
      classificacao_id: texto(dados, "classificacao_id") || null,
      interessado: texto(dados, "interessado") || null,
      destinatario: texto(dados, "destinatario") || null,
      texto: texto(dados, "texto") || null,
      nivel_acesso: lerNivel(dados),
      prioridade: texto(dados, "prioridade") === "urgente" ? "urgente" : "normal",
      prazo,
      privado,
      informativa: dados.get("informativa") === "on",
      arquivar_em: lerData(dados, "arquivar_em"),
      perfil_externo_id: perfilExterno,
      ...(Number.isInteger(numeroManual) && numeroManual > 0 ? { numero: numeroManual } : {}),
    })
    .select("id, etapa_id")
    .single();
  if (error) return { erro: mensagemErro(error) };

  if (formularioId) {
    const { error: erroForm } = await supabase.rpc("salvar_formulario_documento", {
      p_documento: data.id, p_formulario: formularioId as string, p_respostas: respostas,
    });
    if (erroForm) return { erro: `Documento criado, mas o formulário não foi gravado: ${mensagemErro(erroForm)}` };
  }

  // Documento complementar (req. 096): fica ligado ao processo de origem nos dois históricos.
  const origem = texto(dados, "origem_id");
  if (origem) {
    const { error: erroVinculo } = await supabase.rpc("vincular_documento", { p_documento: data.id, p_vinculado: origem, p_relacao: "complementar" });
    if (erroVinculo) return { erro: `Documento criado, mas não foi ligado ao processo de origem: ${mensagemErro(erroVinculo)}` };
  }

  // Privado: o destinatário é a única pessoa além do remetente; a lista fecha aqui.
  if (privado) {
    const { error: erroAcesso } = await supabase.from("documento_acessos")
      .insert({ documento_id: data.id, usuario_id: usuarioDestino, orgao_id: orgao.id });
    if (erroAcesso) return { erro: `Documento criado, mas o destinatário não foi gravado: ${mensagemErro(erroAcesso)}` };
  }

  // Circular: um registro por setor de destino, cada um dá ciência.
  if (setoresDestino.length) {
    const { error: erroDestinos } = await supabase.from("documento_destinos").insert(
      setoresDestino.map((setor_id) => ({ orgao_id: orgao.id, documento_id: data.id, setor_id })),
    );
    if (erroDestinos) return { erro: `Documento criado, mas os destinos não foram gravados: ${mensagemErro(erroDestinos)}` };
  }

  // Envio imediato: segunda etapa do fluxo (ex.: "Em tramitação") para o setor/usuário escolhido.
  if (setorDestino || usuarioDestino || setoresDestino.length) {
    const { data: etapaAtual } = await supabase.from("etapas").select("fluxo_id, ordem").eq("id", data.etapa_id).single();
    const { data: proxima } = await supabase
      .from("etapas")
      .select("id")
      .eq("fluxo_id", etapaAtual?.fluxo_id ?? "")
      .eq("natureza", "andamento")
      .gt("ordem", etapaAtual?.ordem ?? 0)
      .order("ordem")
      .limit(1)
      .maybeSingle();
    if (proxima) {
      const { error: erroEnvio } = await supabase.rpc("tramitar_documento", {
        p_documento: data.id,
        p_etapa: proxima.id,
        p_setor: setorDestino || null,
        p_despacho: setoresDestino.length ? "Circular enviada aos setores de destino" : "Documento enviado",
        p_usuario: usuarioDestino || null,
        p_prazo: prazo,
      });
      if (erroEnvio) return { erro: `Documento criado, mas não foi enviado: ${mensagemErro(erroEnvio)}` };
    }
  }

  const rascunho = texto(dados, "rascunho_id");
  if (rascunho) await supabase.from("rascunhos").delete().eq("id", rascunho).eq("orgao_id", orgao.id);

  revalidatePath(`/${slug}/painel`, "layout");
  redirect(`/${slug}/painel/documentos/${data.id}`);
}

export type ResultadoRascunho = { id?: string; versao?: number; conflito?: "versao" | "em_edicao"; editandoPor?: string; erro?: string };

// Chamado pelo salvamento automático do formulário de novo documento.
export async function salvarRascunho(
  slug: string, id: string | null, versao: number | null, tipo: string, titulo: string,
  dados: Record<string, unknown>, compartilhar: boolean,
): Promise<ResultadoRascunho> {
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("salvar_rascunho", {
    p_orgao: orgao.id, p_id: id, p_versao: versao, p_tipo: tipo || null, p_titulo: titulo.slice(0, 300),
    p_dados: dados, p_compartilhado: compartilhar,
  });
  if (error) return { erro: mensagemErro(error) };
  const r = data as { id?: string; versao?: number; conflito?: "versao" | "em_edicao"; editando_por?: string };
  return { id: r.id, versao: r.versao, conflito: r.conflito, editandoPor: r.editando_por };
}

export async function excluirRascunho(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error, count } = await supabase.from("rascunhos").delete({ count: "exact" })
    .eq("id", texto(dados, "id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Só o autor exclui o rascunho." };
  revalidatePath(`/${slug}/painel/rascunhos`);
  return { ok: "Rascunho excluído." };
}

export async function salvarDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const assunto = texto(dados, "assunto");
  if (!assunto) return { erro: "O assunto é obrigatório." };

  const supabase = await createClient();
  const { error, count } = await supabase
    .from("documentos")
    .update(
      {
        assunto,
        interessado: texto(dados, "interessado") || null,
        destinatario: texto(dados, "destinatario") || null,
        texto: texto(dados, "texto") || null,
        prazo: lerData(dados, "prazo"),
        // a classificação só entra aqui enquanto vazia; depois a troca pede justificativa (alterarAssunto)
        ...(dados.has("assunto_id") ? { assunto_id: texto(dados, "assunto_id") || null } : {}),
        prioridade: texto(dados, "prioridade") === "urgente" ? "urgente" : "normal",
        ...(lerNivel(dados) ? { nivel_acesso: lerNivel(dados) } : {}),
      },
      { count: "exact" },
    )
    .eq("id", id)
    .eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi salvo. Confira se a sessão está validada com 2FA." };
  await sincronizarAlertas(supabase, slug, id);

  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: "Documento salvo." };
}

export async function tramitarDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const etapa = texto(dados, "etapa_id");
  if (!etapa) return { erro: "Escolha a etapa de destino." };

  const arquivos = lerArquivos(dados);
  if (typeof arquivos === "string") return { erro: arquivos };

  const supabase = await createClient();
  const { data: doc } = await supabase.from("documentos").select("orgao_id").eq("id", id).maybeSingle();
  if (!doc) return { erro: "Documento não encontrado." };
  // Anexos do despacho sobem antes da tramitação: depois dela o documento pode estar concluído.
  const enviados: { caminho: string; nome: string; tipo: string; tamanho: number }[] = [];
  for (const arquivo of arquivos) {
    const caminho = `${doc.orgao_id}/${id}/${Date.now()}-${nomeSeguro(arquivo.name)}`;
    const envio = await supabase.storage.from("protocolo").upload(caminho, arquivo, { contentType: arquivo.type || "application/octet-stream" });
    if (envio.error) {
      if (enviados.length) await supabase.storage.from("protocolo").remove(enviados.map((e) => e.caminho));
      return { erro: `Não foi possível enviar ${arquivo.name}: ${envio.error.message}` };
    }
    enviados.push({ caminho, nome: arquivo.name, tipo: arquivo.type, tamanho: arquivo.size });
  }
  const { data: registros, error: erroAnexos } = enviados.length
    ? await supabase.from("anexos").insert(enviados.map((e) => ({
        orgao_id: doc.orgao_id, documento_id: id, nome_arquivo: e.nome, caminho: e.caminho, tipo_mime: e.tipo || null, tamanho: e.tamanho,
      }))).select("id")
    : { data: [], error: null };
  if (erroAnexos) {
    await supabase.storage.from("protocolo").remove(enviados.map((e) => e.caminho));
    return { erro: mensagemErro(erroAnexos) };
  }

  const { error } = await supabase.rpc("tramitar_documento", {
    p_documento: id,
    p_etapa: etapa,
    p_setor: texto(dados, "setor_id") || null,
    p_despacho: texto(dados, "despacho") || null,
    p_usuario: texto(dados, "usuario_id") || null,
    p_prazo: lerData(dados, "prazo"),
    p_resultado: texto(dados, "resultado_id") || null,
  });
  if (error) {
    if (registros?.length) {
      await supabase.from("anexos").delete().in("id", registros.map((r) => r.id));
      await supabase.storage.from("protocolo").remove(enviados.map((e) => e.caminho));
    }
    return { erro: mensagemErro(error) };
  }
  if (registros?.length) {
    const { data: ultima } = await supabase.from("tramitacoes").select("id").eq("documento_id", id).order("id", { ascending: false }).limit(1).single();
    if (ultima) await supabase.from("anexos").update({ tramitacao_id: ultima.id }).in("id", registros.map((r) => r.id));
  }
  await sincronizarAlertas(supabase, slug, id);

  revalidatePath(`/${slug}`, "layout");
  return { ok: registros?.length ? `Documento tramitado com ${registros.length} anexo(s).` : "Documento tramitado." };
}

function nomeSeguro(nome: string) {
  return nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80);
}

// Vários arquivos num campo "arquivo" (até 4 MB cada).
function lerArquivos(dados: FormData): File[] | string {
  const arquivos = dados.getAll("arquivo").filter((a): a is File => a instanceof File && a.size > 0);
  const grande = arquivos.find((a) => a.size > LIMITE_ANEXO);
  if (grande) return `${grande.name} passa de 4 MB.`;
  if (arquivos.length > 10) return "Envie no máximo 10 arquivos de cada vez.";
  return arquivos;
}

export async function enviarAnexo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const arquivos = lerArquivos(dados);
  if (typeof arquivos === "string") return { erro: arquivos };
  if (!arquivos.length) return { erro: "Escolha ao menos um arquivo." };

  const supabase = await createClient();
  const nomes: string[] = [];
  for (const arquivo of arquivos) {
    const caminho = `${orgao.id}/${id}/${Date.now()}-${nomeSeguro(arquivo.name)}`;
    const envio = await supabase.storage.from("protocolo").upload(caminho, arquivo, {
      contentType: arquivo.type || "application/octet-stream",
    });
    if (envio.error) return { erro: `Não foi possível enviar ${arquivo.name}: ${envio.error.message}` };
    const { error } = await supabase.from("anexos").insert({
      orgao_id: orgao.id, documento_id: id, nome_arquivo: arquivo.name, caminho,
      tipo_mime: arquivo.type || null, tamanho: arquivo.size,
    });
    if (error) {
      await supabase.storage.from("protocolo").remove([caminho]);
      return { erro: mensagemErro(error) };
    }
    nomes.push(arquivo.name);
  }

  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: `${nomes.length === 1 ? nomes[0] : `${nomes.length} arquivos`} anexado(s).` };
}

export async function removerAnexo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const anexo = texto(dados, "anexo");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("anexos")
    .delete()
    .eq("id", anexo)
    .eq("orgao_id", orgao.id)
    .select("caminho, documento_id");
  if (error) return { erro: mensagemErro(error) };
  if (!data?.length) return { erro: "Não foi possível remover. Documentos concluídos não mudam de anexos." };

  await supabase.storage.from("protocolo").remove([data[0].caminho]);
  revalidatePath(`/${slug}/painel/documentos/${data[0].documento_id}`);
  return { ok: "Anexo removido." };
}

export async function excluirDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const id = texto(dados, "id");

  const supabase = await createClient();
  const { data: doc } = await supabase
    .from("documentos")
    .select("publicado_em, anexos(caminho)")
    .eq("id", id)
    .eq("orgao_id", orgao.id)
    .maybeSingle();
  if (!doc) return { erro: "Documento não encontrado." };
  if (doc.publicado_em) return { erro: "Documento publicado não pode ser excluído; arquive-o." };

  // Arquivos primeiro: a política do Storage exige o documento ainda existente.
  const caminhos = (doc.anexos as { caminho: string }[]).map((a) => a.caminho);
  if (caminhos.length) await supabase.storage.from("protocolo").remove(caminhos);

  const { error, count } = await supabase
    .from("documentos")
    .delete({ count: "exact" })
    .eq("id", id)
    .eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Nada foi excluído. Confira se a sessão está validada com 2FA." };

  revalidatePath(`/${slug}/painel/documentos`);
  redirect(`/${slug}/painel/documentos`);
}

// Arrastar e soltar no quadro de tramitação (ou o seletor "Mover para", sem mouse).
export async function moverDocumento(slug: string, id: string, etapa: string): Promise<{ erro?: string }> {
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("tramitar_documento", {
    p_documento: id,
    p_etapa: etapa,
    p_setor: null,
    p_despacho: null,
  });
  if (error) return { erro: mensagemErro(error) };

  revalidatePath(`/${slug}`, "layout");
  return {};
}

export async function darCiencia(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const { error } = await supabase.rpc("dar_ciencia", { p_destino: texto(dados, "destino") });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Ciência registrada." };
}

export async function concederAcesso(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const usuario = texto(dados, "usuario_id");
  if (!usuario) return { erro: "Escolha a pessoa." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("documento_acessos")
    .insert({ documento_id: id, usuario_id: usuario, orgao_id: orgao.id });
  if (error) return { erro: error.code === "23505" ? "Essa pessoa já tem acesso." : mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: "Acesso concedido." };
}

export async function revogarAcesso(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const supabase = await createClient();
  const { error, count } = await supabase
    .from("documento_acessos")
    .delete({ count: "exact" })
    .eq("documento_id", id)
    .eq("usuario_id", texto(dados, "usuario_id"))
    .eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  if (!count) return { erro: "Não foi possível revogar." };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: "Acesso revogado." };
}

// ---------------------------------------------------------------------------
// Prazos e atividades
// ---------------------------------------------------------------------------

export async function criarPrazo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const descricao = texto(dados, "descricao");
  if (!descricao) return { erro: "Descreva a atividade." };
  const supabase = await createClient();
  const vence = await lerPrazo(supabase, orgao.id, dados);
  if (!vence) return { erro: "Informe a data ou a quantidade de dias." };
  const { error } = await supabase.from("documento_prazos").insert({
    orgao_id: orgao.id, documento_id: id, descricao, vence_em: vence,
    responsavel_id: texto(dados, "responsavel_id") || null, setor_id: texto(dados, "setor_id") || null,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Prazo incluído." };
}

export async function alterarPrazo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const vence = lerData(dados, "vence_em");
  const justificativa = texto(dados, "justificativa");
  if (!vence) return { erro: "Informe a nova data." };
  if (justificativa.length < 3) return { erro: "Informe a justificativa da alteração." };
  const supabase = await createClient();
  const { data: alterados, error } = await supabase.from("documento_prazos")
    .update({ vence_em: vence, justificativa })
    .eq("id", texto(dados, "prazo")).eq("orgao_id", orgao.id).select("documento_id");
  if (error) return { erro: mensagemErro(error) };
  if (!alterados?.length) return { erro: "Nada foi alterado." };
  await sincronizarAlertas(supabase, slug, alterados[0].documento_id);
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Prazo alterado." };
}

export async function concluirPrazo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("concluir_prazo", { p_prazo: texto(dados, "prazo"), p_concluido: texto(dados, "reabrir") !== "1" });
  if (error) return { erro: mensagemErro(error) };
  const { data: prazo } = await supabase.from("documento_prazos").select("documento_id").eq("id", texto(dados, "prazo")).maybeSingle();
  if (prazo) await sincronizarAlertas(supabase, slug, prazo.documento_id);
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: texto(dados, "reabrir") === "1" ? "Prazo reaberto." : "Prazo marcado como realizado." };
}

// ---------------------------------------------------------------------------
// Etiquetas (individual ou em lote)
// ---------------------------------------------------------------------------

export async function aplicarEtiqueta(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const etiqueta = texto(dados, "etiqueta_id");
  const documentos = [...new Set([...dados.getAll("documentos").map(String), texto(dados, "id")].filter(Boolean))];
  if (!etiqueta || !documentos.length) return { erro: "Escolha a etiqueta e ao menos um documento." };
  const supabase = await createClient();
  const { error } = await supabase.from("documento_etiquetas").upsert(
    documentos.map((documento_id) => ({ orgao_id: orgao.id, documento_id, etiqueta_id: etiqueta })),
    { onConflict: "documento_id,etiqueta_id", ignoreDuplicates: true },
  );
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: documentos.length > 1 ? `Etiqueta aplicada em ${documentos.length} documentos.` : "Etiqueta aplicada." };
}

export async function retirarEtiqueta(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.from("documento_etiquetas").delete()
    .eq("documento_id", texto(dados, "id")).eq("etiqueta_id", texto(dados, "etiqueta_id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Etiqueta retirada." };
}

// ---------------------------------------------------------------------------
// Vários setores: encaminhar, despachar/responder/concluir no setor, arquivar na caixa
// ---------------------------------------------------------------------------

export async function encaminharSetores(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const setores = dados.getAll("setores").map(String).filter(Boolean);
  if (!setores.length) return { erro: "Escolha ao menos um setor." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("encaminhar_setores", {
    p_documento: texto(dados, "id"), p_setores: setores, p_despacho: texto(dados, "despacho") || null,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: `Encaminhado a ${data} setor(es).` };
}

export async function movimentarNoSetor(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const acao = texto(dados, "acao");
  const supabase = await createClient();
  const { error } = await supabase.rpc("movimentar_no_setor", {
    p_documento: texto(dados, "id"),
    p_setor: texto(dados, "setor_id"),
    p_tipo: acao === "reabrir" ? "reabertura_setor" : acao === "resposta" ? "resposta" : "despacho",
    p_texto: texto(dados, "texto") || null,
    p_concluir: dados.get("concluir") === "on",
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: acao === "reabrir" ? "Setor reaberto." : dados.get("concluir") === "on" ? "Parte do setor concluída." : "Movimentação registrada." };
}

export async function arquivarNoSetor(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const arquivar = texto(dados, "arquivar") !== "nao";
  const { error } = await supabase.rpc("arquivar_no_setor", { p_destino: texto(dados, "destino"), p_arquivar: arquivar });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: arquivar ? "Arquivado na caixa do setor." : "Voltou para a caixa do setor." };
}

export async function responderCircular(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const resposta = texto(dados, "resposta");
  if (!resposta) return { erro: "Escreva a resposta." };
  const supabase = await createClient();
  const { error } = await supabase.from("documento_respostas").insert({
    orgao_id: orgao.id, documento_id: texto(dados, "id"), texto: resposta,
    restrita: texto(dados, "visibilidade") === "restrita", setor_id: texto(dados, "setor_id") || null,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Resposta registrada." };
}

export async function alternarSilencio(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao, usuario } = await exigirAcessoOrgao(slug);
  const id = texto(dados, "id");
  const supabase = await createClient();
  const { error } = texto(dados, "silenciar") === "sim"
    ? await supabase.from("documento_silenciados").insert({ documento_id: id, orgao_id: orgao.id })
    : await supabase.from("documento_silenciados").delete().eq("documento_id", id).eq("usuario_id", usuario.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: texto(dados, "silenciar") === "sim" ? "Você não receberá avisos deste documento." : "Avisos reativados." };
}

// Resposta direta ao requerente externo, com anexos visíveis a ele na Central (req. 124, 132).
export async function responderRequerente(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const resposta = texto(dados, "resposta");
  if (resposta.length < 2) return { erro: "Escreva a resposta." };
  const arquivos = lerArquivos(dados);
  if (typeof arquivos === "string") return { erro: arquivos };

  const supabase = await createClient();
  const { data: interacao, error } = await supabase.rpc("responder_requerente", { p_documento: id, p_texto: resposta });
  if (error) return { erro: mensagemErro(error) };
  let falhas = 0;
  for (const arquivo of arquivos) {
    const caminho = `${orgao.id}/${id}/${Date.now()}-${nomeSeguro(arquivo.name)}`;
    const envio = await supabase.storage.from("protocolo").upload(caminho, arquivo, { contentType: arquivo.type || "application/octet-stream" });
    if (envio.error) { falhas++; continue; }
    const { error: erroAnexo } = await supabase.from("anexos").insert({
      orgao_id: orgao.id, documento_id: id, nome_arquivo: arquivo.name, caminho, tipo_mime: arquivo.type || null,
      tamanho: arquivo.size, interacao_id: interacao as number, externo: true,
    });
    if (erroAnexo) { falhas++; await supabase.storage.from("protocolo").remove([caminho]); }
  }
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return falhas
    ? { erro: `Resposta enviada, mas ${falhas} anexo(s) falharam.` }
    : { ok: "Resposta enviada. O requerente vê na Central de Atendimento." };
}

// Troca da classificação do assunto com justificativa (req. 133).
export async function alterarAssunto(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const justificativa = texto(dados, "justificativa");
  if (justificativa.length < 5) return { erro: "Informe a justificativa da alteração." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("alterar_assunto", {
    p_documento: id, p_assunto: texto(dados, "novo_assunto") || null, p_justificativa: justificativa,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: "Assunto alterado e registrado no histórico." };
}

// Encerramento definitivo ou reabertura do protocolo, sempre com justificativa (req. 125).
export async function encerrarProtocolo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const encerrar = texto(dados, "acao") !== "reabrir";
  const justificativa = texto(dados, "justificativa");
  if (justificativa.length < 5) return { erro: "Informe a justificativa." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("encerrar_protocolo", { p_documento: id, p_encerrar: encerrar, p_justificativa: justificativa });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: encerrar ? "Protocolo encerrado. O requerente não pode mais interagir." : "Protocolo reaberto." };
}

const PAPEIS_REPRESENTACAO = ["procurador", "representante_legal", "interessado"] as const;

// A equipe registra procurador, representante legal ou interessado a partir do instrumento apresentado (req. 131).
export async function registrarRepresentacao(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const papel = texto(dados, "papel");
  if (!(PAPEIS_REPRESENTACAO as readonly string[]).includes(papel)) return { erro: "Escolha o tipo de representação." };
  const cpf = texto(dados, "representante").replace(/\D/g, "");
  const comprovante = texto(dados, "comprovante");
  if (comprovante.length < 4) return { erro: "Descreva o instrumento apresentado (procuração, contrato social, termo)." };
  const supabase = await createClient();
  const { data: doc } = await supabase.from("documentos").select("perfil_externo_id").eq("id", id).eq("orgao_id", orgao.id).maybeSingle();
  if (!doc?.perfil_externo_id) return { erro: "Este documento não tem requerente externo." };
  const { data: representante } = await supabase.from("perfis_externos").select("id").eq("orgao_id", orgao.id).eq("documento", cpf).maybeSingle();
  if (!representante) return { erro: "Não há cadastro na Central com esse CPF/CNPJ. Peça que a pessoa crie a conta antes." };
  const { error } = await supabase.from("representacoes").insert({
    orgao_id: orgao.id, representado_id: doc.perfil_externo_id, representante_id: representante.id, papel,
    documento_id: texto(dados, "abrangencia") === "todos" ? null : id,
    poderes: texto(dados, "poderes") || null, origem: "atendente", comprovante,
    valido_ate: lerData(dados, "valido_ate"),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: "Representação registrada." };
}

export async function revogarRepresentacaoEquipe(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("revogar_representacao", {
    p_representacao: texto(dados, "representacao"), p_motivo: texto(dados, "motivo") || null,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${texto(dados, "id")}`);
  return { ok: "Representação revogada." };
}

// Prorrogação do prazo do e-SIC por até 10 dias, uma vez, com justificativa (LAI art. 11 § 2º).
export async function prorrogarEsic(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("prorrogar_esic", {
    p_documento: id, p_dias: Number(texto(dados, "dias")) || 10, p_justificativa: texto(dados, "justificativa"),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  const [a, m, d] = String(data).split("-");
  return { ok: `Prazo prorrogado até ${d}/${m}/${a}. O requerente foi avisado na Central.` };
}

// Recebimento de documento ou item físico ligado ao protocolo (req. 189).
export async function registrarRecebimento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const descricao = texto(dados, "descricao");
  const entregue = texto(dados, "entregue_por");
  if (descricao.length < 3) return { erro: "Descreva o que foi recebido." };
  if (entregue.length < 3) return { erro: "Informe quem entregou." };
  const quantidade = Number(texto(dados, "quantidade")) || 1;
  const supabase = await createClient();
  const { data, error } = await supabase.from("recebimentos_fisicos").insert({
    orgao_id: orgao.id, documento_id: id, descricao, quantidade: quantidade > 0 ? quantidade : 1, entregue_por: entregue,
    entregue_por_documento: texto(dados, "entregue_por_documento") || null, observacao: texto(dados, "observacao") || null,
  }).select("id, numero").single();
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return { ok: `Recebimento nº ${data.numero} registrado. Imprima o comprovante para as assinaturas.` };
}

// Ofício eletrônico a destinatário externo (req. 081-084): gera o link único, envia por e-mail
// e registra o aceite ou a falha do provedor. O texto do e-mail não leva o conteúdo do ofício,
// só o aviso e o link, para que a leitura fique registrada.
export async function enviarOficioExterno(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const supabase = await createClient();
  let nome = texto(dados, "nome");
  let email = texto(dados, "email").toLowerCase();
  const contato = texto(dados, "contato_id") || null;
  if (contato) {
    const { data: c } = await supabase.from("contatos").select("nome, email").eq("id", contato).maybeSingle();
    if (!c) return { erro: "Contato não encontrado." };
    nome = nome || c.nome;
    email = email || (c.email ?? "");
  }
  if (nome.length < 2) return { erro: "Informe o nome do destinatário." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { erro: "Informe um e-mail válido para o destinatário." };
  if (!emailConfigurado()) return { erro: "O envio de e-mail ainda não foi configurado no servidor (RESEND_API_KEY)." };

  const { data: criado, error } = await supabase.rpc("criar_envio_oficio", { p_documento: id, p_nome: nome, p_email: email, p_contato: contato });
  if (error) return { erro: mensagemErro(error) };
  const { id: envioId, token } = criado as { id: string; token: string };
  const { data: doc } = await supabase.from("documentos").select("numero, ano, assunto, tipos_documento(nome, sigla)").eq("id", id).single();
  const tipo = (doc?.tipos_documento ?? null) as unknown as { nome: string; sigla: string } | null;
  const titulo = `${tipo?.nome ?? "Ofício"} nº ${doc?.numero ?? "s/n"}/${doc?.ano ?? ""}`;
  const link = `${await origemAtual()}/${slug}/oficio/${token}`;
  const assunto = `${titulo} · ${orgao.nome}`;
  const html = `<p>Prezado(a) ${escaparHtml(nome)},</p>
<p>${escaparHtml(orgao.nome)} enviou a você o <strong>${escaparHtml(titulo)}</strong>${doc?.assunto ? `, sobre <em>${escaparHtml(doc.assunto)}</em>` : ""}.</p>
<p><a href="${link}">Abrir o documento e responder</a></p>
<p style="color:#555;font-size:13px">O link é pessoal e registra a leitura. Se não funcionar, copie e cole no navegador:<br>${link}</p>
<p style="color:#555;font-size:13px">Mensagem automática; responda pela página do documento.</p>`;
  const textoSimples = `Prezado(a) ${nome},\n\n${orgao.nome} enviou a você o ${titulo}${doc?.assunto ? `, sobre ${doc.assunto}` : ""}.\n\nAbra o documento e responda por este link pessoal, que registra a leitura:\n${link}\n\nMensagem automática; responda pela página do documento.`;
  const resultado = await enviarEmail({
    para: email, assunto, html, texto: textoSimples, responderPara: orgao.email_contato, idempotencia: `oficio-${envioId}`,
  });
  await supabase.rpc("registrar_envio_oficio", {
    p_envio: envioId, p_ok: resultado.ok, p_provedor_id: resultado.ok ? resultado.id : null, p_erro: resultado.ok ? null : resultado.erro,
  });
  revalidatePath(`/${slug}/painel/documentos/${id}`);
  return resultado.ok ? { ok: `Enviado a ${nome} <${email}>.` } : { erro: `O e-mail não foi aceito: ${resultado.erro}` };
}

export async function revogarEnvioOficio(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("revogar_envio_oficio", { p_envio: texto(dados, "envio") });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${texto(dados, "id")}`);
  return { ok: "Link revogado. O destinatário não abre mais o documento por ele." };
}

const docId = (dados: FormData) => texto(dados, "documento") || texto(dados, "id");

// Ações sobre um documento já criado que só chamam uma função do banco e recarregam a página.
async function acaoDocumento(dados: FormData, rpc: string, args: Record<string, unknown>, ok: string): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.rpc(rpc, args);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/documentos/${docId(dados)}`);
  return { ok };
}

export async function vincularDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoDocumento(dados, "vincular_documento", {
    p_documento: docId(dados), p_vinculado: texto(dados, "vinculado_id"),
    p_relacao: texto(dados, "relacao") || "referencia", p_versao: texto(dados, "versao_id") || null,
    p_observacao: texto(dados, "observacao") || null,
  }, "Vínculo registrado.");
}

export async function desvincularDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoDocumento(dados, "desvincular_documento", { p_vinculo: texto(dados, "vinculo") }, "Vínculo desfeito.");
}

export async function avaliarAnexo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const situacao = texto(dados, "situacao");
  return acaoDocumento(dados, "avaliar_anexo", { p_anexo: texto(dados, "anexo"), p_situacao: situacao, p_motivo: texto(dados, "motivo") || null },
    situacao === "aprovado" ? "Anexo aprovado." : situacao === "reprovado" ? "Anexo reprovado." : "Avaliação desfeita.");
}

// Sobe ou desce um anexo na lista (req. 108).
export async function moverAnexo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const ordem = dados.getAll("ordem").map(String);
  const i = ordem.indexOf(texto(dados, "anexo"));
  const j = texto(dados, "direcao") === "subir" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ordem.length) return { ok: "Sem mudança." };
  [ordem[i], ordem[j]] = [ordem[j], ordem[i]];
  return acaoDocumento(dados, "ordenar_anexos", { p_documento: docId(dados), p_anexos: ordem }, "Ordem dos anexos salva.");
}

export async function registrarNota(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoDocumento(dados, "registrar_nota_interna", { p_documento: docId(dados), p_texto: texto(dados, "nota") }, "Nota registrada no histórico.");
}

export async function reclassificarDocumento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  return acaoDocumento(dados, "reclassificar_documento", {
    p_documento: docId(dados), p_classificacao: texto(dados, "classificacao_id") || null, p_justificativa: texto(dados, "justificativa"),
  }, "Documento reclassificado. A alteração ficou no histórico.");
}

// ---------------------------------------------------------------------------
// Alertas individuais de vencimento (req. 129)
// ---------------------------------------------------------------------------

export async function salvarAlertaPrazo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao, usuario } = await exigirAcessoOrgao(slug);
  const id = texto(dados, "id");
  const prazo = texto(dados, "prazo_id") || null;
  const dias = Number(texto(dados, "dias_antes"));
  const forma = texto(dados, "forma");
  if (!Number.isInteger(dias) || dias < 0 || dias > 60) return { erro: "Informe de 0 a 60 dias de antecedência." };
  if (!FORMAS_ALERTA.some((f) => f.valor === forma)) return { erro: "Escolha a forma do lembrete." };
  const supabase = await createClient();
  let consulta = supabase.from("alertas_prazo").select("id").eq("usuario_id", usuario.id).eq("documento_id", id);
  consulta = prazo ? consulta.eq("prazo_id", prazo) : consulta.is("prazo_id", null);
  const { data: existente } = await consulta.maybeSingle();
  const { error } = existente
    ? await supabase.from("alertas_prazo").update({ dias_antes: dias, forma }).eq("id", existente.id)
    : await supabase.from("alertas_prazo").insert({ orgao_id: orgao.id, documento_id: id, prazo_id: prazo, dias_antes: dias, forma });
  if (error) return { erro: mensagemErro(error) };
  await sincronizarAlertas(supabase, slug, id);
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: forma === "painel" ? "Alerta salvo: o aviso aparece no seu painel." : "Alerta salvo: o lembrete por e-mail foi agendado." };
}

export async function removerAlertaPrazo(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { usuario } = await exigirAcessoOrgao(slug);
  const supabase = await createClient();
  const { data: alerta } = await supabase.from("alertas_prazo").select("id, documento_id, email_id")
    .eq("id", texto(dados, "alerta")).eq("usuario_id", usuario.id).maybeSingle();
  if (!alerta) return { erro: "Alerta não encontrado." };
  if (alerta.email_id) await cancelarEmailAgendado(alerta.email_id);
  const { error } = await supabase.from("alertas_prazo").delete().eq("id", alerta.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel`, "layout");
  return { ok: "Alerta removido." };
}
