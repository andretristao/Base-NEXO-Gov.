"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ENDERECO_VAZIO, ehEstrutura, erroCampo, estadoCampos, formatarCpfCnpj, respostasIniciais, soDigitos, validarRespostas,
  type CampoFormulario, type Contexto, type Endereco, type Publico, type Respostas, type Valor,
} from "@/lib/formularios";

const ENTRADA = "mt-1 w-full rounded border border-borda bg-fundo px-3 py-2";
const ENTRADA_ERRO = "mt-1 w-full rounded border-2 border-erro bg-fundo px-3 py-2";

// Preenchimento de um formulário configurado (req. 165 a 174). Aplica as regras condicionais
// enquanto a pessoa digita, aponta o que está errado antes do envio e grava as respostas num
// campo oculto (JSON) do formulário em volta. O servidor confere tudo de novo.
export function PreencherFormulario({
  campos, publico, contexto = {}, inicial, nome = "formulario_respostas", prefixo = "fm", travados = [], titulo,
}: {
  campos: CampoFormulario[];
  publico: Publico;
  contexto?: Contexto;
  inicial?: Respostas;
  // nome do campo oculto com as respostas
  nome?: string;
  // prefixo dos ids no HTML (permite dois formulários na mesma página)
  prefixo?: string;
  // campos que aparecem só para leitura (ex.: o que o cidadão respondeu)
  travados?: string[];
  titulo?: string;
}) {
  const [respostas, setRespostas] = useState<Respostas>(() => respostasIniciais(campos, contexto, inicial));
  const [erros, setErros] = useState<Record<string, string>>({});
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [resumo, setResumo] = useState("");
  const [avisoCep, setAvisoCep] = useState<Record<string, string>>({});
  const raiz = useRef<HTMLDivElement>(null);
  const atual = useRef({ respostas, campos, publico, contexto });
  useEffect(() => { atual.current = { respostas, campos, publico, contexto }; });

  const estado = useMemo(() => estadoCampos(campos, respostas, publico), [campos, respostas, publico]);
  const idDe = (id: string) => `${prefixo}-${id}`;

  // Confere tudo antes de o formulário em volta ser enviado; com erro, o envio para aqui.
  useEffect(() => {
    const form = raiz.current?.closest("form");
    if (!form) return;
    function conferir(e: Event) {
      const { respostas: r, campos: c, publico: p, contexto: ctx } = atual.current;
      const { erros: encontrados } = validarRespostas(c, r, p, ctx);
      for (const id of travados) delete encontrados[id];
      setErros(encontrados);
      setTocados(new Set(c.map((x) => x.id)));
      const ids = Object.keys(encontrados);
      if (ids.length) {
        e.preventDefault();
        e.stopImmediatePropagation();
        e.stopPropagation();
        setResumo(`O formulário tem ${ids.length} campo(s) para corrigir.`);
        const primeiro = c.find((x) => ids.includes(x.id));
        if (primeiro) document.getElementById(primeiro.tipo === "endereco" ? `${idDe(primeiro.id)}-cep` : idDe(primeiro.id))?.focus();
      } else {
        setResumo("");
      }
    }
    form.addEventListener("submit", conferir, true);
    return () => form.removeEventListener("submit", conferir, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function mudar(c: CampoFormulario, v: Valor) {
    setRespostas((r) => {
      const n = { ...r, [c.id]: v };
      if (tocados.has(c.id)) {
        const st = estadoCampos(campos, n, publico)[c.id];
        setErros((e) => { const x = { ...e }; const m = erroCampo(c, v, st.obrigatorio); if (m) x[c.id] = m; else delete x[c.id]; return x; });
      }
      return n;
    });
  }

  function sair(c: CampoFormulario) {
    setTocados((t) => new Set(t).add(c.id));
    let v = respostas[c.id];
    if ((c.tipo === "cpf" || c.tipo === "cnpj" || c.tipo === "cpf_cnpj") && typeof v === "string" && v) {
      v = formatarCpfCnpj(v);
      setRespostas((r) => ({ ...r, [c.id]: v as string }));
    }
    const m = erroCampo(c, v, estado[c.id]?.obrigatorio ?? false);
    setErros((e) => { const x = { ...e }; if (m) x[c.id] = m; else delete x[c.id]; return x; });
  }

  async function buscarCep(c: CampoFormulario) {
    const e = (respostas[c.id] as Endereco) ?? ENDERECO_VAZIO;
    const cep = soDigitos(e.cep ?? "");
    if (cep.length !== 8) { setAvisoCep((a) => ({ ...a, [c.id]: "Digite os 8 números do CEP." })); return; }
    setAvisoCep((a) => ({ ...a, [c.id]: "Consultando o CEP…" }));
    try {
      const controle = new AbortController();
      const tempo = setTimeout(() => controle.abort(), 6000);
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: controle.signal });
      clearTimeout(tempo);
      const d = (await r.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string; complemento?: string };
      if (!r.ok || d.erro) throw new Error("não encontrado");
      mudar(c, { ...e, cep: `${cep.slice(0, 5)}-${cep.slice(5)}`, logradouro: d.logradouro || e.logradouro, bairro: d.bairro || e.bairro,
        cidade: d.localidade || e.cidade, uf: d.uf || e.uf, complemento: e.complemento || d.complemento || "" });
      setAvisoCep((a) => ({ ...a, [c.id]: "Endereço preenchido pelo CEP. Confira e complete o número." }));
      document.getElementById(`${idDe(c.id)}-numero`)?.focus();
    } catch {
      setAvisoCep((a) => ({ ...a, [c.id]: "Não encontramos esse CEP. Preencha o endereço manualmente." }));
    }
  }

  const descricao = (c: CampoFormulario) => [c.ajuda ? `${idDe(c.id)}-ajuda` : "", erros[c.id] && tocados.has(c.id) ? `${idDe(c.id)}-erro` : ""].filter(Boolean).join(" ") || undefined;

  function rotulo(c: CampoFormulario, alvo?: string) {
    const obrig = estado[c.id]?.obrigatorio;
    return (
      <label htmlFor={alvo ?? idDe(c.id)} className="block font-semibold">
        {c.rotulo}{obrig ? <span aria-hidden="true"> *</span> : c.bloqueado ? null : <span className="font-normal text-texto-suave"> (opcional)</span>}
        {obrig && <span className="sr-only"> (obrigatório)</span>}
      </label>
    );
  }

  function apoio(c: CampoFormulario) {
    return (
      <>
        {c.ajuda && <p id={`${idDe(c.id)}-ajuda`} className="text-sm text-texto-suave">{c.ajuda}</p>}
        {c.bloqueado && <p className="text-sm text-texto-suave">Preenchido automaticamente; não pode ser alterado.</p>}
      </>
    );
  }

  function erro(c: CampoFormulario) {
    return erros[c.id] && tocados.has(c.id) ? <p id={`${idDe(c.id)}-erro`} className="mt-1 text-sm font-semibold text-erro">{erros[c.id]}</p> : null;
  }

  function renderizar(c: CampoFormulario) {
    if (c.tipo === "titulo") return <h3 className="mt-2 border-b border-borda pb-1 text-lg font-semibold">{c.rotulo}</h3>;
    if (c.tipo === "informativo") return <p className="whitespace-pre-line rounded bg-fundo-suave p-3">{c.rotulo}</p>;
    const travado = c.bloqueado || travados.includes(c.id);
    const invalido = !!(erros[c.id] && tocados.has(c.id));
    const v = respostas[c.id];
    const comum = {
      id: idDe(c.id), "aria-describedby": descricao(c), "aria-invalid": invalido || undefined,
      "aria-required": estado[c.id]?.obrigatorio || undefined, readOnly: travado, onBlur: () => sair(c),
      className: invalido ? ENTRADA_ERRO : ENTRADA,
    };
    const texto = (v as string) ?? "";

    if (c.tipo === "selecao_unica") {
      const opcoes = c.opcoes ?? [];
      if (opcoes.length <= 5) {
        return (
          <fieldset aria-describedby={descricao(c)} aria-invalid={invalido || undefined}>
            <legend className="font-semibold">{c.rotulo}{estado[c.id]?.obrigatorio ? <><span aria-hidden="true"> *</span><span className="sr-only"> (obrigatório)</span></> : <span className="font-normal text-texto-suave"> (opcional)</span>}</legend>
            {apoio(c)}
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
              {opcoes.map((o, i) => (
                <label key={o} className="flex items-center gap-2">
                  <input type="radio" id={i === 0 ? idDe(c.id) : undefined} name={`${idDe(c.id)}-op`} value={o} checked={texto === o} disabled={travado}
                    onChange={() => { mudar(c, o); setTocados((t) => new Set(t).add(c.id)); }} />
                  {o}
                </label>
              ))}
            </div>
            {erro(c)}
          </fieldset>
        );
      }
      return (
        <div>
          {rotulo(c)}{apoio(c)}
          <select {...comum} disabled={travado} value={texto} onChange={(e) => mudar(c, e.target.value)}>
            <option value="">Escolha</option>
            {opcoes.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          {erro(c)}
        </div>
      );
    }

    if (c.tipo === "selecao_multipla") {
      const marcados = Array.isArray(v) ? v : [];
      return (
        <fieldset aria-describedby={descricao(c)} aria-invalid={invalido || undefined}>
          <legend className="font-semibold">{c.rotulo}{estado[c.id]?.obrigatorio ? <><span aria-hidden="true"> *</span><span className="sr-only"> (obrigatório)</span></> : <span className="font-normal text-texto-suave"> (opcional)</span>}</legend>
          {apoio(c)}
          <div className="mt-1 grid gap-1 sm:grid-cols-2">
            {(c.opcoes ?? []).map((o, i) => (
              <label key={o} className="flex items-center gap-2">
                <input type="checkbox" id={i === 0 ? idDe(c.id) : undefined} value={o} checked={marcados.includes(o)} disabled={travado}
                  onChange={(e) => { mudar(c, e.target.checked ? [...marcados, o] : marcados.filter((x) => x !== o)); setTocados((t) => new Set(t).add(c.id)); }} />
                {o}
              </label>
            ))}
          </div>
          {erro(c)}
        </fieldset>
      );
    }

    if (c.tipo === "endereco") {
      const e = (v as Endereco) ?? ENDERECO_VAZIO;
      const parte = (k: keyof Endereco, rot: string, extra: Record<string, unknown> = {}) => (
        <div>
          <label htmlFor={`${idDe(c.id)}-${k}`} className="block text-sm font-semibold">{rot}</label>
          <input id={`${idDe(c.id)}-${k}`} value={e[k] ?? ""} readOnly={travado} onBlur={() => sair(c)}
            onChange={(x) => mudar(c, { ...e, [k]: k === "uf" ? x.target.value.toUpperCase() : x.target.value })}
            className={ENTRADA} {...extra} />
        </div>
      );
      return (
        <fieldset aria-describedby={descricao(c)} className="rounded border border-borda p-3">
          <legend className="px-1 font-semibold">{c.rotulo}{estado[c.id]?.obrigatorio ? <><span aria-hidden="true"> *</span><span className="sr-only"> (obrigatório)</span></> : <span className="font-normal text-texto-suave"> (opcional)</span>}</legend>
          {apoio(c)}
          <div className="grid gap-3 sm:grid-cols-[10rem_auto] sm:items-end">
            {parte("cep", "CEP", { inputMode: "numeric", autoComplete: "postal-code", maxLength: 9, "aria-invalid": invalido || undefined })}
            {!travado && <button type="button" className="botao-secundario" onClick={() => buscarCep(c)}>Buscar endereço pelo CEP</button>}
          </div>
          <p role="status" className="mt-1 text-sm">{avisoCep[c.id] ?? ""}</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-[3fr_1fr]">
            {parte("logradouro", "Logradouro", { autoComplete: "address-line1" })}
            {parte("numero", "Número", { autoComplete: "address-line2" })}
          </div>
          <div className="mt-2 grid gap-3 sm:grid-cols-[2fr_2fr_2fr_5rem]">
            {parte("complemento", "Complemento")}
            {parte("bairro", "Bairro")}
            {parte("cidade", "Cidade", { autoComplete: "address-level2" })}
            {parte("uf", "UF", { maxLength: 2, autoComplete: "address-level1" })}
          </div>
          {erro(c)}
        </fieldset>
      );
    }

    const tipos: Partial<Record<CampoFormulario["tipo"], Record<string, unknown>>> = {
      inteiro: { inputMode: "numeric" }, decimal: { inputMode: "decimal" },
      cpf: { inputMode: "numeric", maxLength: 14, placeholder: "000.000.000-00" },
      cnpj: { maxLength: 18, placeholder: "00.000.000/0000-00", autoCapitalize: "characters" },
      cpf_cnpj: { maxLength: 18, autoCapitalize: "characters" },
      data: { type: "date" }, hora: { type: "time" }, data_hora: { type: "datetime-local" },
      telefone: { type: "tel", inputMode: "tel", autoComplete: "tel", placeholder: "(67) 99999-9999" },
      email: { inputMode: "email", autoComplete: "email" },
      texto_curto: { maxLength: c.tamanho ?? 500 },
    };
    return (
      <div>
        {rotulo(c)}{apoio(c)}
        {c.tipo === "texto_longo"
          ? <textarea {...comum} rows={5} maxLength={c.tamanho ?? 20000} value={texto} onChange={(e) => mudar(c, e.target.value)} />
          : <input {...comum} {...tipos[c.tipo]} value={texto} onChange={(e) => mudar(c, e.target.value)} />}
        {erro(c)}
      </div>
    );
  }

  const visiveis = campos.filter((c) => estado[c.id]?.visivel);
  return (
    <div ref={raiz} className="space-y-4">
      {titulo && <h2 className="text-lg font-semibold">{titulo}</h2>}
      <p className="text-sm text-texto-suave">Campos com * são obrigatórios.</p>
      {visiveis.map((c) => <div key={c.id}>{renderizar(c)}</div>)}
      <div role="alert" className="font-semibold text-erro">{resumo}</div>
      <input type="hidden" name={nome} value={JSON.stringify(Object.fromEntries(Object.entries(respostas).filter(([k]) => estado[k]?.visivel && !ehEstrutura(campos.find((c) => c.id === k)!))))} />
    </div>
  );
}
