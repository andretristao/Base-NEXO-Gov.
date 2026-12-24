// Leitura de arquivos enviados por formulário (anexos de protocolo).

export const LIMITE_ANEXO = 4 * 1024 * 1024;

export function nomeSeguro(nome: string) {
  return nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80);
}

// Vários arquivos num campo (até 4 MB cada, no máximo 10).
export function lerArquivos(dados: FormData, campo = "arquivo"): File[] | string {
  const arquivos = dados.getAll(campo).filter((a): a is File => a instanceof File && a.size > 0);
  const grande = arquivos.find((a) => a.size > LIMITE_ANEXO);
  if (grande) return `${grande.name} passa de 4 MB.`;
  if (arquivos.length > 10) return "Envie no máximo 10 arquivos de cada vez.";
  return arquivos;
}

export function tamanhoLegivel(bytes: number | null | undefined) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}
