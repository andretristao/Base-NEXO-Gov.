// Formulários eletrônicos configuráveis (req. 165 a 174): estrutura, regras condicionais e
// validação. Sem dependências de servidor: o mesmo código monta a tela, a prévia e confere
// os dados antes do envio. O banco repete a conferência (validar_formulario) para quem
// chamar a API direto.

export const TIPOS_CAMPO = {
  titulo: "Título de seção",
  informativo: "Texto informativo",
  texto_curto: "Texto curto",
  texto_longo: "Texto de várias linhas",
  selecao_unica: "Seleção única",
  selecao_multipla: "Seleção múltipla",
  inteiro: "Número inteiro",
  decimal: "Número decimal",
  cpf: "CPF",
  cnpj: "CNPJ",
  cpf_cnpj: "CPF ou CNPJ",
  data: "Data",
  hora: "Horário",
  data_hora: "Data e horário",
  telefone: "Telefone",
  email: "E-mail",
  endereco: "Endereço com CEP",
} as const;

export type TipoCampo = keyof typeof TIPOS_CAMPO;
export const TIPOS_ESTRUTURA: TipoCampo[] = ["titulo", "informativo"];

export const OPERADORES = {
  igual: "é igual a",
  diferente: "é diferente de",
  contem: "contém",
  preenchido: "está preenchido",
  vazio: "está vazio",
  maior: "é maior que",
  menor: "é menor que",
} as const;
export type Operador = keyof typeof OPERADORES;

export const EFEITOS = { mostrar: "Mostrar o campo só quando", ocultar: "Ocultar o campo quando", obrigar: "Tornar obrigatório quando" } as const;
export type Efeito = keyof typeof EFEITOS;

export const VISIBILIDADES = { todos: "Servidores e cidadãos", interno: "Só servidores (uso interno)", externo: "Só no preenchimento pelo cidadão" } as const;
export type Visibilidade = keyof typeof VISIBILIDADES;

// Dado do solicitante usado para preencher (e, se bloqueado, travar) o campo.
export const PREENCHIMENTOS = { nome: "Nome do solicitante", documento: "CPF/CNPJ do solicitante", email: "E-mail do solicitante", hoje: "Data de hoje" } as const;
export type Preenchimento = keyof typeof PREENCHIMENTOS;

export type Condicao = { campo: string; operador: Operador; valor?: string };
export type Regra = { efeito: Efeito; combinar: "todas" | "qualquer"; condicoes: Condicao[] };

export type CampoFormulario = {
  id: string;
  tipo: TipoCampo;
  rotulo: string;
  ajuda?: string;
  obrigatorio?: boolean;
  bloqueado?: boolean;
  padrao?: string;
  preencher?: Preenchimento;
  visibilidade?: Visibilidade;
  opcoes?: string[];
  min?: number;
  max?: number;
  casas?: number;
  tamanho?: number;
  regra?: Regra;
};

export type Endereco = { cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string };
export type Valor = string | string[] | Endereco;
export type Respostas = Record<string, Valor>;
export type Publico = "interno" | "externo";
export type Contexto = Partial<Record<Preenchimento, string>>;

export const ENDERECO_VAZIO: Endereco = { cep: "", logradouro: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "" };
export const LIMITE_CAMPOS = 150;

// ---------------------------------------------------------------------------
// Documentos e datas
// ---------------------------------------------------------------------------

export const soDigitos = (v: string) => v.replace(/\D/g, "");

