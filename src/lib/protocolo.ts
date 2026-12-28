// Tipos, rótulos e formatações do módulo Protocolo e Processo Legislativo.
// Sem dependências de servidor: usado também pelo seed.

export type CategoriaDocumento = "administrativo" | "proposicao" | "ato" | "ata";
export type NaturezaEtapa = "andamento" | "conclusao" | "arquivamento";
export type TipoSessao = "ordinaria" | "extraordinaria" | "solene" | "especial";
export type SituacaoSessao = "agendada" | "realizada" | "cancelada";
export type ResultadoPauta = "lido" | "aprovado" | "rejeitado" | "adiado" | "retirado" | "vista";

export type NivelAcesso = "publico" | "restrito" | "sigiloso";
export type Prioridade = "normal" | "urgente";

export type Setor = {
  id: string;
  nome: string;
  sigla: string;
  ativo: boolean;
  pai_id: string | null;
  responsavel_id: string | null;
  ramal: string | null;
  email: string | null;
};
export type Fluxo = { id: string; nome: string; descricao: string | null; sequencial?: boolean };
export type Etapa = {
  id: string;
  fluxo_id: string;
  nome: string;
  ordem: number;
  natureza: NaturezaEtapa;
  setor_id: string | null;
  obrigatoria?: boolean;
  retornos?: string[];
  setores_recebem?: string[];
  setores_avancam?: string[];
  escolher_setor?: boolean;
  modelo_id?: string | null;
  prazo_dias?: number | null;
  prazo_uteis?: boolean;
  pede_resultado?: boolean;
};

export type SentidoResultado = "favoravel" | "desfavoravel" | "neutro";
export type ResultadoProcesso = { id: string; nome: string; sentido: SentidoResultado; ordem: number; ativo: boolean };
export const rotuloSentido: Record<SentidoResultado, string> = {
  favoravel: "Favorável (ex.: deferido)",
  desfavoravel: "Desfavorável (ex.: indeferido)",
  neutro: "Neutro (ex.: cancelado)",
};
export type TipoDocumento = {
  id: string;
  nome: string;
  sigla: string;
  categoria: CategoriaDocumento;
  fluxo_id: string;
  publico: boolean;
  ativo: boolean;
  destinos_multiplos: boolean;
  destinatario_externo: boolean;
  numeracao: "tipo" | "geral" | "assunto" | "manual";
  setores_emissores: string[] | null;
  formulario_id?: string | null;
  mascara?: string | null;
};

export const rotuloNumeracao: Record<TipoDocumento["numeracao"], string> = {
  tipo: "Automática por tipo de documento",
  geral: "Automática geral (uma sequência para o órgão)",
  assunto: "Automática por assunto",
  manual: "Manual (quem cria informa o número)",
};

export const rotuloMovimentacao: Record<string, string> = {
  tramitacao: "Tramitação",
  despacho: "Despacho",
  resposta: "Resposta",
  encaminhamento: "Encaminhamento",
  conclusao_setor: "Conclusão no setor",
  reabertura_setor: "Reabertura no setor",
  encerramento: "Encerramento",
  reabertura: "Reabertura",
  troca_assunto: "Troca de assunto",
  prazo: "Prazo",
  representacao: "Representação",
  recebimento: "Recebimento físico",
  envio_externo: "Envio externo",
  assinatura: "Assinatura",
  formulario: "Formulário",
  vinculo: "Vínculo",
  avaliacao_anexo: "Avaliação de anexo",
  nota: "Nota interna",
  classificacao: "Classificação documental",
};
export type FaseSessao = { id: string; nome: string; ordem: number; ativo: boolean };

export const rotuloCategoria: Record<CategoriaDocumento, string> = {
  administrativo: "Administrativo",
  proposicao: "Proposição legislativa",
  ato: "Ato normativo",
  ata: "Ata",
};

export const rotuloNivel: Record<NivelAcesso, string> = {
  publico: "Público",
  restrito: "Restrito (servidores do órgão)",
  sigiloso: "Sigiloso (só autorizados)",
};

export const rotuloNatureza: Record<NaturezaEtapa, string> = {
  andamento: "Em andamento",
  conclusao: "Conclusão (publica)",
  arquivamento: "Arquivamento",
};

export const rotuloTipoSessao: Record<TipoSessao, string> = {
  ordinaria: "Ordinária",
  extraordinaria: "Extraordinária",
  solene: "Solene",
  especial: "Especial",
};

export const rotuloSituacaoSessao: Record<SituacaoSessao, string> = {
  agendada: "Agendada",
  realizada: "Realizada",
  cancelada: "Cancelada",
};

export const rotuloResultado: Record<ResultadoPauta, string> = {
  lido: "Lido",
  aprovado: "Aprovado",
  rejeitado: "Rejeitado",
  adiado: "Adiado",
  retirado: "Retirado de pauta",
  vista: "Pedido de vista",
};

// "PL nº 12/2026"
// Número do documento: a máscara do tipo, quando gravada na abertura, ou "SIGLA nº N/ANO".
export function identificacao(sigla: string, numero: number, ano: number, identificador?: string | null) {
  return identificador || `${sigla} nº ${numero}/${ano}`;
}

// "3ª Sessão Ordinária de 2026"
export function nomeSessao(tipo: TipoSessao, numero: number, ano: number) {
  return `${numero}ª Sessão ${rotuloTipoSessao[tipo]} de ${ano}`;
}

const FUSO = "America/Sao_Paulo";

export function formatarData(iso: string | null) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: FUSO }).format(new Date(iso));
}

export function formatarDataHora(iso: string | null) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: FUSO }).format(new Date(iso));
}

