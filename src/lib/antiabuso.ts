import "server-only";

// Proteção dos formulários públicos (req. 039): campo-isca invisível e, se configurado,
// o desafio do Cloudflare Turnstile. Sem chave configurada só o campo-isca vale; o limite por
// hora fica no banco (conferir_limite_central) e o Supabase Auth limita cadastro e login.
export const CAMPO_ISCA = "site_empresa";

export const turnstileSiteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();

export async function conferirHumano(dados: FormData): Promise<string | null> {
  if (String(dados.get(CAMPO_ISCA) ?? "").trim()) return "Não foi possível enviar. Tente de novo.";
  const segredo = (process.env.TURNSTILE_SECRET_KEY ?? "").trim();
  if (!segredo || !turnstileSiteKey) return null;
  const token = String(dados.get("cf-turnstile-response") ?? "");
  if (!token) return "Confirme que você não é um robô.";
  try {
    const corpo = new URLSearchParams({ secret: segredo, response: token });
    const resposta = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: corpo });
    const resultado = (await resposta.json()) as { success?: boolean };
    return resultado.success ? null : "A verificação antirrobô falhou. Recarregue a página e tente de novo.";
  } catch {
    return "Não foi possível validar a verificação antirrobô. Tente de novo.";
  }
}

// Token para o Supabase Auth quando a proteção por captcha estiver ligada lá também.
export function tokenCaptcha(dados: FormData) {
  const token = String(dados.get("cf-turnstile-response") ?? "");
  return token || undefined;
}
