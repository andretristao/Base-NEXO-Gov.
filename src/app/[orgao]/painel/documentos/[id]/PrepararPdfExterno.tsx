"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

// Prepara (congela) o PDF que o signatário externo vai assinar na Central (req. 139).
// O externo não lê o documento pela área restrita, então quem tem acesso prepara a versão
// base logo depois de pedir a assinatura; a tela faz isso sozinha e mostra o botão se falhar.
export function PrepararPdfExterno({ slug, documentoId, alvos }: { slug: string; documentoId: string; alvos: (string | null)[] }) {
  const router = useRouter();
  const [estado, setEstado] = useState<{ erro?: string; pendente?: boolean }>({});
  const feito = useRef(false);

  async function preparar() {
    setEstado({ pendente: true });
    for (const anexo of alvos) {
      try {
        const r = await fetch(`/${slug}/painel/assinaturas/assinar`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ acao: "congelar", documento: documentoId, anexo }),
        });
        const corpo = (await r.json()) as { erro?: string };
        if (corpo.erro) return setEstado({ erro: corpo.erro });
      } catch {
        return setEstado({ erro: "Falha de conexão." });
      }
    }
    setEstado({});
    router.refresh();
  }

  useEffect(() => {
    if (feito.current) return;
    feito.current = true;
    void preparar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div role="status" className="mt-3 rounded border border-borda p-3 text-sm">
      {estado.erro ? (
        <>
          <p>O PDF para o signatário externo não foi preparado: {estado.erro}</p>
          <button type="button" className="botao-secundario mt-2" onClick={() => void preparar()}>Tentar de novo</button>
        </>
      ) : <p>Preparando o PDF que o signatário externo vai assinar na Central…</p>}
    </div>
  );
}
