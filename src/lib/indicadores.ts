import "server-only";
import { strToU8, zipSync } from "fflate";
import { createClient } from "@/lib/supabase/server";

// Painel de indicadores gerenciais (req. 175-181). Os números vêm de indicadores_gerenciais()
// no banco; aqui ficam filtros, critérios de apuração e as tabelas usadas na tela e na exportação.

export type FiltrosIndicadores = { de: string; ate: string; setor: string; tipo: string; assunto: string; usuario: string };

export type Indicadores = {
  periodo: { de: string; ate: string };
  quantitativos: {
    criados: number; recebidos: number; concluidos: number; em_tramitacao: number; vencidos: number;
    emitidos: number; criados_em_tramitacao: number; anexos: number;
  };
  desempenho: {
    primeira_leitura_horas: number | null; primeira_movimentacao_horas: number | null;
    conclusao_dias: number | null; percentual_concluidos: number | null;
  };
  evolucao: { mes: string; criados: number; concluidos: number; anexos: number }[];
  por_setor: {
    setor_id: string; setor: string; sigla: string; em_tramitacao: number; vencidos: number; concluidos: number;
    conclusao_dias: number | null; parados_mais_7_dias: number;
  }[];
  por_tipo: { tipo: string; criados: number; concluidos: number }[];
  por_assunto: { assunto: string; criados: number }[];
  assinaturas: { realizadas: number; solicitadas: number; pendentes: number; tempo_medio_horas: number | null };
  estrutura: {
    servidores: number; externos: number; setores: number; armazenamento_bytes: number;
    acessos_por_dia: { dia: string; usuarios: number; acessos: number }[];
  };
};

export type Satisfacao = {
  total: number; media: number | null; satisfeitos_percentual: number | null;
  distribuicao: { nota: number; quantidade: number }[];
  por_mes: { mes: string; quantidade: number; media: number }[];
  por_assunto: { assunto: string; quantidade: number; media: number }[];
  por_setor: { setor: string; quantidade: number; media: number }[];
  comentarios: { documento_id: string; protocolo: string; nota: number; comentario: string; em: string }[];
};

const dataValida = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const uuid = (v: string) => (/^[0-9a-f-]{36}$/i.test(v) ? v : "");

export function lerFiltros(f: Record<string, string | string[] | undefined>): FiltrosIndicadores {
  const ler = (k: string) => (typeof f[k] === "string" ? (f[k] as string).trim() : "");
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const inicioAno = `${hoje.slice(0, 4)}-01-01`;
  return {
    de: dataValida(ler("de")) ? ler("de") : inicioAno,
    ate: dataValida(ler("ate")) ? ler("ate") : hoje,
    setor: uuid(ler("setor")), tipo: uuid(ler("tipo")), assunto: uuid(ler("assunto")), usuario: uuid(ler("usuario")),
  };
}

export async function carregarIndicadores(orgaoId: string, f: FiltrosIndicadores) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("indicadores_gerenciais", {
    p_orgao: orgaoId, p_de: f.de, p_ate: f.ate,
    p_setor: f.setor || null, p_tipo: f.tipo || null, p_assunto: f.assunto || null, p_usuario: f.usuario || null,
  });
  return { dados: (data ?? null) as Indicadores | null, erro: error?.message ?? null };
}

// Satisfação dos usuários externos com o atendimento (req. 134), com os mesmos filtros.
export async function carregarSatisfacao(orgaoId: string, f: FiltrosIndicadores) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("indicadores_satisfacao", {
    p_orgao: orgaoId, p_de: f.de, p_ate: f.ate,
    p_setor: f.setor || null, p_tipo: f.tipo || null, p_assunto: f.assunto || null, p_usuario: f.usuario || null,
  });
  return (data ?? null) as Satisfacao | null;
}

