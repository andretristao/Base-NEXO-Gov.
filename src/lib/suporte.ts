// Suporte técnico (req. 157-160): rótulos e canal alternativo.
export type SituacaoChamado = "aberto" | "em_atendimento" | "aguardando_usuario" | "encerrado";
export type AnexoChamado = { caminho: string; nome: string; tamanho: number; tipo: string };
export type Chamado = {
  id: string; orgao_id: string; numero: number; ano: number; solicitante_id: string; solicitante_nome: string; titulo: string;
  categoria: string; prioridade: string; situacao: SituacaoChamado; nivel: number; atendente_id: string | null;
  atendente_nome: string | null; resumo: string | null; encerrado_em: string | null; encerrado_por_nome: string | null;
  avaliacao_nota: number | null; avaliacao_comentario: string | null; avaliado_em: string | null; reaberturas: number;
  ultima_mensagem_em: string; lido_solicitante_em: string; lido_suporte_em: string | null; criado_em: string;
};
export type MensagemChamado = {
  id: number; autor_nome: string; papel: "usuario" | "suporte" | "sistema"; texto: string; anexos: AnexoChamado[]; criado_em: string;
};

export const COLUNAS_CHAMADO =
  "id, orgao_id, numero, ano, solicitante_id, solicitante_nome, titulo, categoria, prioridade, situacao, nivel, atendente_id, atendente_nome, resumo, encerrado_em, encerrado_por_nome, avaliacao_nota, avaliacao_comentario, avaliado_em, reaberturas, ultima_mensagem_em, lido_solicitante_em, lido_suporte_em, criado_em";

export const CATEGORIAS = [
  { valor: "duvida", rotulo: "Dúvida de uso" },
  { valor: "falha", rotulo: "Falha ou erro" },
  { valor: "indisponibilidade", rotulo: "Sistema fora do ar" },
  { valor: "sugestao", rotulo: "Sugestão" },
  { valor: "outro", rotulo: "Outro assunto" },
];
export const PRIORIDADES = [
  { valor: "normal", rotulo: "Normal" },
  { valor: "alta", rotulo: "Alta" },
  { valor: "critica", rotulo: "Crítica" },
];
export const NIVEIS = [
  { valor: "1", rotulo: "Nível 1: atendimento" },
  { valor: "2", rotulo: "Nível 2: suporte especializado" },
  { valor: "3", rotulo: "Nível 3: desenvolvimento" },
];
export const rotuloSituacaoChamado: Record<SituacaoChamado, string> = {
  aberto: "Aberto, aguardando atendente",
  em_atendimento: "Em atendimento",
  aguardando_usuario: "Aguardando sua resposta",
  encerrado: "Encerrado",
};
export const rotuloCategoria = Object.fromEntries(CATEGORIAS.map((c) => [c.valor, c.rotulo])) as Record<string, string>;
export const rotuloPrioridade = Object.fromEntries(PRIORIDADES.map((c) => [c.valor, c.rotulo])) as Record<string, string>;
export const rotuloNivel = (n: number) => NIVEIS.find((x) => x.valor === String(n))?.rotulo ?? `Nível ${n}`;
export const numeroChamado = (c: Pick<Chamado, "numero" | "ano">) => `${String(c.numero).padStart(4, "0")}/${c.ano}`;

// Canal alternativo para quando a plataforma estiver fora do ar (req. 157). Vem das variáveis do
// worker, sem banco de dados, para continuar disponível mesmo com o banco indisponível.
export function canalAlternativo() {
  const limpar = (v: string | undefined) => (v ?? "").trim();
  return {
    email: limpar(process.env.SUPORTE_EMAIL),
    telefone: limpar(process.env.SUPORTE_TELEFONE),
    whatsapp: limpar(process.env.SUPORTE_WHATSAPP),
    horario: limpar(process.env.SUPORTE_HORARIO) || "Dias úteis, das 8h às 18h (horário de Mato Grosso do Sul)",
  };
}
