import "server-only";

// Chamadas assinadas (AWS Signature V4) sem SDK, para não pesar no pacote do Cloudflare.
// Credenciais: variáveis AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY/AWS_SESSION_TOKEN ou, na EC2,
// o papel IAM da máquina lido pelo IMDSv2 (em Docker exige "hop limit" 2 nos metadados).

type Credenciais = { id: string; segredo: string; token?: string; expira: number };
let cache: Credenciais | null = null;

const IMDS = "http://169.254.169.254";

async function credenciaisDaMaquina(): Promise<Credenciais> {
  const sinal = AbortSignal.timeout(2000);
  const token = await fetch(`${IMDS}/latest/api/token`, {
    method: "PUT", headers: { "X-aws-ec2-metadata-token-ttl-seconds": "21600" }, signal: sinal,
  }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`IMDS ${r.status}`))));
  const h = { "X-aws-ec2-metadata-token": token };
  const papel = (await fetch(`${IMDS}/latest/meta-data/iam/security-credentials/`, { headers: h, signal: sinal }).then((r) => r.text()))
    .split("\n")[0].trim();
  if (!papel) throw new Error("a máquina não tem papel IAM");
  const c = (await fetch(`${IMDS}/latest/meta-data/iam/security-credentials/${papel}`, { headers: h, signal: sinal }).then((r) => r.json())) as {
    AccessKeyId: string; SecretAccessKey: string; Token: string; Expiration: string;
  };
  return { id: c.AccessKeyId, segredo: c.SecretAccessKey, token: c.Token, expira: Date.parse(c.Expiration) };
}

export async function credenciaisAws(): Promise<Credenciais> {
  const id = (process.env.AWS_ACCESS_KEY_ID ?? "").trim();
  const segredo = (process.env.AWS_SECRET_ACCESS_KEY ?? "").trim();
  if (id && segredo) return { id, segredo, token: process.env.AWS_SESSION_TOKEN?.trim() || undefined, expira: Infinity };
  if (cache && cache.expira - Date.now() > 5 * 60000) return cache;
  cache = await credenciaisDaMaquina();
  return cache;
}

const codificador = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", codificador.encode(s)));
async function hmac(chave: ArrayBuffer | Uint8Array, s: string) {
  const k = await crypto.subtle.importKey("raw", chave as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, codificador.encode(s));
}

// Assina e envia uma requisição JSON a um serviço da AWS.
export async function fetchAws(opcoes: {
  servico: string; regiao: string; metodo: string; url: string; corpo?: string; credenciais?: Credenciais;
}): Promise<Response> {
  const c = opcoes.credenciais ?? (await credenciaisAws());
  const url = new URL(opcoes.url);
  const corpo = opcoes.corpo ?? "";
  const agora = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dia = agora.slice(0, 8);
  const hashCorpo = await sha256(corpo);
  const cabecalhos: Record<string, string> = {
    host: url.host, "x-amz-date": agora, "x-amz-content-sha256": hashCorpo, "content-type": "application/json",
    ...(c.token ? { "x-amz-security-token": c.token } : {}),
  };
  const nomes = Object.keys(cabecalhos).sort();
  const consulta = [...url.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const canonica = [
    opcoes.metodo, url.pathname.split("/").map((p) => encodeURIComponent(decodeURIComponent(p))).join("/"), consulta,
    nomes.map((n) => `${n}:${cabecalhos[n].trim()}\n`).join(""), nomes.join(";"), hashCorpo,
  ].join("\n");
  const escopo = `${dia}/${opcoes.regiao}/${opcoes.servico}/aws4_request`;
  const paraAssinar = ["AWS4-HMAC-SHA256", agora, escopo, await sha256(canonica)].join("\n");
  let chave = await hmac(codificador.encode(`AWS4${c.segredo}`), dia);
  for (const parte of [opcoes.regiao, opcoes.servico, "aws4_request"]) chave = await hmac(chave, parte);
  const assinatura = hex(await hmac(chave, paraAssinar));
  const { host: _host, ...enviados } = cabecalhos;
  void _host;
  return fetch(url, {
    method: opcoes.metodo,
    headers: {
      ...enviados,
      Authorization: `AWS4-HMAC-SHA256 Credential=${c.id}/${escopo}, SignedHeaders=${nomes.join(";")}, Signature=${assinatura}`,
    },
    body: opcoes.metodo === "GET" ? undefined : corpo,
  });
}
