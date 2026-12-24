"use client";

import { useId, useMemo, useState } from "react";

export type SetorOpcao = { id: string; nome: string; sigla: string; pai_id: string | null; nivel: number };

function normalizar(t: string) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function filtra(setores: SetorOpcao[], busca: string) {
  const b = normalizar(busca.trim());
  return b ? setores.filter((s) => normalizar(`${s.nome} ${s.sigla}`).includes(b)) : setores;
}

// Vários setores com busca por nome ou sigla e atalhos: todos, um setor com os subsetores, limpar.
export function SeletorSetores({ nome, legenda, ajuda, setores, iniciais = [] }: {
  nome: string; legenda: string; ajuda?: string; setores: SetorOpcao[]; iniciais?: string[];
}) {
  const id = useId();
  const [marcados, setMarcados] = useState(() => new Set(iniciais));
  const [busca, setBusca] = useState("");
  const [raiz, setRaiz] = useState("");
  const visiveis = useMemo(() => filtra(setores, busca), [setores, busca]);

  const descendentes = (inicio: string) => {
    const saida = new Set([inicio]);
    let mudou = true;
    while (mudou) {
      mudou = false;
      for (const s of setores) if (s.pai_id && saida.has(s.pai_id) && !saida.has(s.id)) { saida.add(s.id); mudou = true; }
    }
    return saida;
  };
  const alternar = (sid: string, ligar: boolean) =>
    setMarcados((m) => { const n = new Set(m); if (ligar) n.add(sid); else n.delete(sid); return n; });

  return (
    <fieldset className="rounded border border-borda p-4">
      <legend className="px-1 font-semibold">{legenda}</legend>
      {ajuda && <p className="text-sm text-texto-suave">{ajuda}</p>}
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <button type="button" className="rounded border border-borda px-3 py-1 font-semibold"
          onClick={() => setMarcados(new Set(setores.map((s) => s.id)))}>Todos os setores</button>
        <div>
          <label htmlFor={`${id}-raiz`} className="block text-sm font-semibold">Setor com subsetores</label>
          <div className="flex gap-2">
            <select id={`${id}-raiz`} value={raiz} onChange={(e) => setRaiz(e.target.value)} className="rounded border border-borda px-2 py-1">
              <option value="">Escolha</option>
              {setores.map((s) => <option key={s.id} value={s.id}>{"— ".repeat(s.nivel)}{s.sigla} · {s.nome}</option>)}
            </select>
            <button type="button" className="rounded border border-borda px-3 py-1 font-semibold" disabled={!raiz}
              onClick={() => setMarcados((m) => new Set([...m, ...descendentes(raiz)]))}>Incluir</button>
          </div>
        </div>
        <button type="button" className="underline" onClick={() => setMarcados(new Set())}>Limpar</button>
      </div>
      <div className="mt-3">
        <label htmlFor={`${id}-busca`} className="block text-sm font-semibold">Buscar setor por nome ou sigla</label>
        <input id={`${id}-busca`} type="search" value={busca} onChange={(e) => setBusca(e.target.value)}
          className="w-full max-w-sm rounded border border-borda px-3 py-1" />
      </div>
      <p className="mt-2 text-sm" aria-live="polite">{marcados.size} setor(es) selecionado(s)</p>
      <div className="mt-2 grid max-h-72 gap-1 overflow-y-auto sm:grid-cols-2">
        {visiveis.map((s) => (
          <label key={s.id} className="flex items-center gap-2" style={{ paddingLeft: busca ? 0 : `${s.nivel}rem` }}>
            <input type="checkbox" checked={marcados.has(s.id)} onChange={(e) => alternar(s.id, e.target.checked)} />
            {s.nome} ({s.sigla})
          </label>
        ))}
        {visiveis.length === 0 && <p className="text-texto-suave">Nenhum setor encontrado.</p>}
      </div>
      {[...marcados].map((sid) => <input key={sid} type="hidden" name={nome} value={sid} />)}
    </fieldset>
  );
}

// Um setor, com campo de busca por nome ou sigla que filtra a lista.
export function SeletorSetor({ idCampo, nome, rotulo, vazio, setores, inicial = "" }: {
  idCampo: string; nome?: string; rotulo: string; vazio: string; setores: SetorOpcao[]; inicial?: string;
}) {
  const [busca, setBusca] = useState("");
  const [valor, setValor] = useState(inicial);
  const visiveis = filtra(setores, busca);
  const selecionado = setores.find((s) => s.id === valor);
  return (
    <div>
      <label htmlFor={idCampo} className="block font-semibold">{rotulo}</label>
      <div className="mt-1 flex flex-wrap gap-2">
        <input type="search" aria-label={`Buscar em ${rotulo.toLowerCase()} por nome ou sigla`} placeholder="Buscar por nome ou sigla"
          value={busca} onChange={(e) => setBusca(e.target.value)} className="w-48 rounded border border-borda px-3 py-2" />
        <select id={idCampo} name={nome ?? idCampo} value={valor} onChange={(e) => setValor(e.target.value)}
          className="min-w-0 flex-1 rounded border border-borda px-3 py-2">
          <option value="">{vazio}</option>
          {selecionado && !visiveis.includes(selecionado) && <option value={selecionado.id}>{selecionado.nome} ({selecionado.sigla})</option>}
          {visiveis.map((s) => <option key={s.id} value={s.id}>{busca ? "" : "— ".repeat(s.nivel)}{s.nome} ({s.sigla})</option>)}
        </select>
      </div>
    </div>
  );
}
