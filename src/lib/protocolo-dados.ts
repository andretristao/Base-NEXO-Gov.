import "server-only";
import { cache } from "react";
import type { Etapa, FaseSessao, Fluxo, ResultadoProcesso, Setor, TipoDocumento } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";

export type ConfiguracaoProtocolo = {
  setores: Setor[];
  fluxos: Fluxo[];
  etapas: Etapa[];
  tipos: TipoDocumento[];
  fases: FaseSessao[];
};

// Toda a configuração do protocolo de um órgão, uma vez por requisição.
export const carregarConfiguracao = cache(async (orgaoId: string): Promise<ConfiguracaoProtocolo> => {
  const supabase = await createClient();
  const [setores, fluxos, etapas, tipos, fases] = await Promise.all([
    supabase.from("setores").select("id, nome, sigla, ativo, pai_id, responsavel_id, ramal, email").eq("orgao_id", orgaoId).order("nome"),
    supabase.from("fluxos").select("id, nome, descricao, sequencial").eq("orgao_id", orgaoId).order("nome"),
    supabase.from("etapas").select("id, fluxo_id, nome, ordem, natureza, setor_id, obrigatoria, retornos, setores_recebem, setores_avancam, escolher_setor, modelo_id, prazo_dias, prazo_uteis, pede_resultado").eq("orgao_id", orgaoId).order("ordem"),
    supabase.from("tipos_documento").select("id, nome, sigla, categoria, fluxo_id, publico, ativo, destinos_multiplos, destinatario_externo, numeracao, setores_emissores, formulario_id, mascara").eq("orgao_id", orgaoId).order("nome"),
    supabase.from("fases_sessao").select("id, nome, ordem, ativo").eq("orgao_id", orgaoId).order("ordem"),
  ]);
  return {
    setores: (setores.data ?? []) as Setor[],
    fluxos: (fluxos.data ?? []) as Fluxo[],
    etapas: (etapas.data ?? []) as Etapa[],
    tipos: (tipos.data ?? []) as TipoDocumento[],
    fases: (fases.data ?? []) as FaseSessao[],
  };
});

export type Pessoa = { usuario_id: string; nome: string; setor_id: string | null; cargo: string | null; afastado_ate: string | null };

// Usuários ativos do órgão (nome, setor e cargo) para escolher responsável e autorizados.
export const carregarPessoas = cache(async (orgaoId: string): Promise<Pessoa[]> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("pessoas_do_orgao", { p_orgao: orgaoId });
  return (data ?? []) as Pessoa[];
});

// Lotação do usuário logado no órgão.
export const carregarLotacao = cache(async (orgaoId: string, usuarioId: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("membros")
    .select("setor_id, cargo")
    .eq("orgao_id", orgaoId)
    .eq("usuario_id", usuarioId)
    .maybeSingle();
  return { setor_id: (data?.setor_id as string | null) ?? null, cargo: (data?.cargo as string | null) ?? null };
});

export type Permissoes = {
  acessoTotal: boolean;
  verDadosPessoais: boolean;
  setorPrincipal: string | null;
  setoresSecundarios: string[];
};

// O que o usuário logado alcança no órgão (equipe NEXO e administrador: tudo).
export const carregarPermissoes = cache(async (orgaoId: string, usuarioId: string, papel: string): Promise<Permissoes> => {
  const supabase = await createClient();
  const [{ data: m }, { data: sec }] = await Promise.all([
    supabase.from("membros").select("setor_id, acesso_total, ver_dados_pessoais")
      .eq("orgao_id", orgaoId).eq("usuario_id", usuarioId).maybeSingle(),
    supabase.from("membro_setores").select("setor_id").eq("orgao_id", orgaoId).eq("usuario_id", usuarioId),
  ]);
  const tudo = papel === "superadmin" || papel === "administrador";
  return {
    acessoTotal: tudo || papel === "auditor" || !!m?.acesso_total,
    verDadosPessoais: tudo || !!m?.ver_dados_pessoais,
    setorPrincipal: (m?.setor_id as string | null) ?? null,
    setoresSecundarios: (sec ?? []).map((s) => s.setor_id as string),
  };
});

export type Etiqueta = { id: string; nome: string; cor: string };

export const carregarEtiquetas = cache(async (orgaoId: string): Promise<Etiqueta[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("etiquetas").select("id, nome, cor").eq("orgao_id", orgaoId).order("nome");
  return (data ?? []) as Etiqueta[];
});

export type Assunto = {
  id: string; nome: string; pai_id: string | null; setor_id: string | null; ativo: boolean;
  prazo_dias: number | null; prazo_uteis: boolean; descricao: string | null; formulario_id: string | null;
  fluxo_id?: string | null; setores_abertura?: string[] | null;
};

export const carregarAssuntos = cache(async (orgaoId: string): Promise<Assunto[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("assuntos").select("id, nome, pai_id, setor_id, ativo, prazo_dias, prazo_uteis, descricao, formulario_id, fluxo_id, setores_abertura").eq("orgao_id", orgaoId).order("nome");
  return (data ?? []) as Assunto[];
});

// Documentos exigidos por assunto (obrigatórios ou opcionais, com extensões aceitas).
export type Exigencia = { id: string; assunto_id: string; nome: string; orientacao: string | null; obrigatorio: boolean; extensoes: string[]; ordem: number };

export const carregarExigencias = cache(async (orgaoId: string): Promise<Exigencia[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("assunto_anexos").select("id, assunto_id, nome, orientacao, obrigatorio, extensoes, ordem")
    .eq("orgao_id", orgaoId).order("ordem").order("nome");
  return (data ?? []) as Exigencia[];
});

// Resultados possíveis de um processo (deferido, indeferido...), configurados pelo órgão.
export const carregarResultados = cache(async (orgaoId: string): Promise<ResultadoProcesso[]> => {
  const supabase = await createClient();
  const { data } = await supabase.from("resultados_processo").select("id, nome, sentido, ordem, ativo").eq("orgao_id", orgaoId).order("ordem").order("nome");
  return (data ?? []) as ResultadoProcesso[];
});
