export type TipoOrgao = "prefeitura" | "camara" | "conselho" | "autarquia" | "consorcio";

export type Papel = "administrador" | "gestor" | "editor" | "consulta" | "auditor";

export type Orgao = {
  id: string;
  slug: string;
  nome: string;
  nome_curto: string | null;
  tipo: TipoOrgao;
  cnpj: string | null;
  uf: string;
  municipio: string;
  codigo_ibge: string | null;
  endereco: string | null;
  telefone: string | null;
  email_contato: string | null;
  encarregado_nome: string | null;
  encarregado_email: string | null;
  brasao_url: string | null;
  cor_primaria: string;
  cor_secundaria?: string | null;
  imagem_fundo_url?: string | null;
  dominio: string | null;
  exigir_2fa: boolean;
  limite_usuarios: number | null;
  setor_distribuicao_id?: string | null;
  tipo_esic_id?: string | null;
  central_limite_hora?: number;
  ativo: boolean;
};

export const rotuloPapel: Record<Papel, string> = {
  administrador: "Administrador",
  gestor: "Gestor",
  editor: "Editor",
  consulta: "Consulta",
  auditor: "Auditoria institucional",
};

export const rotuloTipo: Record<TipoOrgao, string> = {
  prefeitura: "Prefeitura",
  camara: "Câmara Municipal",
  conselho: "Conselho",
  autarquia: "Autarquia",
  consorcio: "Consórcio",
};

export function formatarCnpj(cnpj: string | null) {
  if (!cnpj) return null;
  return cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}