export function cpfValido(valor: string) {
  const d = soDigitos(valor);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

// CNPJ numérico e alfanumérico (IN RFB 2.229/2024, a partir de julho de 2026): as 12 primeiras
// posições aceitam letras, cujo valor é o código ASCII menos 48; os dois dígitos finais são números.
export function normalizarCnpj(valor: string) {
  return valor.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function cnpjValido(valor: string) {
  const c = normalizarCnpj(valor);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const v = (i: number) => c.charCodeAt(i) - 48;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += v(i) * ((n - 1 - i) % 8 + 2);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === v(12) && dv(13) === v(13);
}

export function dataValida(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [a, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, mes - 1, dia));
  return a >= 1900 && a <= 2200 && d.getUTCFullYear() === a && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

export const horaValida = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export function formatarCpfCnpj(v: string) {
  const d = normalizarCnpj(v);
  if (/^\d{11}$/.test(d)) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return v;
}

// ---------------------------------------------------------------------------
// Estrutura
// ---------------------------------------------------------------------------

export const ehEstrutura = (c: CampoFormulario) => TIPOS_ESTRUTURA.includes(c.tipo);
export const temOpcoes = (t: TipoCampo) => t === "selecao_unica" || t === "selecao_multipla";
export const ehNumero = (t: TipoCampo) => t === "inteiro" || t === "decimal";

const limpo = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// Normaliza a estrutura recebida do editor e devolve os problemas encontrados.
export function conferirEstrutura(entrada: unknown): { campos: CampoFormulario[]; problemas: string[] } {
  const problemas: string[] = [];
  const lista = Array.isArray(entrada) ? entrada : [];
  if (lista.length > LIMITE_CAMPOS) problemas.push(`O formulário pode ter até ${LIMITE_CAMPOS} campos.`);
  const ids = new Set<string>();
  const campos: CampoFormulario[] = [];
  for (const bruto of lista.slice(0, LIMITE_CAMPOS)) {
    const b = (bruto ?? {}) as Record<string, unknown>;
    const tipo = String(b.tipo) as TipoCampo;
    if (!(tipo in TIPOS_CAMPO)) { problemas.push(`Tipo de campo desconhecido: ${String(b.tipo)}.`); continue; }
    const id = limpo(b.id, 40);
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(id)) { problemas.push(`Identificador inválido: "${id}". Use letras minúsculas, números e _.`); continue; }
    if (ids.has(id)) { problemas.push(`Identificador repetido: ${id}.`); continue; }
    ids.add(id);
    const rotulo = limpo(b.rotulo, tipo === "informativo" ? 4000 : 300);
    if (!rotulo) problemas.push(`O campo ${id} está sem texto.`);
    const c: CampoFormulario = { id, tipo, rotulo };
    if (limpo(b.ajuda)) c.ajuda = limpo(b.ajuda, 1000);
    if (!TIPOS_ESTRUTURA.includes(tipo)) {
      if (b.obrigatorio) c.obrigatorio = true;
      if (b.bloqueado) c.bloqueado = true;
      if (limpo(b.padrao)) c.padrao = limpo(b.padrao, 2000);
      if (typeof b.preencher === "string" && b.preencher in PREENCHIMENTOS) c.preencher = b.preencher as Preenchimento;
      if (c.bloqueado && c.padrao === undefined && !c.preencher) problemas.push(`O campo bloqueado "${rotulo}" precisa de valor predefinido ou de preenchimento automático.`);
    }
    c.visibilidade = typeof b.visibilidade === "string" && b.visibilidade in VISIBILIDADES ? (b.visibilidade as Visibilidade) : "todos";
    if (temOpcoes(tipo)) {
      const opcoes = (Array.isArray(b.opcoes) ? b.opcoes : []).map((o) => limpo(o, 200)).filter(Boolean);
      c.opcoes = [...new Set(opcoes)].slice(0, 100);
      if (!c.opcoes.length) problemas.push(`O campo "${rotulo}" precisa de opções.`);
    }
    const num = (v: unknown) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
    if (ehNumero(tipo)) {
      c.min = num(b.min); c.max = num(b.max);
      if (tipo === "decimal") c.casas = Math.min(6, Math.max(0, Math.trunc(num(b.casas) ?? 2)));
      if (c.min !== undefined && c.max !== undefined && c.min > c.max) problemas.push(`No campo "${rotulo}" o mínimo passa do máximo.`);
    }
    if (tipo === "texto_curto" || tipo === "texto_longo") {
      const t = num(b.tamanho);
      if (t) c.tamanho = Math.min(tipo === "texto_curto" ? 500 : 20000, Math.max(1, Math.trunc(t)));
    }
    const r = b.regra as Record<string, unknown> | undefined;
    if (r && typeof r === "object" && Array.isArray(r.condicoes) && r.condicoes.length) {
      const efeito = (typeof r.efeito === "string" && r.efeito in EFEITOS ? r.efeito : "mostrar") as Efeito;
      const condicoes = (r.condicoes as Record<string, unknown>[]).slice(0, 10).map((x) => ({
        campo: limpo(x?.campo, 40),
        operador: (typeof x?.operador === "string" && x.operador in OPERADORES ? x.operador : "igual") as Operador,
        valor: limpo(x?.valor, 500),
      })).filter((x) => x.campo);
      if (condicoes.length) c.regra = { efeito, combinar: r.combinar === "qualquer" ? "qualquer" : "todas", condicoes };
    }
    campos.push(c);
  }
  // condições só podem olhar campos anteriores (evita ciclos e deixa a leitura natural)
  const vistos = new Set<string>();
  for (const c of campos) {
    for (const cond of c.regra?.condicoes ?? []) {
      if (!vistos.has(cond.campo)) problemas.push(`A regra do campo "${c.rotulo}" usa "${cond.campo}", que precisa vir antes dele.`);
    }
    vistos.add(c.id);
  }
  return { campos, problemas };
}

export function novoId(campos: CampoFormulario[], base = "campo") {
  const raiz = base.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "campo";
  const inicio = /^[a-z]/.test(raiz) ? raiz : `c_${raiz}`;
  let id = inicio;
  for (let i = 2; campos.some((c) => c.id === id); i++) id = `${inicio}_${i}`;
  return id;
}

// ---------------------------------------------------------------------------
// Regras e validação do preenchimento
// ---------------------------------------------------------------------------

export function valorTexto(v: Valor | undefined): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") return [v.logradouro, v.numero, v.complemento, v.bairro, v.cidade && `${v.cidade}/${v.uf}`, v.cep && `CEP ${v.cep}`].filter(Boolean).join(", ");
  return String(v);
}

