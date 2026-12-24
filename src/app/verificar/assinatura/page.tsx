import type { Metadata } from "next";
import Link from "next/link";
import { PaginaSimples } from "@/components/PaginaSimples";
import { ConferirPdf } from "./ConferirPdf";

export const metadata: Metadata = { title: "Verificar assinaturas de PDF" };

export default function VerificarAssinatura() {
  return (
    <PaginaSimples titulo="Verificar assinaturas de PDF" largura="max-w-3xl">
      <p>
        Envie um PDF assinado para conferir a integridade, o certificado, a cadeia ICP-Brasil e a revogação de cada assinatura.
        Se o arquivo foi assinado nesta plataforma, também aparecem os signatários registrados. O arquivo não fica guardado;
        só o resultado da verificação, com data e hora.
      </p>
      <p className="mt-2">Para conferir pelo código impresso no documento, use a <Link href="/verificar">verificação por código</Link>.</p>
      <ConferirPdf />
    </PaginaSimples>
  );
}
