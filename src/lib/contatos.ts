// Base de contatos (req. 036): colunas do CSV de importação e exportação.
export type Contato = {
  id: string; tipo: "pf" | "pj" | "setor"; nome: string; documento: string | null; email: string | null; telefone: string | null;
  organizacao: string | null; cargo: string | null; cep: string | null; logradouro: string | null; numero: string | null;
  complemento: string | null; bairro: string | null; municipio: string | null; uf: string | null;
  extras: Record<string, string>; observacao: string | null; ativo: boolean;
};
export type CampoContato = { id: string; chave: string; rotulo: string; tipo: "texto" | "numero" | "data"; obrigatorio: boolean; ordem: number };

export const rotuloTipoContato: Record<Contato["tipo"], string> = { pf: "Pessoa física", pj: "Pessoa jurídica", setor: "Setor ou órgão" };

export const COLUNAS_CONTATO = [
  ["tipo", "Tipo"], ["nome", "Nome"], ["documento", "CPF/CNPJ"], ["email", "E-mail"], ["telefone", "Telefone"],
  ["organizacao", "Organização"], ["cargo", "Cargo"], ["cep", "CEP"], ["logradouro", "Logradouro"], ["numero", "Número"],
  ["complemento", "Complemento"], ["bairro", "Bairro"], ["municipio", "Município"], ["uf", "UF"], ["observacao", "Observação"],
] as const;

export function lerTipoContato(valor: string): Contato["tipo"] {
  const v = valor.trim().toLowerCase();
  if (v === "pf" || v.startsWith("pessoa f")) return "pf";
  if (v === "setor" || v.startsWith("setor") || v.startsWith("órgão") || v.startsWith("orgao")) return "setor";
  return "pj";
}

// CSV com ";" ou "," e aspas; devolve as linhas como listas de células.
export function lerCsv(conteudo: string): string[][] {
  const texto = conteudo.replace(/^\uFEFF/, "");
  const primeira = texto.split(/\r?\n/, 1)[0] ?? "";
  const sep = (primeira.match(/;/g)?.length ?? 0) >= (primeira.match(/,/g)?.length ?? 0) ? ";" : ",";
  const linhas: string[][] = [];
  let linha: string[] = [];
  let celula = "";
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { celula += '"'; i++; }
      else if (c === '"') aspas = false;
      else celula += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(celula); celula = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(celula); celula = "";
      if (linha.some((x) => x.trim())) linhas.push(linha);
      linha = [];
    } else celula += c;
  }
  linha.push(celula);
  if (linha.some((x) => x.trim())) linhas.push(linha);
  return linhas;
}

export function celulaCsv(v: unknown) {
  const s = v == null ? "" : String(v);
  const seguro = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}
