"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { conferirHumano, tokenCaptcha } from "@/lib/antiabuso";
import { lerArquivos, nomeSeguro } from "@/lib/arquivos";
import { textoParaHtml } from "@/lib/central";
import { cnpjValido, cpfValido } from "@/lib/dados-pessoais";
import { getOrgaoPorSlug, getUsuarioAtual } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { destinoSeguro } from "@/lib/redirecionamento";
import { createClient } from "@/lib/supabase/server";
import { origemAtual } from "@/lib/verificacao";

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}

async function orgaoDoFormulario(dados: FormData) {
  const orgao = await getOrgaoPorSlug(texto(dados, "orgao"));
  if (!orgao || !orgao.ativo) throw new Error("órgão inválido");
  return orgao;
}

function destinoCentral(slug: string, dados: FormData) {
  const padrao = `/${slug}/central`;
  const destino = destinoSeguro(dados.get("proximo"), padrao);
  return destino.startsWith(`/${slug}/`) ? destino : padrao;
}

export async function entrarCentral(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const humano = await conferirHumano(dados);
  if (humano) return { erro: humano };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: texto(dados, "email").toLowerCase(),
    password: String(dados.get("senha") ?? ""),
    options: { captchaToken: tokenCaptcha(dados) },
  });
  if (error) return { erro: "E-mail ou senha incorretos." };
  await supabase.rpc("registrar_evento", { p_orgao: orgao.id, p_acao: "login_central", p_detalhes: {} });
  redirect(destinoCentral(orgao.slug, dados));
}

export async function criarContaCentral(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const humano = await conferirHumano(dados);
  if (humano) return { erro: humano };
  const email = texto(dados, "email").toLowerCase();
  const senha = String(dados.get("senha") ?? "");
  const nome = texto(dados, "nome");
  if (nome.length < 3) return { erro: "Informe seu nome completo." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { erro: "Informe um e-mail válido." };
  if (senha.length < 10) return { erro: "A senha precisa ter ao menos 10 caracteres." };
  if (senha !== String(dados.get("senha2") ?? "")) return { erro: "As senhas não conferem." };
  if (dados.get("aceite") !== "on") return { erro: "Para criar a conta, aceite a política de privacidade." };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password: senha,
    options: {
      data: { nome },
      captchaToken: tokenCaptcha(dados),
      emailRedirectTo: `${await origemAtual()}/${orgao.slug}/central/confirmar?proximo=${encodeURIComponent(`/${orgao.slug}/central/cadastro`)}`,
    },
  });
  if (error) {
    if (/already|registered/i.test(error.message)) return { erro: "Este e-mail já tem conta. Use a opção Entrar." };
    if (/signups? not allowed|disabled/i.test(error.message)) return { erro: "O cadastro pela internet está desativado neste momento. Procure o atendimento presencial." };
    return { erro: "Não foi possível criar a conta. Tente de novo em alguns minutos." };
  }
  if (!data.session) {
    return { ok: "Conta criada. Enviamos um link de confirmação para o seu e-mail; abra-o para continuar." };
  }
  redirect(`/${orgao.slug}/central/cadastro`);
}

export async function salvarCadastro(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const usuario = await getUsuarioAtual();
  if (!usuario) redirect(`/${orgao.slug}/central/entrar`);

  const tipo = texto(dados, "tipo") === "pj" ? "pj" : "pf";
  const documento = texto(dados, "documento").replace(/\D/g, "");
  if (tipo === "pf" ? !cpfValido(documento) : !cnpjValido(documento)) return { erro: tipo === "pf" ? "CPF inválido." : "CNPJ inválido." };
  const cep = texto(dados, "cep").replace(/\D/g, "");
  if (cep && cep.length !== 8) return { erro: "CEP deve ter 8 dígitos." };
  const valores = {
    tipo,
    nome: texto(dados, "nome"),
    documento,
    email: usuario.email.toLowerCase(),
    telefone: texto(dados, "telefone") || null,
    publico_id: texto(dados, "publico_id") || null,
    cep: cep || null,
    logradouro: texto(dados, "logradouro") || null,
    numero: texto(dados, "numero") || null,
    complemento: texto(dados, "complemento") || null,
    bairro: texto(dados, "bairro") || null,
    municipio: texto(dados, "municipio") || null,
    uf: texto(dados, "uf").toUpperCase().slice(0, 2) || null,
  };
  if (valores.nome.length < 2) return { erro: "Informe o nome." };

  const supabase = await createClient();
  const { data: atual } = await supabase.from("perfis_externos").select("id").eq("orgao_id", orgao.id).eq("usuario_id", usuario.id).maybeSingle();
  if (!atual && dados.get("aceite") !== "on") return { erro: "Aceite a política de privacidade para concluir o cadastro." };
  const { error } = atual
    ? await supabase.from("perfis_externos").update(valores).eq("id", atual.id)
    : await supabase.from("perfis_externos").insert({ ...valores, orgao_id: orgao.id, usuario_id: usuario.id });
  if (error) {
    if (error.code === "23505") return { erro: "Este CPF/CNPJ já está cadastrado com outra conta. Procure o atendimento." };
    return { erro: mensagemErro(error) };
  }
  revalidatePath(`/${orgao.slug}/central`, "layout");
  const proximo = texto(dados, "proximo");
  if (!atual && proximo) redirect(destinoCentral(orgao.slug, dados));
  return { ok: atual ? "Cadastro atualizado." : "Cadastro concluído. Você já pode solicitar serviços." };
}

