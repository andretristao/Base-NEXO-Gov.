import "server-only";
import { createClient } from "@/lib/supabase/server";

export const POR_PAGINA = 50;

export const rotuloAcao: Record<string, string> = {
  insert: "Inclusão",
  update: "Alteração",
  delete: "Exclusão",
  login: "Login",
  login_2fa: "Login com 2FA",
  "2fa_cadastrado": "2FA cadastrado",
  download_anexo: "Download de anexo",
  visualizacao_anexo: "Visualização de anexo",
  exportacao_usuarios: "Exportação de usuários",
  exportacao_auditoria: "Exportação da auditoria",
  retificacao_identidade: "Retificação de nome/CPF",
};

export const rotuloTabela: Record<string, string> = {
  "public.documentos": "Documento",
  "public.tramitacoes": "Tramitação",
  "public.anexos": "Anexo",
  "public.membros": "Usuário do órgão",
  "public.usuarios": "Cadastro de usuário",
  "public.membro_setores": "Setor secundário",
  "public.setores": "Setor",
  "public.documento_prazos": "Prazo",
  "public.documento_etiquetas": "Etiqueta do documento",
  "public.documento_acessos": "Acesso a sigiloso",
  "public.feriados": "Calendário",
  "public.orgaos": "Dados do órgão",
};

export type FiltrosAuditoria = { de: string; ate: string; acao: string; usuario: string; setor: string; tabela: string };

export type LinhaAuditoria = {
  id: number; acao: string; tabela: string | null; registro_id: string | null; dados_antes: Record<string, unknown> | null;
  dados_depois: Record<string, unknown> | null; detalhes: Record<string, unknown> | null; ip: string | null;
  user_agent: string | null; sessao: string | null; criado_em: string; usuario_id: string | null;
};

const data = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

// Consulta filtrada (RLS: administrador, auditor e equipe NEXO). O filtro por setor usa a
// lotação atual de quem fez a ação (principal ou secundária).
export async function consultarAuditoria(orgaoId: string, f: FiltrosAuditoria, pagina: number | null) {
  const supabase = await createClient();
  let usuarios: string[] | null = null;
  if (f.setor) {
    const [{ data: principais }, { data: secundarios }] = await Promise.all([
      supabase.from("membros").select("usuario_id").eq("orgao_id", orgaoId).eq("setor_id", f.setor),
      supabase.from("membro_setores").select("usuario_id").eq("orgao_id", orgaoId).eq("setor_id", f.setor),
    ]);
    usuarios = [...new Set([...(principais ?? []), ...(secundarios ?? [])].map((m) => m.usuario_id as string))];
    if (!usuarios.length) return { linhas: [] as LinhaAuditoria[], total: 0 };
  }
  let q = supabase
    .from("auditoria")
    .select("id, acao, tabela, registro_id, dados_antes, dados_depois, detalhes, ip, user_agent, sessao, criado_em, usuario_id", { count: "exact" })
    .eq("orgao_id", orgaoId);
  if (data(f.de)) q = q.gte("criado_em", `${f.de}T00:00:00-03:00`);
  if (data(f.ate)) q = q.lte("criado_em", `${f.ate}T23:59:59.999-03:00`);
  if (f.acao) q = q.eq("acao", f.acao);
  if (f.tabela) q = q.eq("tabela", f.tabela);
  if (f.usuario) q = q.eq("usuario_id", f.usuario);
  if (usuarios) q = q.in("usuario_id", usuarios);
  q = q.order("id", { ascending: false });
  const { data: linhas, count } = pagina
    ? await q.range((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA - 1)
    : await q.limit(10000);
  return { linhas: (linhas ?? []) as LinhaAuditoria[], total: count ?? 0 };
}

export function documentoDaLinha(r: LinhaAuditoria) {
  if (r.tabela === "public.documentos") return r.registro_id;
  const d = (r.dados_depois ?? r.dados_antes ?? r.detalhes) as Record<string, unknown> | null;
  return (d?.documento_id as string | undefined) ?? (d?.documento as string | undefined) ?? null;
}

export function camposAlterados(antes: Record<string, unknown> | null, depois: Record<string, unknown> | null) {
  if (!antes || !depois) return null;
  const ignorar = new Set(["atualizado_em"]);
  return Object.keys(depois).filter((k) => !ignorar.has(k) && JSON.stringify(antes[k]) !== JSON.stringify(depois[k]));
}
