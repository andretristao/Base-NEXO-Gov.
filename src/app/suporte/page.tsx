import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PaginaSimples } from "@/components/PaginaSimples";
import { canalAlternativo } from "@/lib/suporte";

export const metadata: Metadata = { title: "Suporte técnico NEXO Gov" };

// Página pública do canal alternativo (req. 157). Não consulta o banco: continua no ar mesmo
// quando o banco ou o login estão indisponíveis.
export default async function SuportePublico() {
  // os contatos vêm das variáveis do worker na hora da requisição, não do build
  await connection();
  const canal = canalAlternativo();
  const whats = canal.whatsapp.replace(/\D/g, "");
  return (
    <PaginaSimples titulo="Suporte técnico">
      <p>
        Com acesso à plataforma, abra um chamado em <strong>Painel &gt; Suporte técnico</strong>. Se não conseguir entrar ou
        o sistema estiver fora do ar, fale com a equipe NEXO por um destes canais:
      </p>
      <ul className="mt-4 space-y-2 text-lg">
        {canal.email && <li>E-mail: <a href={`mailto:${canal.email}`}>{canal.email}</a></li>}
        {canal.whatsapp && <li>WhatsApp: <a href={`https://wa.me/${whats}`}>{canal.whatsapp}</a></li>}
        {canal.telefone && <li>Telefone: <a href={`tel:${canal.telefone.replace(/[^\d+]/g, "")}`}>{canal.telefone}</a></li>}
        {!canal.email && !canal.whatsapp && !canal.telefone && <li>Contatos ainda não configurados.</li>}
      </ul>
      <p className="mt-4 text-texto-suave">Atendimento: {canal.horario}. Indisponibilidade total do sistema tem tratamento prioritário.</p>
      <p className="mt-6"><Link href="/entrar">Voltar para o acesso</Link></p>
    </PaginaSimples>
  );
}