export function vazio(v: Valor | undefined) {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return !v.cep && !v.logradouro;
  return String(v).trim() === "";
}

// aceita "1234.5" (campo numérico do navegador) e "1.234,5" (digitado no padrão brasileiro)
function textoNumero(v: string) {
  const t = v.trim();
  return t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
}

function numero(v: string) {
  const n = Number(textoNumero(v));
  return Number.isFinite(n) ? n : NaN;
}

function condicaoAtende(c: Condicao, respostas: Respostas) {
  const v = respostas[c.campo];
  const alvo = (c.valor ?? "").trim().toLowerCase();
  const lista = Array.isArray(v) ? v.map((x) => x.toLowerCase()) : [valorTexto(v).trim().toLowerCase()];
  switch (c.operador) {
    case "preenchido": return !vazio(v);
    case "vazio": return vazio(v);
    case "igual": return lista.includes(alvo);
    case "diferente": return !lista.includes(alvo);
    case "contem": return lista.some((x) => x.includes(alvo));
    case "maior": return !vazio(v) && numero(valorTexto(v)) > numero(alvo);
    case "menor": return !vazio(v) && numero(valorTexto(v)) < numero(alvo);
  }
}

export function regraAtende(regra: Regra, respostas: Respostas) {
  const r = regra.condicoes.map((c) => condicaoAtende(c, respostas));
  return regra.combinar === "qualquer" ? r.some(Boolean) : r.every(Boolean);
}

