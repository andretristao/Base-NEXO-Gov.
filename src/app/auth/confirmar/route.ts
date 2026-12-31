import { origemAtual } from "@/lib/verificacao";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { destinoSeguro } from "@/lib/redirecionamento";
import { createClient } from "@/lib/supabase/server";

const TIPOS: EmailOtpType[] = ["invite", "recovery", "signup", "email", "magiclink", "email_change"];

// Links dos e-mails de autenticação (convite de servidor e recuperação de senha). O modelo do
// e-mail no Supabase aponta para {{ .SiteURL }}/auth/confirmar?token_hash={{ .TokenHash }}&type=...
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const tipo = url.searchParams.get("type") as EmailOtpType | null;
  const tokenHash = url.searchParams.get("token_hash");
  const code = url.searchParams.get("code");
  const supabase = await createClient();

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && tipo && TIPOS.includes(tipo)
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type: tipo })
      : { error: new Error("link incompleto") };
  if (error) return NextResponse.redirect(new URL("/entrar?link=invalido", await origemAtual()));

  let proximo = destinoSeguro(url.searchParams.get("proximo"), "");
  if (!proximo) {
    // sem destino no link: vai para a área restrita do órgão da pessoa, ou para o início
    const { data: usuario } = await supabase.auth.getUser();
    const { data: membro } = usuario.user
      ? await supabase.from("membros").select("orgaos(slug)").eq("usuario_id", usuario.user.id).eq("ativo", true).limit(1).maybeSingle()
      : { data: null };
    const slug = (membro as { orgaos: { slug: string } | null } | null)?.orgaos?.slug;
    proximo = slug ? `/${slug}/painel` : "/";
  }
  // convite e recuperação: a pessoa define a senha antes de seguir
  const destino = tipo === "invite" || tipo === "recovery" || url.searchParams.get("senha") === "1"
    ? `/conta/senha?proximo=${encodeURIComponent(proximo)}${tipo === "invite" ? "&novo=1" : ""}`
    : proximo;
  return NextResponse.redirect(new URL(destino, await origemAtual()));
}
