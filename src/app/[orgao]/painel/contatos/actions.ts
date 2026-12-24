"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoFormulario } from "@/components/Formulario";
import { COLUNAS_CONTATO, lerCsv, lerTipoContato, type CampoContato } from "@/lib/contatos";
import { exigirAcessoOrgao } from "@/lib/dal";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";

const EDITORES = ["administrador", "gestor", "editor"] as const;
const LIMITE_IMPORTACAO = 2 * 1024 * 1024;

function texto(dados: FormData, campo: string) {
  return String(dados.get(campo) ?? "").trim();
}
const ouNulo = (v: string) => v || null;

async function camposDoOrgao(orgaoId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("contato_campos").select("id, chave, rotulo, tipo, obrigatorio, ordem").eq("orgao_id", orgaoId).order("ordem");
  return (data ?? []) as CampoContato[];
}

function conferirExtras(campos: CampoContato[], extras: Record<string, string>) {
  for (const c of campos) {
    const v = extras[c.chave] ?? "";
    if (c.obrigatorio && !v) return `Preencha ${c.rotulo}.`;
    if (v && c.tipo === "numero" && !/^-?\d+([.,]\d+)?$/.test(v)) return `${c.rotulo} deve ser um número.`;
    if (v && c.tipo === "data" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${c.rotulo} deve ser uma data (AAAA-MM-DD).`;
  }
  return null;
}

export async function salvarContato(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const id = texto(dados, "id");
  const campos = await camposDoOrgao(orgao.id);
  const extras = Object.fromEntries(campos.map((c) => [c.chave, texto(dados, `extra_${c.chave}`)]).filter(([, v]) => v));
  const problema = conferirExtras(campos, extras);
  if (problema) return { erro: problema };
  const registro = {
    tipo: lerTipoContato(texto(dados, "tipo")), nome: texto(dados, "nome"), documento: ouNulo(texto(dados, "documento")),
    email: ouNulo(texto(dados, "email")), telefone: ouNulo(texto(dados, "telefone")), organizacao: ouNulo(texto(dados, "organizacao")),
    cargo: ouNulo(texto(dados, "cargo")), cep: ouNulo(texto(dados, "cep")), logradouro: ouNulo(texto(dados, "logradouro")),
    numero: ouNulo(texto(dados, "numero")), complemento: ouNulo(texto(dados, "complemento")), bairro: ouNulo(texto(dados, "bairro")),
    municipio: ouNulo(texto(dados, "municipio")), uf: ouNulo(texto(dados, "uf")), observacao: ouNulo(texto(dados, "observacao")),
    extras, ativo: texto(dados, "ativo") !== "nao",
  };
  if (registro.nome.length < 2) return { erro: "Informe o nome." };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("contatos").update(registro).eq("id", id).eq("orgao_id", orgao.id).select("id").single()
    : await supabase.from("contatos").insert({ ...registro, orgao_id: orgao.id }).select("id").single();
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/contatos`);
  if (!id) redirect(`/${slug}/painel/contatos/${data.id}?criado=1`);
  return { ok: "Contato salvo." };
}

export async function excluirContato(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const supabase = await createClient();
  const { error } = await supabase.from("contatos").delete().eq("id", texto(dados, "id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/contatos`);
  redirect(`/${slug}/painel/contatos`);
}

export async function unificarContatos(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  await exigirAcessoOrgao(slug, [...EDITORES]);
  const manter = texto(dados, "manter");
  const remover = String(dados.get("ids") ?? "").split(",").filter((x) => x && x !== manter);
  if (!manter || !remover.length) return { erro: "Escolha o contato que fica." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("unificar_contatos", { p_manter: manter, p_remover: remover });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/contatos`);
  return { ok: `${data} ${data === 1 ? "registro unificado" : "registros unificados"}.` };
}

// Importação por CSV (mesmas colunas da exportação; campos adicionais pelo rótulo).
export async function importarContatos(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, [...EDITORES]);
  const arquivo = dados.get("arquivo");
  if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: "Escolha o arquivo CSV." };
  if (arquivo.size > LIMITE_IMPORTACAO) return { erro: "O arquivo passa de 2 MB; divida em partes." };
  const linhas = lerCsv(await arquivo.text());
  if (linhas.length < 2) return { erro: "O arquivo não tem contatos depois do cabeçalho." };
  const campos = await camposDoOrgao(orgao.id);
  const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const cabecalho = linhas[0].map(normal);
  const posicao = (rotulo: string, chave: string) => cabecalho.findIndex((c) => c === normal(rotulo) || c === chave);
  const fixas = COLUNAS_CONTATO.map(([chave, rotulo]) => [chave, posicao(rotulo, chave)] as const);
  if (!fixas.some(([chave, i]) => chave === "nome" && i >= 0)) return { erro: "O cabeçalho precisa ter a coluna Nome." };
  const extrasPos = campos.map((c) => [c.chave, posicao(c.rotulo, c.chave)] as const).filter(([, i]) => i >= 0);

  const supabase = await createClient();
  const erros: string[] = [];
  let importados = 0;
  for (const [n, celulas] of linhas.slice(1).entries()) {
    const valor = (i: number) => (i >= 0 ? (celulas[i] ?? "").trim() : "");
    const r: Record<string, unknown> = { orgao_id: orgao.id };
    for (const [chave, i] of fixas) r[chave] = valor(i) || null;
    r.tipo = lerTipoContato(String(r.tipo ?? ""));
    const extras = Object.fromEntries(extrasPos.map(([k, i]) => [k, valor(i)]).filter(([, v]) => v));
    r.extras = extras;
    const problema = !r.nome ? "sem nome" : conferirExtras(campos, extras);
    if (problema) { erros.push(`linha ${n + 2}: ${problema}`); continue; }
    const { error } = await supabase.from("contatos").insert(r);
    if (error) erros.push(`linha ${n + 2}: ${mensagemErro(error)}`);
    else importados++;
  }
  revalidatePath(`/${slug}/painel/contatos`);
  const resumo = `${importados} ${importados === 1 ? "contato importado" : "contatos importados"}.`;
  return erros.length
    ? { erro: `${resumo} ${erros.length} com problema: ${erros.slice(0, 8).join("; ")}${erros.length > 8 ? "…" : ""}` }
    : { ok: `${resumo} Confira os possíveis duplicados abaixo.` };
}

export async function salvarCampoContato(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const id = texto(dados, "id");
  const rotulo = texto(dados, "rotulo");
  if (!rotulo) return { erro: "Informe o rótulo." };
  const chave = texto(dados, "chave") || rotulo.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "c_$1").slice(0, 40);
  const tipo = ["texto", "numero", "data"].includes(texto(dados, "tipo")) ? texto(dados, "tipo") : "texto";
  const registro = { rotulo, tipo, obrigatorio: texto(dados, "obrigatorio") === "sim", ordem: Number(texto(dados, "ordem")) || 0 };
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("contato_campos").update(registro).eq("id", id).eq("orgao_id", orgao.id)
    : await supabase.from("contato_campos").insert({ ...registro, chave, orgao_id: orgao.id });
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/contatos`, "layout");
  return { ok: "Campo salvo." };
}

export async function excluirCampoContato(_: EstadoFormulario, dados: FormData): Promise<EstadoFormulario> {
  const slug = texto(dados, "orgao");
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const { error } = await supabase.from("contato_campos").delete().eq("id", texto(dados, "id")).eq("orgao_id", orgao.id);
  if (error) return { erro: mensagemErro(error) };
  revalidatePath(`/${slug}/painel/contatos`, "layout");
  return { ok: "Campo removido. Os valores já gravados ficam no histórico dos contatos." };
}
