"use client";

import { useState } from "react";

type Cadeia = { confiavel: boolean; icpBrasil: boolean; raiz: string | null; cadeia: string[]; revogacao: string; detalheRevogacao: string | null };
type Assinatura = {
  campo: number; titular: { nome: string; cpf: string | null; cnpj: string | null; emissor: string; validoAte: string } | null;
  data: string | null; motivo: string | null; integra: boolean; autentica: boolean; cobreArquivoInteiro: boolean; cadeia: Cadeia | null; valida: boolean; problemas: string[];
  politica: { oid: string; nome: string | null; hashConfere: boolean | null; vigente: boolean | null } | null; carimboDoTempo: boolean;
};
type Registro = { orgao: string; tipo: string; numero: number; ano: number; protocolo: string; versao: number; ultima: boolean;
  anexo: string | null; assinaturas: { nome: string; funcao: string; modalidade: string; em: string; cpf: string | null; nesta_versao: boolean }[] };
type Resultado = { sha256: string; valido: boolean; assinaturas: Assinatura[]; registro: Registro | null; registroExato: boolean; verificadoEm: string; erro?: string };

const dataHora = (iso: string | null) => iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—";
const mascarar = (cpf: string | null) => cpf ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : null;
const revogacao: Record<string, string> = { nao_revogado: "Não revogado (LCR consultada)", revogado: "REVOGADO", nao_verificado: "Não foi possível consultar a LCR" };

export function ConferirPdf() {
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEnviando(true); setErro(""); setResultado(null);
    try {
      const r = await fetch("/verificar/assinatura/conferir", { method: "POST", body: new FormData(e.currentTarget) });
      const j = (await r.json()) as Resultado;
      if (!r.ok || j.erro) setErro(j.erro ?? "Não foi possível verificar.");
      else setResultado(j);
    } catch { setErro("Não foi possível enviar o arquivo."); }
    setEnviando(false);
  }

  return (
    <>
      <form onSubmit={enviar} className="mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="arquivo" className="block font-semibold">Arquivo PDF assinado</label>
          <input id="arquivo" name="arquivo" type="file" accept="application/pdf,.pdf" required className="mt-1" />
        </div>
        <button type="submit" className="botao-primario" disabled={enviando}>{enviando ? "Verificando…" : "Verificar assinaturas"}</button>
      </form>
      <div role="status" aria-live="polite">{erro && <p className="mt-3 font-semibold text-erro">{erro}</p>}</div>

      {resultado && (
        <section aria-labelledby="titulo-conferencia" className="mt-8">
          <h2 id="titulo-conferencia" className="text-xl font-semibold">
            {resultado.assinaturas.length === 0 ? "Nenhuma assinatura digital no arquivo" : resultado.valido ? "Assinaturas válidas" : "Há problemas nas assinaturas"}
          </h2>
          <p className="mt-1 text-sm text-texto-suave">Verificado em {dataHora(resultado.verificadoEm)} · SHA-256 do arquivo: <span className="break-all font-mono">{resultado.sha256}</span></p>

          {resultado.registro && (
            <div className="mt-4 rounded border border-sucesso p-4">
              <p className="font-semibold">
                {resultado.registroExato
                  ? `Este arquivo é a versão ${resultado.registro.versao}${resultado.registro.ultima ? " (a mais recente)" : ""} registrada na plataforma.`
                  : "Este arquivo contém, sem alteração, uma versão registrada na plataforma."}
              </p>
              <p>{resultado.registro.orgao} · {resultado.registro.tipo} nº {resultado.registro.numero}/{resultado.registro.ano} · protocolo {resultado.registro.protocolo}{resultado.registro.anexo ? ` · anexo ${resultado.registro.anexo}` : ""}</p>
              {resultado.registro.assinaturas.length > 0 && (
                <ul className="mt-2 list-disc pl-6">
                  {resultado.registro.assinaturas.map((a, i) => (
                    <li key={i}>{a.nome} ({a.funcao}){a.cpf ? `, CPF ${a.cpf}` : ""}: {a.modalidade === "qualificada" ? "assinatura qualificada ICP-Brasil" : "assinatura eletrônica avançada"} em {dataHora(a.em)}{a.nesta_versao ? "" : " (em versão posterior)"}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {resultado.assinaturas.map((a) => (
            <article key={a.campo} className={`mt-4 rounded border p-4 ${a.valida ? "border-sucesso" : "border-erro"}`} aria-labelledby={`assinatura-${a.campo}`}>
              <h3 id={`assinatura-${a.campo}`} className="font-semibold">Assinatura {a.campo}: {a.titular?.nome ?? "signatário desconhecido"} · {a.valida ? "válida" : "com problema"}</h3>
              <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[14rem_1fr]">
                {a.titular?.cpf && <><dt className="font-semibold">CPF</dt><dd>{mascarar(a.titular.cpf)}</dd></>}
                {a.titular?.cnpj && <><dt className="font-semibold">CNPJ</dt><dd>{a.titular.cnpj}</dd></>}
                <dt className="font-semibold">Data declarada</dt><dd>{dataHora(a.data)}</dd>
                {a.motivo && <><dt className="font-semibold">Motivo</dt><dd>{a.motivo}</dd></>}
                <dt className="font-semibold">Integridade</dt><dd>{a.integra ? "O trecho assinado não foi alterado" : "ALTERADO depois da assinatura"}</dd>
                <dt className="font-semibold">Autenticidade</dt><dd>{a.autentica ? "Assinatura confere com o certificado" : "Não confere"}</dd>
                <dt className="font-semibold">Cobertura</dt><dd>{a.cobreArquivoInteiro ? "Arquivo inteiro" : "Versão anterior do arquivo (houve acréscimos depois, como outras assinaturas)"}</dd>
                <dt className="font-semibold">Cadeia de certificação</dt>
                <dd>{a.cadeia?.raiz ? `${a.cadeia.cadeia.join(" → ")} → ${a.cadeia.raiz}${a.cadeia.icpBrasil ? " (ICP-Brasil)" : " (raiz de teste)"}` : "Não chega a uma raiz ICP-Brasil"}</dd>
                {a.titular && <><dt className="font-semibold">Emissor e validade</dt><dd>{a.titular.emissor}, válido até {dataHora(a.titular.validoAte)}</dd></>}
                <dt className="font-semibold">Política de assinatura</dt>
                <dd>{a.politica
                  ? `${a.politica.nome ?? "Política não listada na LPA ICP-Brasil"} (OID ${a.politica.oid})${a.politica.hashConfere === true ? ", hash confere com a LPA" : a.politica.hashConfere === false ? ", HASH NÃO CONFERE" : ""}${a.politica.vigente === false ? ", fora da vigência" : ""}`
                  : "Não declarada (assinatura PAdES básica)"}</dd>
                <dt className="font-semibold">Referência temporal</dt>
                <dd>{a.carimboDoTempo ? "Carimbo do tempo presente na assinatura" : "Sem carimbo do tempo: vale a data declarada e, quando houver, o registro da plataforma abaixo"}</dd>
                <dt className="font-semibold">Revogação</dt><dd>{revogacao[a.cadeia?.revogacao ?? "nao_verificado"]}{a.cadeia?.detalheRevogacao ? `: ${a.cadeia.detalheRevogacao}` : ""}</dd>
                {a.problemas.length > 0 && <><dt className="font-semibold">Problemas</dt><dd className="text-erro">{a.problemas.join("; ")}</dd></>}
              </dl>
            </article>
          ))}
        </section>
      )}
    </>
  );
}