type Cliente = Awaited<ReturnType<typeof createClient>>;

// Sobe os arquivos para a pasta do protocolo e registra como anexos visíveis ao requerente.
type ArquivoEnvio = File | { arquivo: File; exigencia: string };

async function enviarArquivosCentral(supabase: Cliente, orgaoId: string, documento: string, interacao: number | null, itens: ArquivoEnvio[]) {
  const enviados: { nome: string; caminho: string; tipo: string; tamanho: number; exigencia?: string }[] = [];
  for (const item of itens) {
    const arquivo = item instanceof File ? item : item.arquivo;
    const caminho = `${orgaoId}/${documento}/central/${Date.now()}-${nomeSeguro(arquivo.name)}`;
    const envio = await supabase.storage.from("protocolo").upload(caminho, arquivo, { contentType: arquivo.type || "application/octet-stream" });
    if (envio.error) return `Não foi possível enviar ${arquivo.name}.`;
    enviados.push({
      nome: arquivo.name, caminho, tipo: arquivo.type || "application/octet-stream", tamanho: arquivo.size,
      ...(item instanceof File ? {} : { exigencia: item.exigencia }),
    });
  }
  if (!enviados.length) return null;
  const { error } = await supabase.rpc("central_registrar_anexos", { p_documento: documento, p_interacao: interacao, p_anexos: enviados });
  if (error) {
    await supabase.storage.from("protocolo").remove(enviados.map((e) => e.caminho));
    return mensagemErro(error);
  }
  return null;
}

