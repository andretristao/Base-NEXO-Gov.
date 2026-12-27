// Gêneros de atos que podem entrar na árvore do processo (versão personalizada, req. 113).
export const GENEROS = {
  documentos: "Documentos gerados",
  despachos: "Despachos e movimentações",
  manifestacoes: "Manifestações (requerente e equipe)",
  anexos: "Anexos",
  notas: "Notas internas",
  mencoes: "Menções e referências a outros processos",
} as const;
export type Genero = keyof typeof GENEROS;