export function aparecePara(c: CampoFormulario, publico: Publico) {
  const v = c.visibilidade ?? "todos";
  return v === "todos" || v === publico;
}

// Situação de cada campo com as respostas atuais: visível e obrigatório.
export function estadoCampos(campos: CampoFormulario[], respostas: Respostas, publico: Publico) {
  const estado: Record<string, { visivel: boolean; obrigatorio: boolean }> = {};
  for (const c of campos) {
    let visivel = aparecePara(c, publico);
    let obrigatorio = !!c.obrigatorio;
    if (c.regra && visivel) {
      // condição sobre campo oculto conta como vazio
      const visiveis: Respostas = {};
      for (const [k, v] of Object.entries(respostas)) if (estado[k]?.visivel) visiveis[k] = v;
      const atende = regraAtende(c.regra, visiveis);
      if (c.regra.efeito === "mostrar") visivel = atende;
      else if (c.regra.efeito === "ocultar") visivel = !atende;
      else if (atende) obrigatorio = true;
    }
    estado[c.id] = { visivel, obrigatorio: visivel && obrigatorio };
  }
  return estado;
}

export function valorInicial(c: CampoFormulario, contexto: Contexto): Valor {
  const auto = c.preencher ? contexto[c.preencher] : undefined;
  const base = auto ?? c.padrao ?? "";
  if (c.tipo === "selecao_multipla") return base ? base.split(";").map((x) => x.trim()).filter(Boolean) : [];
  if (c.tipo === "endereco") return { ...ENDERECO_VAZIO };
  if ((c.tipo === "cpf" || c.tipo === "cnpj" || c.tipo === "cpf_cnpj") && base) return formatarCpfCnpj(base);
  return base;
}

export function respostasIniciais(campos: CampoFormulario[], contexto: Contexto, salvas?: Respostas): Respostas {
  const r: Respostas = {};
  for (const c of campos) if (!ehEstrutura(c)) r[c.id] = salvas && c.id in salvas && !c.bloqueado ? salvas[c.id] : valorInicial(c, contexto);
  return r;
}

// Confere um campo; devolve a mensagem de erro ou null.
export function erroCampo(c: CampoFormulario, v: Valor | undefined, obrigatorio: boolean): string | null {
  if (vazio(v)) {
    if (c.tipo === "endereco" && obrigatorio) return "Informe o CEP e o endereço.";
    return obrigatorio ? "Preencha este campo." : null;
  }
  if (c.tipo === "endereco") {
    const e = v as Endereco;
    if (!/^\d{8}$/.test(soDigitos(e.cep ?? ""))) return "CEP deve ter 8 dígitos.";
    if (!e.logradouro?.trim() || !e.cidade?.trim() || !/^[A-Z]{2}$/.test((e.uf ?? "").toUpperCase())) return "Complete logradouro, cidade e UF.";
    if (obrigatorio && !e.numero?.trim()) return "Informe o número (ou s/n).";
    return null;
  }
  if (c.tipo === "selecao_multipla") {
    if (!Array.isArray(v)) return "Escolha as opções.";
    return v.every((x) => c.opcoes?.includes(x)) ? null : "Opção inválida.";
  }
  const s = String(v).trim();
  switch (c.tipo) {
    case "selecao_unica": return c.opcoes?.includes(s) ? null : "Escolha uma das opções.";
    case "texto_curto":
    case "texto_longo": return c.tamanho && s.length > c.tamanho ? `Use no máximo ${c.tamanho} caracteres.` : null;
    case "inteiro":
    case "decimal": {
      const n = numero(s);
      if (Number.isNaN(n)) return "Informe um número.";
      if (c.tipo === "inteiro" && !Number.isInteger(n)) return "Informe um número inteiro.";
      if (c.tipo === "decimal" && c.casas !== undefined && (textoNumero(s).split(".")[1]?.length ?? 0) > c.casas) return `Use até ${c.casas} casas decimais.`;
      if (c.min !== undefined && n < c.min) return `O mínimo é ${c.min}.`;
      if (c.max !== undefined && n > c.max) return `O máximo é ${c.max}.`;
      return null;
    }
    case "cpf": return cpfValido(s) ? null : "CPF inválido: confira os números.";
    case "cnpj": return cnpjValido(s) ? null : "CNPJ inválido: confira os caracteres.";
    case "cpf_cnpj": return cpfValido(s) || cnpjValido(s) ? null : "CPF ou CNPJ inválido.";
    case "data": return dataValida(s) ? null : "Data inválida.";
    case "hora": return horaValida(s) ? null : "Horário inválido (use HH:MM).";
    case "data_hora": {
      const [d, h] = s.split("T");
      return dataValida(d ?? "") && horaValida((h ?? "").slice(0, 5)) ? null : "Data e horário inválidos.";
    }
    case "email": return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? null : "E-mail inválido.";
    case "telefone": {
      const d = soDigitos(s);
      return d.length >= 10 && d.length <= 13 ? null : "Telefone deve ter DDD e número (10 ou 11 dígitos).";
    }
    default: return null;
  }
}