// Capacidade contratada de armazenamento (GB), para comparar com o consumo (req. 178).
export function capacidadeArmazenamentoGb() {
  const n = Number(process.env.ARMAZENAMENTO_CAPACIDADE_GB ?? "");
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export const numero = (v: number | null | undefined, casas = 0) =>
  v == null ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

export function horasLegiveis(h: number | null | undefined) {
  if (h == null) return "—";
  if (h < 1) return `${numero(h * 60)} min`;
  if (h < 48) return `${numero(h, 1)} h`;
  return `${numero(h / 24, 1)} dias`;
}

export function bytesLegiveis(b: number) {
  if (b < 1024 * 1024) return `${numero(b / 1024, 1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${numero(b / 1024 / 1024, 1)} MB`;
  return `${numero(b / 1024 / 1024 / 1024, 2)} GB`;
}

// Definição e critério de apuração de cada indicador (req. 175).
export const CRITERIOS: { nome: string; criterio: string }[] = [
  { nome: "Criados ou registrados", criterio: "Documentos e processos protocolados no período, dentro dos filtros." },
  { nome: "Recebidos", criterio: "Documentos que chegaram por tramitação ou encaminhamento no período (ao setor filtrado, se houver), sem contar o registro inicial." },
  { nome: "Concluídos", criterio: "Documentos arquivados ou publicados no período." },
  { nome: "Em tramitação", criterio: "Documentos abertos no fim do período: protocolados até a data final e não arquivados nem publicados até ela." },
  { nome: "Com prazo vencido", criterio: "Documentos em tramitação cujo prazo terminou antes de hoje (ou da data final, se anterior)." },
  { nome: "Emitidos x em tramitação", criterio: "Dos registrados no período, quantos já foram concluídos (emitidos) e quantos seguem tramitando." },
  { nome: "Anexos", criterio: "Arquivos anexados no período aos documentos do filtro." },
  { nome: "Tempo médio até a primeira leitura", criterio: "Dos registrados no período, tempo entre o protocolo e a primeira abertura por alguém que não seja o autor." },
  { nome: "Tempo médio até a primeira movimentação", criterio: "Dos registrados no período, tempo entre o protocolo e a primeira movimentação depois do registro inicial (despacho, tramitação, nota etc.)." },
  { nome: "Tempo médio de conclusão", criterio: "Dos concluídos no período, tempo entre o protocolo e o arquivamento ou publicação." },
  { nome: "Percentual concluído", criterio: "Dos registrados no período, a parte que já está concluída." },
  { nome: "Por setor e gargalos", criterio: "Setor atual de cada documento: em tramitação, vencidos, parados há mais de 7 dias sem movimentação e tempo médio de conclusão." },
  { nome: "Assinaturas", criterio: "Assinaturas feitas e pedidos enviados no período; tempo médio entre o pedido e a assinatura dos pedidos assinados no período." },
  { nome: "Satisfação", criterio: "Avaliações (nota de 1 a 5) feitas pelos usuários externos ao concluir o atendimento, registradas no período, nos documentos do filtro. Satisfeitos: notas 4 e 5." },
  { nome: "Estrutura e uso", criterio: "Servidores com acesso ativo, usuários externos cadastrados na Central e setores ativos (hoje). Acessos: entradas com 2FA por dia no período. Armazenamento: soma dos anexos, PDFs assinados e anexos de chamados." },
];

type Tabela = { titulo: string; cabecalho: string[]; linhas: (string | number)[][] };

export function tabelasIndicadores(d: Indicadores, sat?: Satisfacao | null): Tabela[] {
  const q = d.quantitativos, p = d.desempenho, a = d.assinaturas, e = d.estrutura;
  const satisfacao: Tabela[] = sat ? [
    {
      titulo: "Satisfação", cabecalho: ["Indicador", "Valor"],
      linhas: [
        ["Avaliações recebidas", sat.total], ["Nota média (1 a 5)", sat.media ?? ""], ["Satisfeitos, notas 4 e 5 (%)", sat.satisfeitos_percentual ?? ""],
        ...sat.distribuicao.map((x) => [`Nota ${x.nota}`, x.quantidade] as (string | number)[]),
      ],
    },
    { titulo: "Satisfação por mês", cabecalho: ["Mês", "Avaliações", "Média"], linhas: sat.por_mes.map((x) => [x.mes, x.quantidade, x.media]) },
    { titulo: "Satisfação por assunto", cabecalho: ["Assunto", "Avaliações", "Média"], linhas: sat.por_assunto.map((x) => [x.assunto, x.quantidade, x.media]) },
    { titulo: "Satisfação por setor", cabecalho: ["Setor", "Avaliações", "Média"], linhas: sat.por_setor.map((x) => [x.setor, x.quantidade, x.media]) },
  ] : [];
  return [
    {
      titulo: "Resumo", cabecalho: ["Indicador", "Valor"],
      linhas: [
        ["Período", `${d.periodo.de.split("-").reverse().join("/")} a ${d.periodo.ate.split("-").reverse().join("/")}`],
        ["Criados ou registrados", q.criados], ["Recebidos", q.recebidos], ["Concluídos", q.concluidos],
        ["Em tramitação (fim do período)", q.em_tramitacao], ["Com prazo vencido", q.vencidos],
        ["Registrados e já emitidos", q.emitidos], ["Registrados ainda em tramitação", q.criados_em_tramitacao],
        ["Anexos", q.anexos],
        ["Tempo médio até a primeira leitura (h)", p.primeira_leitura_horas ?? ""],
        ["Tempo médio até a primeira movimentação (h)", p.primeira_movimentacao_horas ?? ""],
        ["Tempo médio de conclusão (dias)", p.conclusao_dias ?? ""],
        ["Percentual concluído (%)", p.percentual_concluidos ?? ""],
        ["Assinaturas realizadas", a.realizadas], ["Pedidos de assinatura enviados", a.solicitadas],
        ["Pedidos de assinatura pendentes", a.pendentes], ["Tempo médio pedido-assinatura (h)", a.tempo_medio_horas ?? ""],
        ["Servidores habilitados", e.servidores], ["Usuários externos cadastrados", e.externos], ["Setores ativos", e.setores],
        ["Armazenamento usado (MB)", Math.round(e.armazenamento_bytes / 1024 / 102.4) / 10],
      ],
    },
    { titulo: "Evolução mensal", cabecalho: ["Mês", "Criados", "Concluídos", "Anexos"], linhas: d.evolucao.map((m) => [m.mes, m.criados, m.concluidos, m.anexos]) },
    {
      titulo: "Por setor", cabecalho: ["Setor", "Sigla", "Em tramitação", "Vencidos", "Parados há mais de 7 dias", "Concluídos", "Conclusão média (dias)"],
      linhas: d.por_setor.map((s) => [s.setor, s.sigla, s.em_tramitacao, s.vencidos, s.parados_mais_7_dias, s.concluidos, s.conclusao_dias ?? ""]),
    },
    { titulo: "Por tipo de documento", cabecalho: ["Tipo", "Criados", "Concluídos"], linhas: d.por_tipo.map((t) => [t.tipo, t.criados, t.concluidos]) },
    { titulo: "Por assunto", cabecalho: ["Assunto", "Criados"], linhas: d.por_assunto.map((t) => [t.assunto, t.criados]) },
    { titulo: "Acessos por dia", cabecalho: ["Dia", "Usuários", "Entradas"], linhas: e.acessos_por_dia.map((x) => [x.dia, x.usuarios, x.acessos]) },
    ...satisfacao,
  ];
}

function celulaCsv(v: unknown) {
  const s = v == null ? "" : String(v);
  const seguro = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

export function csvIndicadores(tabelas: Tabela[], filtros: string) {
  const linhas: string[] = [celulaCsv(`Indicadores gerenciais · ${filtros}`)];
  for (const t of tabelas) {
    linhas.push("", celulaCsv(t.titulo), t.cabecalho.map(celulaCsv).join(";"));
    for (const l of t.linhas) linhas.push(l.map(celulaCsv).join(";"));
  }
  return "\uFEFF" + linhas.join("\r\n");
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colunaLetra(n: number) {
  let s = "";
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// XLSX mínimo (Office Open XML) com uma planilha por tabela: abre no Excel e no LibreOffice.
export function xlsxIndicadores(tabelas: Tabela[]) {
  const nomes = tabelas.map((t, i) => t.titulo.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || `Planilha ${i + 1}`);
  const planilha = (t: Tabela) => {
    const linhas = [t.cabecalho, ...t.linhas].map((l, r) => `<row r="${r + 1}">${l.map((v, c) => {
      const ref = `${colunaLetra(c)}${r + 1}`;
      return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="1"' : ""}><is><t>${xml(String(v))}</t></is></c>`;
    }).join("")}</row>`).join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${linhas}</sheetData></worksheet>`;
  };
  const arquivos: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${tabelas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nomes.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${tabelas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${tabelas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`),
  };
  tabelas.forEach((t, i) => { arquivos[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(planilha(t)); });
  return zipSync(arquivos, { level: 6 });
}

export function htmlIndicadores(tabelas: Tabela[]) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const fmt = (v: string | number) => (typeof v === "number" ? numero(v, Number.isInteger(v) ? 0 : 1) : v);
  return tabelas.filter((t) => t.linhas.length).map((t) => `<h2>${esc(t.titulo)}</h2><table><thead><tr>${t.cabecalho.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${
    t.linhas.map((l) => `<tr>${l.map((v) => `<td>${esc(String(fmt(v)))}</td>`).join("")}</tr>`).join("")}</tbody></table>`).join("")
    + `<h2>Critérios de apuração</h2>${CRITERIOS.map((c) => `<p><strong>${esc(c.nome)}:</strong> ${esc(c.criterio)}</p>`).join("")}`;
}
