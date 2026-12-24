// Sistema operacional, tipo de dispositivo e navegador a partir do User-Agent (para a auditoria).
export function lerAgente(ua: string | null | undefined) {
  if (!ua) return { so: "", dispositivo: "", navegador: "" };
  const so = /Windows NT 10/.test(ua) ? "Windows 10/11"
    : /Windows/.test(ua) ? "Windows"
    : /Android ([\d.]+)/.test(ua) ? `Android ${ua.match(/Android ([\d.]+)/)![1]}`
    : /(iPhone|iPad).*OS ([\d_]+)/.test(ua) ? `iOS ${ua.match(/OS ([\d_]+)/)![1].replace(/_/g, ".")}`
    : /Mac OS X/.test(ua) ? "macOS"
    : /CrOS/.test(ua) ? "ChromeOS"
    : /Linux/.test(ua) ? "Linux" : "Outro";
  const dispositivo = /iPad|Tablet/.test(ua) ? "Tablet" : /Mobi|iPhone|Android/.test(ua) ? "Celular" : /bot|crawl|curl|node|undici/i.test(ua) ? "Automatizado" : "Computador";
  const m = ua.match(/(Edg|OPR|Firefox|SamsungBrowser|Chrome|Version)\/([\d]+)/);
  const nome: Record<string, string> = { Edg: "Edge", OPR: "Opera", Firefox: "Firefox", SamsungBrowser: "Samsung Internet", Chrome: "Chrome", Version: "Safari" };
  const navegador = m ? `${nome[m[1]] ?? m[1]} ${m[2]}` : "Outro";
  return { so, dispositivo, navegador };
}
