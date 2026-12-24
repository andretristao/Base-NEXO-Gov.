// Configuração do OpenNext para Cloudflare. As páginas são dinâmicas (sessão e órgão
// a cada requisição), então não há cache incremental em R2.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
