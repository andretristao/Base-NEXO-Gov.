// Central de Atendimento e Carta de Serviços: tipos e rótulos usados no portal e no painel.

export type FormaServico = "digital" | "presencial" | "hibrida";
export type SituacaoServico = "ativo" | "suspenso" | "inativo";
export type FormaAbertura = "interna" | "central" | "atendente";

export type CategoriaCarta = { id: string; nome: string; descricao: string | null; icone: string; ordem: number; ativo: boolean };
export type PublicoCarta = { id: string; nome: string; ordem: number; ativo: boolean };

export type ServicoCarta = {
  id: string;
  categoria_id: string | null;
  nome: string;
  descricao: string;
  tipo_id: string | null;
  assunto_id: string | null;
  formulario_id: string | null;
  setor_id: string | null;
  forma: FormaServico;
  publicos: string[];
  requisitos: string | null;
  documentos_necessarios: string | null;
  etapas: string[];
  prazo_dias: number | null;
  prazo_uteis: boolean;
  atendimento_presencial: string | null;
  custo: string | null;
  palavras_chave: string | null;
  ordem: number;
  situacao: SituacaoServico;
  motivo_suspensao: string | null;
  publico_alvo: "todos" | "servidores";
};

export type PerfilExterno = {
  id: string;
  tipo: "pf" | "pj";
  nome: string;
  documento: string;
  email: string;
  telefone: string | null;
  publico_id: string | null;
  cep: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  uf: string | null;
};

export type Comprovante = {
  id: string;
  protocolo: string;
  codigo_verificador: string;
  criado_em: string;
  assunto: string;
  servico: string | null;
  tipo: string;
  numero: number;
  ano: number;
  sigla: string;
  setor: string | null;
  forma_abertura: FormaAbertura;
  requerente: string | null;
  documento_requerente: string | null;
  vence_em: string | null;
};

export type ArquivoCentral = { id: string; nome: string; tamanho: number | null };

export type ProtocoloCentral = Comprovante & {
  texto: string | null;
  situacao: string;
  aberto: boolean;
  arquivado_em: string | null;
  encerrado_em: string | null;
  titular: boolean;
  papel: PapelRepresentacao | null;
  pode_interagir: boolean;
  representantes: { id: string; nome: string; papel: PapelRepresentacao; geral: boolean }[];
  setores: string[];
  movimentacoes: { data: string; etapa: string; setor: string | null; tipo: string }[];
  interacoes: { id: number; lado: "externo" | "interno"; autor: string; proprio: boolean; texto: string; criado_em: string; anexos: ArquivoCentral[] }[];
  anexos: ArquivoCentral[];
  avaliacao: { nota: number; comentario: string | null; criado_em: string } | null;
};

export type PapelRepresentacao = "procurador" | "representante_legal" | "interessado";

export const ROTULO_PAPEL_EXTERNO: Record<PapelRepresentacao, string> = {
  procurador: "Procurador (age por você)",
  representante_legal: "Representante legal",
  interessado: "Interessado (só acompanha)",
};

export type MinhaRepresentacao = {
  id: string; sentido: "concedida" | "recebida"; nome: string; papel: PapelRepresentacao; documento_id: string | null;
  protocolo: string | null; poderes: string | null; origem: "central" | "atendente"; valido_ate: string | null; criado_em: string;
};

export type ProtocoloRepresentado = {
  id: string; protocolo: string; assunto: string; representado: string; papel: PapelRepresentacao;
  situacao: string; setor: string | null; criado_em: string; concluido: boolean;
};

export type ItemMeusProtocolos = {
  id: string;
  protocolo: string;
  assunto: string;
  servico: string | null;
  tipo: string;
  situacao: string;
  setor: string | null;
  criado_em: string;
  ultima_movimentacao: string | null;
  concluido: boolean;
  respostas_novas: number;
  vence_em: string | null;
  anexos: number;
};

export const ROTULO_FORMA: Record<FormaServico, string> = {
  digital: "Digital (pela internet)",
  presencial: "Presencial",
  hibrida: "Digital ou presencial",
};

export const ROTULO_ABERTURA: Record<FormaAbertura, string> = {
  interna: "Interna (servidor)",
  central: "Central de Atendimento (on-line)",
  atendente: "Atendente (presencial, telefone ou correspondência)",
};

export function aceitaOnline(s: Pick<ServicoCarta, "forma" | "situacao" | "tipo_id">) {
  return s.situacao === "ativo" && s.forma !== "presencial" && !!s.tipo_id;
}

export function formatarDocumentoPessoa(doc: string | null | undefined) {
  const d = (doc ?? "").replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return doc ?? "";
}

export function rotuloPrazo(dias: number | null, uteis: boolean) {
  if (!dias) return "Não definido";
  return `${dias} dia${dias > 1 ? "s" : ""} ${uteis ? (dias > 1 ? "úteis" : "útil") : (dias > 1 ? "corridos" : "corrido")}`;
}

// Texto simples digitado pelo usuário externo vira HTML seguro (parágrafos), como o editor rico grava.
export function textoParaHtml(texto: string) {
  const escapar = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return texto
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapar(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// Data sem hora (AAAA-MM-DD) no formato brasileiro, sem deslocar o dia pelo fuso.
export function formatarDia(dia: string | null | undefined) {
  if (!dia) return "—";
  const [a, m, d] = dia.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}
