import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { enviarFilaDeEmails } from "@/lib/email";

// Envia os e-mails agendados cuja hora chegou (lembretes de prazo com o Amazon SES).
// Chamada a cada 5 minutos pelo serviço "tarefas" do deploy/servidor, com o segredo TAREFAS_SEGREDO.
export const dynamic = "force-dynamic";

function autorizado(req: NextRequest) {
  const segredo = (process.env.TAREFAS_SEGREDO ?? "").trim();
  const recebido = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (segredo.length < 16 || recebido.length !== segredo.length) return false;
  return timingSafeEqual(Buffer.from(recebido), Buffer.from(segredo));
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  const resultado = await enviarFilaDeEmails();
  return NextResponse.json(resultado);
}
