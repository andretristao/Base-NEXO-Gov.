import "server-only";

// Certificado em nuvem num PSC credenciado na ICP-Brasil (req. 138), pela API padrão do ITI
// (DOC-ICP-17.01) no SafeID da Safeweb: o titular autoriza no aplicativo do PSC (OAuth com
// PKCE), o PSC devolve o certificado e assina só os hashes; a chave nunca sai do HSM do PSC.
// Um único consentimento cobre o lote inteiro (escopo multi_signature, req. 148 e 149).

export const COOKIE_PSC = "psc_pedido";
export const COOKIE_RESULTADO_PSC = "psc_resultado";
export const LIMITE_LOTE_PSC = 20;

const URL_PADRAO = "https://pscsafeweb.safewebpss.com.br/Service/Microservice/OAuth/api/v0/oauth";

export type PedidoPsc = { state: string; verificador: string; slug: string; externo: boolean; solicitacoes: string[]; criado: number };

export function configuracaoPsc() {
  const clientId = process.env.SAFEID_CLIENT_ID ?? "";
  const segredo = process.env.SAFEID_CLIENT_SECRET ?? "";
  return { ativo: !!clientId && !!segredo, clientId, segredo, base: (process.env.SAFEID_URL || URL_PADRAO).replace(/\/$/, "") };
}

export function enderecoRetorno(origem: string) {
  return `${origem}/assinatura/retorno`;
}

function base64url(bytes: Uint8Array) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function aleatorio(n = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(n)));
}

export async function iniciarAutorizacao(opcoes: { origem: string; slug: string; externo: boolean; solicitacoes: string[]; cpf: string | null }) {
  const cfg = configuracaoPsc();
  if (!cfg.ativo) throw new Error("A assinatura em nuvem não está configurada nesta instalação.");
  const verificador = aleatorio(48);
  const desafio = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verificador))));
  const state = aleatorio(24);
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: enderecoRetorno(opcoes.origem),
    scope: opcoes.solicitacoes.length > 1 ? "multi_signature" : "single_signature",
    lifetime: "600",
    code_challenge: desafio,
    code_challenge_method: "S256",
    state,
  });
  if (opcoes.cpf) parametros.set("login_hint", opcoes.cpf);
  const pedido: PedidoPsc = { state, verificador, slug: opcoes.slug, externo: opcoes.externo, solicitacoes: opcoes.solicitacoes, criado: Date.now() };
  return { url: `${cfg.base}/authorize?${parametros}`, pedido };
}

async function json<T>(r: Response, etapa: string): Promise<T> {
  if (!r.ok) {
    const corpo = await r.text().catch(() => "");
    throw new Error(`O provedor do certificado recusou a etapa "${etapa}" (HTTP ${r.status}${corpo ? `: ${corpo.slice(0, 160)}` : ""}).`);
  }
  return (await r.json()) as T;
}

export async function trocarCodigo(codigo: string, verificador: string, origem: string) {
  const cfg = configuracaoPsc();
  const r = await fetch(`${cfg.base}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: cfg.clientId, client_secret: cfg.segredo,
      code: codigo, redirect_uri: enderecoRetorno(origem), code_verifier: verificador,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const t = await json<{ access_token: string; authorized_identification?: string; authorized_identification_type?: string }>(r, "token");
  if (!t.access_token) throw new Error("O provedor do certificado não devolveu o token de uso.");
  return { token: t.access_token, cpf: t.authorized_identification_type === "CPF" ? (t.authorized_identification ?? null) : null };
}

// Certificado usado na autorização (e a cadeia, se o PSC mandar), em base64 (DER).
export async function certificadoAutorizado(token: string) {
  const cfg = configuracaoPsc();
  const r = await fetch(`${cfg.base}/certificate-discovery?from_authorization=true`, {
    headers: { Authorization: `Bearer ${token}`, from_authorization: "true" },
    signal: AbortSignal.timeout(15000),
  });
  const d = await json<{ status?: string; certificates?: { alias: string; certificate: string }[] }>(r, "certificado");
  const c = d.certificates?.[0];
  if (!c?.certificate) throw new Error("O provedor não devolveu o certificado do titular.");
  // em geral vem só o do titular (a cadeia se completa pelo AIA); se vier a cadeia, aproveita
  const texto = c.certificate.replace(/\\n/g, "\n");
  const blocos = texto.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [texto];
  const cadeia = blocos.map((b) => b.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\s+/g, "")).filter(Boolean);
  return { alias: c.alias, cadeia };
}

// Assina os hashes SHA-256 (base64) numa chamada só; devolve a assinatura RAW por id.
export async function assinarHashes(token: string, alias: string, itens: { id: string; rotulo: string; hash: string }[]) {
  const cfg = configuracaoPsc();
  const r = await fetch(`${cfg.base}/signature`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      certificate_alias: alias,
      hashes: itens.map((i) => ({ id: i.id, alias: i.rotulo.slice(0, 100), hash: i.hash, hash_algorithm: "2.16.840.1.101.3.4.2.1", signature_format: "RAW" })),
    }),
    signal: AbortSignal.timeout(30000),
  });
  const d = await json<{ signatures?: { id: string; raw_signature: string }[] | { id: string; raw_signature: string } }>(r, "assinatura");
  const lista = Array.isArray(d.signatures) ? d.signatures : d.signatures ? [d.signatures] : [];
  return new Map(lista.map((s) => [s.id, s.raw_signature]));
}

export function codificarPedido(p: PedidoPsc) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(p))));
}

export function lerPedido(valor: string | undefined): PedidoPsc | null {
  if (!valor) return null;
  try {
    const p = JSON.parse(decodeURIComponent(escape(atob(valor)))) as PedidoPsc;
    if (typeof p.state !== "string" || typeof p.verificador !== "string" || !Array.isArray(p.solicitacoes)) return null;
    return p;
  } catch {
    return null;
  }
}
