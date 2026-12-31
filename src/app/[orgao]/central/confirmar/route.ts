import { origemAtual } from "@/lib/verificacao";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { destinoSeguro } from "@/lib/redirecionamento";
import { createClient } from "@/lib/supabase/server";

// Link de confirmação do e-mail da conta criada na Central (PKCE ou token_hash).
export async function GET(req: NextRequest, ctx: RouteContext<"/[orgao]/central/confirmar">) {
  const { orgao: slug } = await ctx.params;
  const url = req.nextUrl;
  const proximo = destinoSeguro(url.searchParams.get("proximo"), `/${slug}/central/cadastro`);
  const supabase = await createClient();
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const tipo = url.searchParams.get("type") as EmailOtpType | null;

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && tipo
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type: tipo })
      : { error: new Error("link incompleto") };
  const destino = error ? `/${slug}/central/entrar?confirmacao=falhou` : proximo;
  return NextResponse.redirect(new URL(destino, await origemAtual()));
}
