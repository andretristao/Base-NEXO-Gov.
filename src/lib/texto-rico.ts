import "server-only";
import sanitizeHtml from "sanitize-html";

// Texto dos documentos: HTML do editor (TipTap) ou texto simples (documentos antigos e seed).
export function ehHtml(texto: string | null | undefined) {
  return !!texto && /<(p|h[1-6]|ul|ol|table|div|br|strong|em|span|img|a)[\s>/]/i.test(texto);
}

const CORES = /^(#[0-9a-f]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i;

// Só o que o editor produz: formatação, listas, tabelas, links e imagens (data: ou https).
export function sanitizarHtml(html: string) {
  return sanitizeHtml(html, {
    allowedTags: [
      "p", "br", "strong", "b", "em", "i", "u", "s", "span", "h1", "h2", "h3", "h4", "blockquote", "hr",
      "ul", "ol", "li", "a", "img", "table", "thead", "tbody", "tr", "th", "td", "colgroup", "col", "code", "pre",
    ],
    allowedAttributes: {
      a: ["href", "target", "rel"],
      img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan", "style"],
      th: ["colspan", "rowspan", "style"],
      col: ["style"],
      "*": ["style"],
    },
    allowedSchemes: ["https", "http", "mailto"],
    allowedSchemesByTag: { img: ["data", "https"] },
    allowedStyles: {
      "*": {
        color: [CORES],
        "background-color": [CORES],
        "text-align": [/^(left|right|center|justify)$/],
        "font-size": [/^\d{1,2}(px|pt|em|rem)$/],
        "min-width": [/^\d+px$/],
        width: [/^\d+(px|%)$/],
      },
    },
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer", target: "_blank" }),
    },
  });
}

// Converte para HTML seguro; texto simples vira parágrafos.
export function htmlDoTexto(texto: string | null | undefined) {
  if (!texto) return "";
  if (ehHtml(texto)) return sanitizarHtml(texto);
  return texto
    .split(/\n{2,}/)
    .map((par) => `<p>${sanitizeHtml(par, { allowedTags: [], allowedAttributes: {} }).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// Texto puro (para PDF, prévias e busca).
export function textoPuro(texto: string | null | undefined) {
  if (!texto) return "";
  if (!ehHtml(texto)) return texto;
  return sanitizeHtml(texto.replace(/<\/(p|h\d|li|tr)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n"), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
