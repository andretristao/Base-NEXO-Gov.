// Copia todos os arquivos do Storage do Supabase antigo para o Storage desta máquina (que grava no S3).
// Chamado por migrar-do-supabase.sh dentro da rede do Docker. Variáveis: URL_ORIGEM, CHAVE_ORIGEM, CHAVE_DESTINO.
const origem = process.env.URL_ORIGEM.replace(/\/$/, "") + "/storage/v1";
const destino = process.env.URL_DESTINO ?? "http://storage:5000";
const cabOrigem = { apikey: process.env.CHAVE_ORIGEM, ...(process.env.CHAVE_ORIGEM.startsWith("sb_") ? {} : { Authorization: `Bearer ${process.env.CHAVE_ORIGEM}` }) };
const cabDestino = { apikey: process.env.CHAVE_DESTINO, Authorization: `Bearer ${process.env.CHAVE_DESTINO}` };
const caminho = (p) => p.split("/").map(encodeURIComponent).join("/");

async function json(url, opcoes) {
  const r = await fetch(url, opcoes);
  if (!r.ok) throw new Error(`${opcoes?.method ?? "GET"} ${url}: HTTP ${r.status} ${await r.text()}`);
  return r.json();
}

async function* listar(bucket, prefixo = "") {
  for (let offset = 0; ; offset += 1000) {
    const itens = await json(`${origem}/object/list/${bucket}`, {
      method: "POST", headers: { ...cabOrigem, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: prefixo, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
    });
    for (const i of itens) {
      const nome = prefixo ? `${prefixo}/${i.name}` : i.name;
      if (i.id === null) yield* listar(bucket, nome); // pasta
      else yield { nome, tipo: i.metadata?.mimetype ?? "application/octet-stream" };
    }
    if (itens.length < 1000) break;
  }
}

const buckets = await json(`${origem}/bucket`, { headers: cabOrigem });
const existentes = new Set((await json(`${destino}/bucket`, { headers: cabDestino })).map((b) => b.id));
let total = 0, falhas = 0;
for (const b of buckets) {
  if (!existentes.has(b.id)) {
    await json(`${destino}/bucket`, { method: "POST", headers: { ...cabDestino, "Content-Type": "application/json" },
      body: JSON.stringify({ id: b.id, name: b.name, public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types }) });
  }
  for await (const o of listar(b.id)) {
    try {
      const r = await fetch(`${origem}/object/${b.id}/${caminho(o.nome)}`, { headers: cabOrigem });
      if (!r.ok) throw new Error(`download HTTP ${r.status}`);
      const corpo = Buffer.from(await r.arrayBuffer());
      const u = await fetch(`${destino}/object/${b.id}/${caminho(o.nome)}`, {
        method: "POST", headers: { ...cabDestino, "Content-Type": o.tipo, "x-upsert": "true" }, body: corpo,
      });
      if (!u.ok) throw new Error(`upload HTTP ${u.status} ${await u.text()}`);
      total++;
      if (total % 50 === 0) console.log(`   ${total} arquivos...`);
    } catch (e) {
      falhas++;
      console.error(`   falhou ${b.id}/${o.nome}: ${e.message}`);
    }
  }
}
console.log(`   Arquivos copiados: ${total}${falhas ? `; falhas: ${falhas}` : ""}`);
if (falhas) process.exit(1);