export function formatarDataExtenso(iso: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: FUSO }).format(new Date(iso));
}

export function formatarHora(iso: string) {
  return new Intl.DateTimeFormat("pt-BR", { timeStyle: "short", timeZone: FUSO }).format(new Date(iso));
}

// Valores para <input type="date"> e <input type="time"> no horário de Brasília.
export function partesDataHora(iso: string) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: FUSO,
    }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return { data: `${partes.year}-${partes.month}-${partes.day}`, hora: `${partes.hour}:${partes.minute}` };
}

// Brasília não tem horário de verão desde 2019.
export function montarDataHora(data: string, hora: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) return null;
  return `${data}T${hora}:00-03:00`;
}

export function formatarTamanho(bytes: number | null) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

// Situação resumida para listas e selos.
export function situacaoDocumento(d: { publicado_em: string | null; arquivado_em: string | null; encerrado_em?: string | null }) {
  if (d.arquivado_em) return "Arquivado";
  if (d.publicado_em) return "Concluído";
  if (d.encerrado_em) return "Encerrado";
  return "Em tramitação";
}

export type ItemAta = {
  fase: string;
  descricao: string;
  resultado: ResultadoPauta | null;
};

// Minuta da ata a partir da pauta. A secretaria revisa o texto antes de tramitar.
export function minutaAta(orgao: { nome: string; municipio: string; uf: string }, sessao: {
  tipo: TipoSessao;
  numero: number;
  ano: number;
  data_hora: string;
  local: string | null;
  observacoes: string | null;
}, itens: ItemAta[]) {
  const titulo = `Ata da ${nomeSessao(sessao.tipo, sessao.numero, sessao.ano)}`;
  const linhas = [
    titulo.toUpperCase(),
    "",
    `Aos ${formatarDataExtenso(sessao.data_hora)}, às ${formatarHora(sessao.data_hora)}, ` +
      `${sessao.local ? `no ${sessao.local}` : "em sua sede"}, ` +
      `reuniu-se a ${orgao.nome}, em ${orgao.municipio}/${orgao.uf}, para a ${nomeSessao(sessao.tipo, sessao.numero, sessao.ano)}.`,
  ];

  const fases: string[] = [];
  for (const item of itens) if (!fases.includes(item.fase)) fases.push(item.fase);
  for (const fase of fases) {
    linhas.push("", fase.toUpperCase());
    for (const item of itens.filter((i) => i.fase === fase)) {
      linhas.push(`- ${item.descricao}${item.resultado ? `: ${rotuloResultado[item.resultado].toLowerCase()}.` : "."}`);
    }
  }
  if (sessao.observacoes) linhas.push("", sessao.observacoes);
  linhas.push(
    "",
    "Nada mais havendo a tratar, o Presidente declarou encerrada a sessão, da qual foi lavrada a presente ata " +
      "que, lida e aprovada, vai assinada pela Mesa Diretora.",
  );
  return { titulo, texto: linhas.join("\n") };
}

// "há 5 min", "há 3 h", "há 2 dias"; acima de 30 dias, a data.
export function tempoDecorrido(iso: string, agora = Date.now()) {
  const minutos = Math.floor((agora - new Date(iso).getTime()) / 60000);
  if (minutos < 1) return "agora";
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} h`;
  const dias = Math.floor(horas / 24);
  if (dias <= 30) return dias === 1 ? "ontem" : `há ${dias} dias`;
  return formatarData(iso);
}

// Instante de n dias atrás, em ISO, para filtros de "parados" e "recentes".
export function diasAtras(n: number) {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();
}

// Prazo em relação a hoje (Brasília): vencido, vence hoje, vence em breve (até 2 dias) ou no prazo.
export function situacaoPrazo(prazo: string | null, hoje = partesDataHora(new Date().toISOString()).data) {
  if (!prazo) return null;
  if (prazo < hoje) return "vencido" as const;
  if (prazo === hoje) return "hoje" as const;
  const limite = new Date(`${hoje}T12:00:00-03:00`);
  limite.setDate(limite.getDate() + 2);
  if (prazo <= partesDataHora(limite.toISOString()).data) return "breve" as const;
  return "ok" as const;
}

export const rotuloPrazo = { vencido: "Vencido", hoje: "Vence hoje", breve: "Vence em breve", ok: "No prazo" } as const;

// Substitui {orgao}, {municipio}, {data}, {usuario}, {cargo}, {setor} e {assunto} num modelo.
export function preencherModelo(texto: string, valores: Record<string, string>) {
  return texto.replace(/\{(\w+)\}/g, (inteiro, chave: string) => valores[chave] ?? inteiro);
}

// Setores em ordem de árvore, com profundidade (para recuo e "SAD › RH").
export function arvoreSetores<T extends { id: string; nome: string; pai_id: string | null }>(setores: T[]) {
  const filhos = new Map<string | null, T[]>();
  const ids = new Set(setores.map((s) => s.id));
  for (const s of setores) {
    const pai = s.pai_id && ids.has(s.pai_id) ? s.pai_id : null;
    filhos.set(pai, [...(filhos.get(pai) ?? []), s]);
  }
  const saida: (T & { nivel: number })[] = [];
  const visitar = (pai: string | null, nivel: number) => {
    for (const s of (filhos.get(pai) ?? []).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))) {
      saida.push({ ...s, nivel });
      visitar(s.id, nivel + 1);
    }
  };
  visitar(null, 0);
  return saida;
}

// Momento de N minutos atrás em milissegundos (trava de edição de rascunho).
export function minutosAtras(minutos: number) {
  return Date.now() - minutos * 60 * 1000;
}
