"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ResultadoLote } from "@/lib/assinatura/fluxo";

export type ItemFila = { id: string; rotulo: string; modalidade: "qualquer" | "avancada" | "qualificada"; naVez: boolean };
type Certificado = { nome: string; cpf: string | null; validoAte: Date; cadeia: string[]; chave: unknown };

function paraBase64(bin: string) { return btoa(bin); }

// Assinatura de um ou vários documentos (req. 137, 138, 148-150): avançada com o código do
// autenticador ou qualificada com certificado A1 (arquivo .pfx/.p12) lido só no navegador.
// node-forge (abre o .pfx/.p12 e assina no navegador) é servido como arquivo estático e só
// baixa quando alguém usa o certificado A1; assim não pesa no pacote do servidor.
type Forge = typeof import("node-forge");
let forgeCarregando: Promise<Forge> | null = null;
function carregarForge(): Promise<Forge> {
  const w = window as unknown as { forge?: Forge };
  if (w.forge) return Promise.resolve(w.forge);
  forgeCarregando ??= new Promise<Forge>((ok, falha) => {
    const script = document.createElement("script");
    script.src = "/vendor/node-forge-1.4.5.min.js";
    script.async = true;
    script.onload = () => (w.forge ? ok(w.forge) : falha(new Error("forge")));
    script.onerror = () => { forgeCarregando = null; falha(new Error("forge")); };
    document.head.appendChild(script);
  });
  return forgeCarregando;
}

async function chamar<T extends { erro?: string }>(endereco: string, corpo: object): Promise<T> {
  try {
    const r = await fetch(endereco, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
    });
    if (!r.headers.get("content-type")?.includes("application/json")) {
      return { erro: "Sua sessão expirou. Entre de novo e repita a assinatura." } as T;
    }
    return (await r.json()) as T;
  } catch {
    return { erro: "Sem conexão com a plataforma. Tente de novo." } as T;
  }
}

