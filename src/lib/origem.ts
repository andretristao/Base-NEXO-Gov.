// Origem pública (protocolo + host) a partir dos cabeçalhos da requisição. Atrás do Caddy
// (servidor próprio), request.url traz o endereço interno do Next (0.0.0.0:3000); o host
// verdadeiro vem no Host (o Caddy repassa o original). No Cloudflare os dois coincidem.
export function origemDosCabecalhos(h: Headers) {
  const host = h.get("host") ?? h.get("x-forwarded-host") ?? "localhost:3000";
  const local = host.startsWith("localhost") || host.startsWith("127.");
  const protocolo = h.get("x-forwarded-proto") ?? (local ? "http" : "https");
  return `${protocolo}://${host}`;
}