// respostas do formulário configurado (JSON gravado pelo componente de preenchimento)
function lerRespostas(dados: FormData) {
  const bruto = String(dados.get("formulario_respostas") ?? "");
  if (!bruto || bruto.length > 200000) return null;
  try {
    const v = JSON.parse(bruto);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export async function solicitarServico(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const usuario = await getUsuarioAtual();
  if (!usuario) redirect(`/${orgao.slug}/central/entrar`);
  const humano = await conferirHumano(dados);
  if (humano) return { erro: humano };
  const descricao = texto(dados, "descricao");
  if (descricao.length < 10) return { erro: "Descreva sua solicitação com pelo menos 10 caracteres." };
  if (descricao.length > 10000) return { erro: "A descrição passou de 10.000 caracteres. Anexe o texto como arquivo." };
  const arquivos = lerArquivos(dados);
  if (typeof arquivos === "string") return { erro: arquivos };
  if (dados.get("declaracao") !== "on") return { erro: "Confirme que as informações são verdadeiras." };

  const supabase = await createClient();
  // documentos exigidos pelo assunto do serviço: cada um tem seu campo de arquivo
  const { data: servico } = await supabase.from("servicos").select("assunto_id").eq("id", texto(dados, "servico")).eq("orgao_id", orgao.id).maybeSingle();
  const { data: exigencias } = servico?.assunto_id
    ? await supabase.from("assunto_anexos").select("id, nome, obrigatorio, extensoes").eq("assunto_id", servico.assunto_id)
    : { data: [] };
  const exigidos: { arquivo: File; exigencia: string }[] = [];
  for (const e of (exigencias ?? []) as { id: string; nome: string; obrigatorio: boolean; extensoes: string[] }[]) {
    const lidos = lerArquivos(dados, `exig_${e.id}`);
    if (typeof lidos === "string") return { erro: lidos };
    if (e.obrigatorio && !lidos.length) return { erro: `Anexe o documento obrigatório: ${e.nome}.` };
    for (const arquivo of lidos) {
      const ext = arquivo.name.split(".").pop()?.toLowerCase() ?? "";
      if (e.extensoes.length && !e.extensoes.includes(ext)) return { erro: `${e.nome} aceita só arquivos ${e.extensoes.join(", ")}.` };
      exigidos.push({ arquivo, exigencia: e.id });
    }
  }
  if (exigidos.length + arquivos.length > 10) return { erro: "Envie no máximo 10 arquivos nesta solicitação." };

  const { data, error } = await supabase.rpc("central_abrir_protocolo", {
    p_servico: texto(dados, "servico"),
    p_texto: textoParaHtml(descricao),
    p_assunto: texto(dados, "assunto") || null,
    p_formulario: lerRespostas(dados),
  });
  if (error) return { erro: mensagemErro(error) };
  const doc = data as { id: string };
  const falha = await enviarArquivosCentral(supabase, orgao.id, doc.id, null, [...exigidos, ...arquivos]);
  revalidatePath(`/${orgao.slug}/central/protocolos`);
  redirect(`/${orgao.slug}/central/protocolos/${doc.id}?novo=1${falha ? "&anexo=falhou" : ""}`);
}

export async function enviarMensagem(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const documento = texto(dados, "documento");
  const mensagem = texto(dados, "mensagem");
  if (mensagem.length < 2) return { erro: "Escreva a mensagem." };
  if (mensagem.length > 10000) return { erro: "A mensagem passou de 10.000 caracteres." };
  const arquivos = lerArquivos(dados);
  if (typeof arquivos === "string") return { erro: arquivos };
  const humano = await conferirHumano(dados);
  if (humano) return { erro: humano };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("central_interagir", { p_documento: documento, p_texto: mensagem });
  if (error) return { erro: mensagemErro(error) };
  const falha = await enviarArquivosCentral(supabase, orgao.id, documento, data as number, arquivos);
  revalidatePath(`/${orgao.slug}/central/protocolos/${documento}`);
  return falha ? { erro: `Mensagem enviada, mas os anexos falharam: ${falha}` } : { ok: "Mensagem enviada ao setor responsável." };
}

export async function avaliarAtendimento(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const documento = texto(dados, "documento");
  const nota = Number(texto(dados, "nota"));
  if (!Number.isInteger(nota) || nota < 1 || nota > 5) return { erro: "Escolha uma nota de 1 a 5." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("central_avaliar", {
    p_documento: documento, p_nota: nota, p_comentario: texto(dados, "comentario") || null,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${orgao.slug}/central/protocolos/${documento}`);
  return { ok: "Obrigado pela avaliação." };
}

// O titular autoriza procurador ou interessado já cadastrado na Central (req. 131).
export async function autorizarRepresentante(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const usuario = await getUsuarioAtual();
  if (!usuario) redirect(`/${orgao.slug}/central/entrar`);
  const documento = texto(dados, "representante").replace(/\D/g, "");
  if (documento.length !== 11 && documento.length !== 14) return { erro: "Informe o CPF ou CNPJ de quem você vai autorizar." };
  const papel = texto(dados, "papel") === "interessado" ? "interessado" : "procurador";
  const valido = texto(dados, "valido_ate");
  const protocolo = texto(dados, "documento") || null;
  const supabase = await createClient();
  const { error } = await supabase.rpc("central_autorizar_representante", {
    p_orgao: orgao.id, p_documento_representante: documento, p_papel: papel, p_documento: protocolo,
    p_poderes: texto(dados, "poderes") || null, p_valido_ate: /^\d{4}-\d{2}-\d{2}$/.test(valido) ? valido : null,
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(protocolo ? `/${orgao.slug}/central/protocolos/${protocolo}` : `/${orgao.slug}/central/procuradores`);
  return { ok: papel === "procurador" ? "Procurador autorizado." : "Interessado autorizado a acompanhar." };
}

// Revogação pelo titular ou renúncia de quem foi autorizado.
export async function revogarRepresentante(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const supabase = await createClient();
  const { error } = await supabase.rpc("revogar_representacao", { p_representacao: texto(dados, "representacao"), p_motivo: texto(dados, "motivo") || null });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${orgao.slug}/central`, "layout");
  return { ok: "Autorização encerrada." };
}

// Recusa de assinatura pelo signatário externo (req. 139): fica no histórico do documento.
export async function recusarAssinaturaCentral(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const orgao = await orgaoDoFormulario(dados);
  const usuario = await getUsuarioAtual();
  if (!usuario) return { erro: "Entre na Central para continuar." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("encerrar_solicitacao_assinatura", {
    p_solicitacao: texto(dados, "solicitacao"), p_situacao: "recusada", p_motivo: texto(dados, "motivo"),
  });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${orgao.slug}/central/assinaturas`);
  return { ok: "Assinatura recusada. O órgão vê o motivo no histórico do documento." };
}
