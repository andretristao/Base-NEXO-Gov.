"use client";

export function BotaoImprimir() {
  return (
    <button type="button" onClick={() => window.print()} className="underline">
      Imprimir ou salvar em PDF
    </button>
  );
}
