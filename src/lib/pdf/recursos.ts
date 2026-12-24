import type { Recursos } from "./gerar";

// Fontes e perfil de cor ficam em public/pdf. No Cloudflare vêm do binding de assets;
// no Node, por HTTP do próprio site. Guardados em memória depois da primeira leitura.
let cache: Promise<Recursos> | null = null;

async function ler(origem: string, caminho: string): Promise<Uint8Array> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const env = getCloudflareContext().env as { ASSETS?: { fetch: (r: Request | string) => Promise<Response> } };
    if (env.ASSETS) {
      const r = await env.ASSETS.fetch(new URL(caminho, origem).toString());
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
    }
  } catch {
    // fora do Cloudflare
  }
  const r = await fetch(new URL(caminho, origem));
  if (!r.ok) throw new Error(`recurso do PDF indisponível: ${caminho}`);
  return new Uint8Array(await r.arrayBuffer());
}

export function carregarRecursos(origem: string): Promise<Recursos> {
  cache ??= (async () => {
    const [regular, negrito, italico, negritoItalico, icc] = await Promise.all([
      ler(origem, "/pdf/DejaVuSans.ttf"), ler(origem, "/pdf/DejaVuSans-Bold.ttf"),
      ler(origem, "/pdf/DejaVuSans-Oblique.ttf"), ler(origem, "/pdf/DejaVuSans-BoldOblique.ttf"),
      ler(origem, "/pdf/sRGB.icc"),
    ]);
    return { regular, negrito, italico, negritoItalico, icc };
  })().catch((e) => { cache = null; throw e; });
  return cache;
}