// Valida o preenchimento inteiro; devolve as respostas limpas (só campos visíveis, valores
// bloqueados reaplicados) e os erros por campo.
export function validarRespostas(campos: CampoFormulario[], entrada: Respostas, publico: Publico, contexto: Contexto) {
  const respostas: Respostas = { ...entrada };
  for (const c of campos) if (c.bloqueado) respostas[c.id] = valorInicial(c, contexto);
  const estado = estadoCampos(campos, respostas, publico);
  const erros: Record<string, string> = {};
  const limpas: Respostas = {};
  for (const c of campos) {
    if (ehEstrutura(c) || !estado[c.id].visivel) continue;
    const v = respostas[c.id];
    const e = erroCampo(c, v, estado[c.id].obrigatorio);
    if (e) erros[c.id] = e;
    else if (!vazio(v)) limpas[c.id] = normalizar(c, v as Valor);
  }
  return { respostas: limpas, erros };
}

function normalizar(c: CampoFormulario, v: Valor): Valor {
  if (c.tipo === "endereco") {
    const e = v as Endereco;
    return { cep: soDigitos(e.cep), logradouro: e.logradouro.trim(), numero: (e.numero ?? "").trim(), complemento: (e.complemento ?? "").trim(),
      bairro: (e.bairro ?? "").trim(), cidade: e.cidade.trim(), uf: e.uf.toUpperCase() };
  }
  if (Array.isArray(v)) return v;
  const s = String(v).trim();
  if (c.tipo === "cpf" || c.tipo === "cnpj" || c.tipo === "cpf_cnpj") return normalizarCnpj(s);
  if (c.tipo === "telefone") return soDigitos(s);
  if (ehNumero(c.tipo)) return String(numero(s));
  return s;
}

// Texto de leitura de uma resposta já gravada.
export function exibirValor(c: CampoFormulario, v: Valor | undefined) {
  if (vazio(v)) return "—";
  if (c.tipo === "cpf" || c.tipo === "cnpj" || c.tipo === "cpf_cnpj") return formatarCpfCnpj(String(v));
  if (c.tipo === "data") return String(v).split("-").reverse().join("/");
  if (c.tipo === "data_hora") { const [d, h] = String(v).split("T"); return `${d.split("-").reverse().join("/")} ${h?.slice(0, 5) ?? ""}`; }
  if (c.tipo === "decimal") return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: c.casas ?? 2, maximumFractionDigits: c.casas ?? 2 });
  if (c.tipo === "telefone") { const d = String(v); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d; }
  if (c.tipo === "endereco") { const e = v as Endereco; return valorTexto({ ...e, cep: e.cep.replace(/^(\d{5})(\d{3})$/, "$1-$2") }); }
  return valorTexto(v);
}
