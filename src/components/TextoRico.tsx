import { htmlDoTexto } from "@/lib/texto-rico";

// Mostra o texto de um documento (HTML sanitizado no servidor).
export function TextoRico({ texto, className }: { texto: string | null | undefined; className?: string }) {
  const html = htmlDoTexto(texto);
  if (!html) return null;
  return <div className={`conteudo-rico ${className ?? ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
