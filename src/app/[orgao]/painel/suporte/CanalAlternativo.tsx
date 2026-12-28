import Link from "next/link";
import { canalAlternativo } from "@/lib/suporte";

// Contatos fora da plataforma, para quando ela estiver indisponível (req. 157).
export function CanalAlternativo() {
  const canal = canalAlternativo();
  const whats = canal.whatsapp.replace(/\D/g, "");
  return (
    <aside aria-labelledby="titulo-alternativo" className="mt-6 max-w-3xl rounded border border-borda bg-fundo p-4">
      <h2 id="titulo-alternativo" className="font-semibold">Canal alternativo, se a plataforma ficar fora do ar</h2>
      <ul className="mt-2 space-y-1">
        {canal.email && <li>E-mail: <a href={`mailto:${canal.email}`}>{canal.email}</a></li>}
        {canal.whatsapp && <li>WhatsApp: <a href={`https://wa.me/${whats}`}>{canal.whatsapp}</a></li>}
        {canal.telefone && <li>Telefone: <a href={`tel:${canal.telefone.replace(/[^\d+]/g, "")}`}>{canal.telefone}</a></li>}
        {!canal.email && !canal.whatsapp && !canal.telefone && <li className="text-texto-suave">Contatos ainda não configurados.</li>}
        <li className="text-texto-suave">Atendimento: {canal.horario}.</li>
      </ul>
      <p className="mt-2 text-sm">Endereço para guardar: <Link href="/suporte">/suporte</Link> (abre mesmo sem entrar no sistema).</p>
    </aside>
  );
}
