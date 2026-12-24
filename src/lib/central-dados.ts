import "server-only";
import { cache } from "react";
import type { CategoriaCarta, PerfilExterno, PublicoCarta, ServicoCarta } from "@/lib/central";
import { getUsuarioAtual } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";

const COLUNAS_SERVICO =
  "id, categoria_id, nome, descricao, tipo_id, assunto_id, formulario_id, setor_id, forma, publicos, requisitos, documentos_necessarios, etapas, prazo_dias, prazo_uteis, atendimento_presencial, custo, palavras_chave, ordem, situacao, motivo_suspensao, publico_alvo";

// Carta de Serviços do órgão. O RLS entrega ao público só o que não está inativo;
// a equipe do órgão recebe tudo (o filtro da tela decide o que mostrar).
export const carregarCarta = cache(async (orgaoId: string) => {
  const supabase = await createClient();
  const [categorias, publicos, servicos, setores] = await Promise.all([
    supabase.from("carta_categorias").select("id, nome, descricao, icone, ordem, ativo").eq("orgao_id", orgaoId).order("ordem").order("nome"),
    supabase.from("carta_publicos").select("id, nome, ordem, ativo").eq("orgao_id", orgaoId).order("ordem").order("nome"),
    supabase.from("servicos").select(COLUNAS_SERVICO).eq("orgao_id", orgaoId).order("ordem").order("nome"),
    // nomes dos setores responsáveis (o público não lê a tabela de setores; usa a lista do serviço)
    supabase.from("setores").select("id, nome, sigla").eq("orgao_id", orgaoId),
  ]);
  return {
    categorias: (categorias.data ?? []) as CategoriaCarta[],
    publicos: (publicos.data ?? []) as PublicoCarta[],
    servicos: (servicos.data ?? []) as ServicoCarta[],
    setores: (setores.data ?? []) as { id: string; nome: string; sigla: string }[],
  };
});

export const carregarServico = cache(async (orgaoId: string, id: string) => {
  const supabase = await createClient();
  const { data } = await supabase.from("servicos").select(COLUNAS_SERVICO).eq("orgao_id", orgaoId).eq("id", id).maybeSingle();
  return (data as ServicoCarta | null) ?? null;
});

// Usuário logado e o cadastro dele na Central do órgão (null = ainda não completou).
export const carregarUsuarioCentral = cache(async (orgaoId: string) => {
  const usuario = await getUsuarioAtual();
  if (!usuario) return { usuario: null, perfil: null };
  const supabase = await createClient();
  const { data } = await supabase
    .from("perfis_externos")
    .select("id, tipo, nome, documento, email, telefone, publico_id, cep, logradouro, numero, complemento, bairro, municipio, uf")
    .eq("orgao_id", orgaoId)
    .eq("usuario_id", usuario.id)
    .maybeSingle();
  return { usuario, perfil: (data as PerfilExterno | null) ?? null };
});