// externo: signatário da Central de Atendimento (req. 139), que assina pela rota da Central.
// nuvem: certificado em nuvem (PSC, ex.: SafeID) configurado nesta instalação (req. 138).
export function PainelAssinaturas({ slug, itens, externo = false, nuvem = false }: { slug: string; itens: ItemFila[]; externo?: boolean; nuvem?: boolean }) {
  const endereco = externo ? `/${slug}/central/assinaturas/assinar` : `/${slug}/painel/assinaturas/assinar`;
  const router = useRouter();
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set(itens.filter((i) => i.naVez).map((i) => i.id)));
  const [codigo, setCodigo] = useState("");
  const [senha, setSenha] = useState("");
  const [certificado, setCertificado] = useState<Certificado | null>(null);
  const [aviso, setAviso] = useState("");
  const [resultados, setResultadosBrutos] = useState<(ResultadoLote & { rotulo?: string })[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const rotulo = new Map(itens.map((i) => [i.id, i.rotulo]));
  // guarda o nome do documento junto do resultado: depois de assinado ele sai da lista
  const setResultados = (lista: ResultadoLote[]) =>
    setResultadosBrutos(lista.map((r) => ({ ...r, rotulo: rotulo.get(r.solicitacao) })));
  const escolhidos = itens.filter((i) => selecionados.has(i.id) && i.naVez);

  // resultado da assinatura em nuvem, que volta do provedor por redirecionamento
  useEffect(() => {
    const bruto = document.cookie.split("; ").find((c) => c.startsWith("psc_resultado="));
    if (!bruto) return;
    document.cookie = `psc_resultado=; path=/${slug}; max-age=0`;
    try {
      const lista = JSON.parse(decodeURIComponent(bruto.slice("psc_resultado=".length))) as ResultadoLote[];
      const nomes = JSON.parse(sessionStorage.getItem("psc_rotulos") ?? "{}") as Record<string, string>;
      sessionStorage.removeItem("psc_rotulos");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- leitura única do cookie de retorno
      setResultadosBrutos(lista.map((r) => ({ ...r, rotulo: nomes[r.solicitacao] })));
    } catch { /* cookie inválido: ignora */ }
  }, [slug]);

  function alternar(id: string) {
    setSelecionados((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function avancada() {
    setOcupado(true); setAviso(""); setResultados([]);
    const r = await chamar<{ erro?: string; resultados?: ResultadoLote[] }>(endereco, { acao: "avancada", solicitacoes: escolhidos.map((i) => i.id), codigo });
    if (r.erro) setAviso(r.erro);
    else { setResultados(r.resultados ?? []); setCodigo(""); }
    setOcupado(false);
    router.refresh();
  }

  async function lerCertificado(arquivo: File | undefined) {
    setCertificado(null); setAviso("");
    if (!arquivo) return;
    if (!senha) { setAviso("Digite a senha do certificado antes de escolher o arquivo."); return; }
    try {
      const forge = await carregarForge();
      const bytes = new Uint8Array(await arquivo.arrayBuffer());
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bin), senha);
      const chaves = [
        ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
        ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
      ];
      const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).map((b) => b.cert!).filter(Boolean);
      const chave = chaves[0]?.key as import("node-forge").pki.rsa.PrivateKey | undefined;
      if (!chave) throw new Error("sem chave");
      // o certificado do titular é o que tem a mesma chave pública
      const titular = certs.find((c) => (c.publicKey as import("node-forge").pki.rsa.PublicKey).n.equals(chave.n)) ?? certs[0];
      const ordem = [titular, ...certs.filter((c) => c !== titular)];
      const cadeia = ordem.map((c) => paraBase64(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes()));
      const cn = String(titular.subject.getField("CN")?.value ?? "");
      setCertificado({ nome: cn.split(":")[0], cpf: /:\d{11}$/.test(cn) ? cn.slice(-11) : null, validoAte: titular.validity.notAfter, cadeia, chave });
    } catch {
      setAviso("Não foi possível abrir o certificado. Confira a senha e se o arquivo é .pfx ou .p12.");
    }
  }

  async function qualificada() {
    if (!certificado) return;
    setOcupado(true); setAviso(""); setResultados([]);
    const forge = await carregarForge();
    const chave = certificado.chave as import("node-forge").pki.rsa.PrivateKey;
    const saida: ResultadoLote[] = [];
    for (const item of escolhidos) {
      if (item.modalidade === "avancada") { saida.push({ solicitacao: item.id, ok: false, mensagem: "Este pedido é de assinatura avançada." }); continue; }
      const prep = await chamar<{ erro?: string; preparo?: string; atributos?: string }>(endereco, { acao: "preparar", solicitacao: item.id, cadeia: certificado.cadeia });
      if (prep.erro || !prep.preparo || !prep.atributos) { saida.push({ solicitacao: item.id, ok: false, mensagem: prep.erro ?? "Falha ao preparar." }); setResultados([...saida]); continue; }
      const md = forge.md.sha256.create();
      md.update(atob(prep.atributos));
      const assinatura = paraBase64(chave.sign(md));
      const fim = await chamar<{ erro?: string; ok?: string }>(endereco, { acao: "concluir", preparo: prep.preparo, assinatura });
      saida.push({ solicitacao: item.id, ok: !fim.erro, mensagem: fim.erro ?? fim.ok ?? "Assinado." });
      setResultados([...saida]);
    }
    setOcupado(false);
    router.refresh();
  }

  async function emNuvem() {
    setOcupado(true); setAviso(""); setResultados([]);
    const r = await chamar<{ erro?: string; url?: string }>(endereco, { acao: "nuvem", solicitacoes: escolhidos.map((i) => i.id) });
    if (r.erro || !r.url) { setAviso(r.erro ?? "Não foi possível iniciar a assinatura em nuvem."); setOcupado(false); return; }
    sessionStorage.setItem("psc_rotulos", JSON.stringify(Object.fromEntries(escolhidos.map((i) => [i.id, i.rotulo]))));
    window.location.assign(r.url);
  }

  if (!itens.length && !resultados.length) return <p className="mt-4 text-texto-suave">Nenhum documento aguardando a sua assinatura.</p>;
  const algumaQualificada = escolhidos.some((i) => i.modalidade === "qualificada");
  const algumaAvancada = escolhidos.some((i) => i.modalidade === "avancada");

  return (
    <div className="mt-4 space-y-6">
      {itens.length > 0 && <>
      <fieldset className="rounded border border-borda p-4">
        <legend className="px-1 font-semibold">Documentos a assinar ({escolhidos.length} de {itens.filter((i) => i.naVez).length} na sua vez)</legend>
        <ul className="space-y-2">
          {itens.map((i) => (
            <li key={i.id} className="flex items-start gap-2">
              <input type="checkbox" id={`sel-${i.id}`} checked={selecionados.has(i.id)} disabled={!i.naVez} onChange={() => alternar(i.id)} className="mt-1 h-5 w-5" />
              <label htmlFor={`sel-${i.id}`}>
                {i.rotulo}
                <span className="block text-sm text-texto-suave">
                  {i.modalidade === "qualificada" ? "Exige certificado ICP-Brasil" : i.modalidade === "avancada" ? "Assinatura avançada" : "Avançada ou com certificado"}
                  {!i.naVez && " · aguardando signatários anteriores"}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="titulo-avancada" className="rounded border border-borda p-4">
          <h2 id="titulo-avancada" className="text-lg font-semibold">Assinatura eletrônica avançada</h2>
          <p className="mt-1 text-sm text-texto-suave">Com a sua conta e o código do aplicativo autenticador. Fica registrado o hash SHA-256 do PDF assinado, a data, a hora e o endereço de rede.</p>
          <label htmlFor="codigo-2fa" className="mt-3 block font-semibold">Código do autenticador</label>
          <input id="codigo-2fa" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => setCodigo(e.target.value)}
            className="mt-1 w-40 rounded border border-borda bg-fundo px-3 py-2" />
          <div className="mt-3">
            <button type="button" className="botao-primario" disabled={ocupado || !escolhidos.length || codigo.replace(/\D/g, "").length !== 6 || algumaQualificada} onClick={avancada}>
              Assinar {escolhidos.length > 1 ? `${escolhidos.length} documentos` : "documento"}
            </button>
          </div>
          {algumaQualificada && <p className="mt-2 text-sm">Há documento selecionado que exige certificado ICP-Brasil.</p>}
        </section>

        <section aria-labelledby="titulo-qualificada" className="rounded border border-borda p-4">
          <h2 id="titulo-qualificada" className="text-lg font-semibold">Assinatura qualificada (ICP-Brasil)</h2>
          <p className="mt-1 text-sm text-texto-suave">Certificado A1 (arquivo .pfx ou .p12). O arquivo e a senha ficam só neste navegador; o servidor recebe apenas a assinatura. Gera PDF no padrão PAdES, válido no Adobe e no validador do ITI.</p>
          <label htmlFor="senha-certificado" className="mt-3 block font-semibold">Senha do certificado</label>
          <input id="senha-certificado" type="password" autoComplete="off" value={senha} onChange={(e) => setSenha(e.target.value)}
            className="mt-1 w-full rounded border border-borda bg-fundo px-3 py-2" />
          <label htmlFor="arquivo-certificado" className="mt-3 block font-semibold">Arquivo do certificado</label>
          <input id="arquivo-certificado" type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={(e) => lerCertificado(e.target.files?.[0])} className="mt-1" />
          {certificado && (
            <p className="mt-2 text-sm">
              Certificado de <strong>{certificado.nome}</strong>{certificado.cpf ? `, CPF ***.${certificado.cpf.slice(3, 6)}.${certificado.cpf.slice(6, 9)}-**` : ""}, válido até {certificado.validoAte.toLocaleDateString("pt-BR")}.
            </p>
          )}
          <div className="mt-3">
            <button type="button" className="botao-primario" disabled={ocupado || !certificado || !escolhidos.length || algumaAvancada} onClick={qualificada}>
              Assinar com certificado
            </button>
          </div>
          {algumaAvancada && <p className="mt-2 text-sm">Há documento selecionado que pede só assinatura avançada.</p>}
        </section>

        {nuvem && (
          <section aria-labelledby="titulo-nuvem" className="rounded border border-borda p-4 lg:col-span-2">
            <h2 id="titulo-nuvem" className="text-lg font-semibold">Assinatura qualificada com certificado em nuvem (SafeID)</h2>
            <p className="mt-1 text-sm text-texto-suave">
              Certificado ICP-Brasil guardado no prestador de serviço de confiança (PSC), com a chave em HSM. Você autoriza no aplicativo do
              certificado uma vez para todos os documentos escolhidos; a plataforma envia só o resumo (hash) de cada PDF e recebe a assinatura PAdES.
            </p>
            <div className="mt-3">
              <button type="button" className="botao-primario" disabled={ocupado || !escolhidos.length || algumaAvancada} onClick={emNuvem}>
                Assinar {escolhidos.length > 1 ? `${escolhidos.length} documentos` : "documento"} com certificado em nuvem
              </button>
            </div>
          </section>
        )}
      </div>
      </>}

      <div role="status" aria-live="polite">
        {aviso && <p className="font-semibold text-erro">{aviso}</p>}
        {ocupado && <p>Assinando…</p>}
        {resultados.length > 0 && (
          <div>
            <h2 className="text-lg font-semibold">Resultado</h2>
            <ul className="mt-2 space-y-1">
              {resultados.map((r) => (
                <li key={r.solicitacao} className={r.ok ? "" : "text-erro"}>{r.ok ? "✓" : "✗"} {r.rotulo ?? "Documento"}: {r.mensagem}</li>
              ))}
            </ul>
            {resultados.some((r) => !r.ok) && <p className="mt-2 text-sm">Os que não foram assinados continuam pendentes; você pode tentar de novo sem repetir os já assinados.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
