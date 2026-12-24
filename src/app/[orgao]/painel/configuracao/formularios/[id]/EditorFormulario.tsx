"use client";

import { useState, useTransition } from "react";
import { PreencherFormulario } from "@/components/formularios/PreencherFormulario";
import {
  EFEITOS, OPERADORES, PREENCHIMENTOS, TIPOS_CAMPO, VISIBILIDADES, ehEstrutura, ehNumero, novoId, temOpcoes,
  type CampoFormulario, type Condicao, type Efeito, type Operador, type Publico, type TipoCampo,
} from "@/lib/formularios";
import { salvarFormulario } from "../actions";

const ENTRADA = "mt-1 w-full rounded border border-borda bg-fundo px-3 py-2";

type Inicial = { id: string; nome: string; descricao: string | null; ativo: boolean; campos: CampoFormulario[] };

// Editor visual (req. 165, 166, 167, 168, 169, 170, 171, 172, 173): o administrador inclui e
// ordena campos, define obrigatoriedade, bloqueio, visibilidade, regras e vê a prévia.
export function EditorFormulario({ slug, inicial }: { slug: string; inicial: Inicial }) {
  const [nome, setNome] = useState(inicial.nome);
  const [descricao, setDescricao] = useState(inicial.descricao ?? "");
  const [ativo, setAtivo] = useState(inicial.ativo);
  const [campos, setCampos] = useState<CampoFormulario[]>(inicial.campos);
  const [aberto, setAberto] = useState<string | null>(inicial.campos[0]?.id ?? null);
  const [novoTipo, setNovoTipo] = useState<TipoCampo>("texto_curto");
  const [aba, setAba] = useState<"editar" | "previa">("editar");
  const [publico, setPublico] = useState<Publico>("externo");
  const [aviso, setAviso] = useState<{ erro?: string; ok?: string; problemas?: string[] }>({});
  const [testado, setTestado] = useState("");
  const [salvando, iniciar] = useTransition();

  const alterar = (id: string, mudanca: Partial<CampoFormulario>) =>
    setCampos((lista) => lista.map((c) => (c.id === id ? { ...c, ...mudanca } : c)));

  function incluir() {
    const rotulo = TIPOS_CAMPO[novoTipo];
    const id = novoId(campos, novoTipo === "titulo" ? "secao" : novoTipo === "informativo" ? "texto" : rotulo);
    const c: CampoFormulario = { id, tipo: novoTipo, rotulo: novoTipo === "informativo" ? "Escreva aqui a orientação." : rotulo, visibilidade: "todos" };
    if (temOpcoes(novoTipo)) c.opcoes = ["Opção 1", "Opção 2"];
    if (novoTipo === "decimal") c.casas = 2;
    setCampos((l) => [...l, c]);
    setAberto(id);
    setTimeout(() => document.getElementById(`ed-${id}-rotulo`)?.focus(), 0);
  }

  function mover(i: number, d: -1 | 1) {
    setCampos((l) => {
      const n = [...l];
      const j = i + d;
      if (j < 0 || j >= n.length) return l;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  }

  function remover(id: string) {
    setCampos((l) => l.filter((c) => c.id !== id).map((c) => (c.regra ? { ...c, regra: { ...c.regra, condicoes: c.regra.condicoes.filter((x) => x.campo !== id) } } : c)));
    if (aberto === id) setAberto(null);
  }

  function renomear(antigo: string, novo: string) {
    const id = novo.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40);
    if (!id || campos.some((c) => c.id === id)) return;
    setCampos((l) => l.map((c) => {
      const n = c.id === antigo ? { ...c, id } : c;
      return n.regra ? { ...n, regra: { ...n.regra, condicoes: n.regra.condicoes.map((x) => (x.campo === antigo ? { ...x, campo: id } : x)) } } : n;
    }));
    setAberto(id);
  }

  function salvar() {
    setAviso({});
    iniciar(async () => {
      const r = await salvarFormulario(slug, inicial.id, { nome, descricao, ativo, campos });
      setAviso(r);
    });
  }

  function editorRegra(c: CampoFormulario, indice: number) {
    const anteriores = campos.slice(0, indice).filter((x) => !ehEstrutura(x));
    const regra = c.regra;
    const condicoes = regra?.condicoes ?? [];
    const mudarCond = (k: number, m: Partial<Condicao>) =>
      alterar(c.id, { regra: { ...regra!, condicoes: condicoes.map((x, i) => (i === k ? { ...x, ...m } : x)) } });
    if (!anteriores.length) return <p className="text-sm text-texto-suave">Regras condicionais usam campos que vêm antes deste.</p>;
    return (
      <fieldset className="rounded border border-borda p-3">
        <legend className="px-1 font-semibold">Regra condicional</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`ed-${c.id}-efeito`} className="block text-sm font-semibold">Efeito</label>
            <select id={`ed-${c.id}-efeito`} className={ENTRADA} value={regra?.efeito ?? ""}
              onChange={(e) => {
                const ef = e.target.value as Efeito | "";
                if (!ef) alterar(c.id, { regra: undefined });
                else alterar(c.id, { regra: { efeito: ef, combinar: regra?.combinar ?? "todas", condicoes: condicoes.length ? condicoes : [{ campo: anteriores[anteriores.length - 1].id, operador: "igual", valor: "" }] } });
              }}>
              <option value="">Sem regra (sempre aparece)</option>
              {(Object.entries(EFEITOS) as [Efeito, string][]).map(([v, r]) => <option key={v} value={v}>{r}…</option>)}
            </select>
          </div>
          {regra && condicoes.length > 1 && (
            <div>
              <label htmlFor={`ed-${c.id}-combinar`} className="block text-sm font-semibold">Combinar condições</label>
              <select id={`ed-${c.id}-combinar`} className={ENTRADA} value={regra.combinar}
                onChange={(e) => alterar(c.id, { regra: { ...regra, combinar: e.target.value === "qualquer" ? "qualquer" : "todas" } })}>
                <option value="todas">Todas as condições valem</option>
                <option value="qualquer">Basta uma condição valer</option>
              </select>
            </div>
          )}
        </div>
        {regra && (
          <ul className="mt-3 space-y-2">
            {condicoes.map((cond, k) => {
              const alvo = campos.find((x) => x.id === cond.campo);
              const semValor = cond.operador === "preenchido" || cond.operador === "vazio";
              return (
                <li key={k} className="grid items-end gap-2 sm:grid-cols-[2fr_2fr_2fr_auto]">
                  <div>
                    <label htmlFor={`ed-${c.id}-cc-${k}`} className="block text-sm">Campo</label>
                    <select id={`ed-${c.id}-cc-${k}`} className={ENTRADA} value={cond.campo} onChange={(e) => mudarCond(k, { campo: e.target.value, valor: "" })}>
                      {anteriores.map((a) => <option key={a.id} value={a.id}>{a.rotulo}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`ed-${c.id}-co-${k}`} className="block text-sm">Comparação</label>
                    <select id={`ed-${c.id}-co-${k}`} className={ENTRADA} value={cond.operador} onChange={(e) => mudarCond(k, { operador: e.target.value as Operador })}>
                      {(Object.entries(OPERADORES) as [Operador, string][])
                        .filter(([v]) => (v !== "maior" && v !== "menor") || (alvo && ehNumero(alvo.tipo)))
                        .map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                    </select>
                  </div>
                  <div>
                    {!semValor && (
                      <>
                        <label htmlFor={`ed-${c.id}-cv-${k}`} className="block text-sm">Valor</label>
                        {alvo && temOpcoes(alvo.tipo)
                          ? <select id={`ed-${c.id}-cv-${k}`} className={ENTRADA} value={cond.valor ?? ""} onChange={(e) => mudarCond(k, { valor: e.target.value })}>
                              <option value="">Escolha</option>
                              {(alvo.opcoes ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                            </select>
                          : <input id={`ed-${c.id}-cv-${k}`} className={ENTRADA} value={cond.valor ?? ""} onChange={(e) => mudarCond(k, { valor: e.target.value })} />}
                      </>
                    )}
                  </div>
                  <button type="button" className="pb-2 text-erro underline" disabled={condicoes.length === 1}
                    onClick={() => alterar(c.id, { regra: { ...regra, condicoes: condicoes.filter((_, i) => i !== k) } })}>
                    Remover<span className="sr-only"> condição {k + 1}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {regra && condicoes.length < 10 && (
          <button type="button" className="mt-2 underline"
            onClick={() => alterar(c.id, { regra: { ...regra, condicoes: [...condicoes, { campo: anteriores[0].id, operador: "igual", valor: "" }] } })}>
            Incluir condição
          </button>
        )}
      </fieldset>
    );
  }

  function propriedades(c: CampoFormulario, indice: number) {
    const id = (s: string) => `ed-${c.id}-${s}`;
    const caixa = (k: "obrigatorio" | "bloqueado", rot: string) => (
      <label className="flex items-center gap-2"><input type="checkbox" checked={!!c[k]} onChange={(e) => alterar(c.id, { [k]: e.target.checked })} /> {rot}</label>
    );
    const numero = (k: "min" | "max" | "casas" | "tamanho", rot: string) => (
      <div>
        <label htmlFor={id(k)} className="block text-sm font-semibold">{rot}</label>
        <input id={id(k)} inputMode="decimal" className={ENTRADA} value={c[k] ?? ""}
          onChange={(e) => alterar(c.id, { [k]: e.target.value === "" ? undefined : Number(e.target.value.replace(",", ".")) })} />
      </div>
    );
    return (
      <div className="mt-3 space-y-3 rounded bg-fundo-suave p-3">
        <div className="grid gap-3 sm:grid-cols-[3fr_2fr]">
          <div>
            <label htmlFor={id("rotulo")} className="block text-sm font-semibold">{c.tipo === "informativo" ? "Texto" : c.tipo === "titulo" ? "Título" : "Pergunta (rótulo)"}</label>
            {c.tipo === "informativo"
              ? <textarea id={id("rotulo")} rows={4} className={ENTRADA} value={c.rotulo} onChange={(e) => alterar(c.id, { rotulo: e.target.value })} />
              : <input id={id("rotulo")} className={ENTRADA} value={c.rotulo} onChange={(e) => alterar(c.id, { rotulo: e.target.value })} />}
          </div>
          <div>
            <label htmlFor={id("id")} className="block text-sm font-semibold">Identificador</label>
            <input id={id("id")} className={ENTRADA} defaultValue={c.id} aria-describedby={id("id-ajuda")}
              onBlur={(e) => { if (e.target.value && e.target.value !== c.id) renomear(c.id, e.target.value); }} />
            <p id={id("id-ajuda")} className="text-xs text-texto-suave">Usado em relatórios e regras. Letras minúsculas, números e _.</p>
          </div>
        </div>
        {!ehEstrutura(c) && (
          <>
            <div>
              <label htmlFor={id("ajuda")} className="block text-sm font-semibold">Texto de ajuda (opcional)</label>
              <input id={id("ajuda")} className={ENTRADA} value={c.ajuda ?? ""} onChange={(e) => alterar(c.id, { ajuda: e.target.value || undefined })}
                placeholder="Ex.: como encontrar a matrícula no contracheque" />
            </div>
            <div className="flex flex-wrap gap-5">{caixa("obrigatorio", "Obrigatório")}{caixa("bloqueado", "Bloqueado para edição")}</div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor={id("vis")} className="block text-sm font-semibold">Quem vê e preenche</label>
                <select id={id("vis")} className={ENTRADA} value={c.visibilidade ?? "todos"} onChange={(e) => alterar(c.id, { visibilidade: e.target.value as CampoFormulario["visibilidade"] })}>
                  {Object.entries(VISIBILIDADES).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={id("preencher")} className="block text-sm font-semibold">Preencher com</label>
                <select id={id("preencher")} className={ENTRADA} value={c.preencher ?? ""} onChange={(e) => alterar(c.id, { preencher: (e.target.value || undefined) as CampoFormulario["preencher"] })}>
                  <option value="">Nada (ou o valor predefinido)</option>
                  {Object.entries(PREENCHIMENTOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                </select>
              </div>
              {c.tipo !== "endereco" && (
                <div>
                  <label htmlFor={id("padrao")} className="block text-sm font-semibold">Valor predefinido</label>
                  <input id={id("padrao")} className={ENTRADA} value={c.padrao ?? ""} onChange={(e) => alterar(c.id, { padrao: e.target.value || undefined })}
                    aria-describedby={c.tipo === "selecao_multipla" ? id("padrao-ajuda") : undefined} />
                  {c.tipo === "selecao_multipla" && <p id={id("padrao-ajuda")} className="text-xs text-texto-suave">Separe as opções com ponto e vírgula.</p>}
                </div>
              )}
            </div>
            {temOpcoes(c.tipo) && (
              <div>
                <label htmlFor={id("opcoes")} className="block text-sm font-semibold">Opções (uma por linha)</label>
                <textarea id={id("opcoes")} rows={4} className={ENTRADA} value={(c.opcoes ?? []).join("\n")}
                  onChange={(e) => alterar(c.id, { opcoes: e.target.value.split("\n") })}
                  onBlur={(e) => alterar(c.id, { opcoes: e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) })} />
              </div>
            )}
            {ehNumero(c.tipo) && (
              <div className="grid gap-3 sm:grid-cols-3">{numero("min", "Mínimo")}{numero("max", "Máximo")}{c.tipo === "decimal" && numero("casas", "Casas decimais")}</div>
            )}
            {(c.tipo === "texto_curto" || c.tipo === "texto_longo") && <div className="max-w-xs">{numero("tamanho", "Tamanho máximo (caracteres)")}</div>}
          </>
        )}
        {editorRegra(c, indice)}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid max-w-4xl gap-4 sm:grid-cols-[2fr_3fr_auto] sm:items-end">
        <div>
          <label htmlFor="ed-nome" className="block font-semibold">Nome do formulário</label>
          <input id="ed-nome" className={ENTRADA} value={nome} onChange={(e) => setNome(e.target.value)} maxLength={200} />
        </div>
        <div>
          <label htmlFor="ed-descricao" className="block font-semibold">Descrição</label>
          <input id="ed-descricao" className={ENTRADA} value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={500} />
        </div>
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} /> Ativo</label>
      </div>

      <div role="tablist" aria-label="Modo" className="flex gap-2 border-b border-borda">
        {(["editar", "previa"] as const).map((a) => (
          <button key={a} type="button" role="tab" id={`aba-${a}`} aria-selected={aba === a} aria-controls={`painel-${a}`}
            className={`px-3 py-2 ${aba === a ? "border-b-4 border-primaria font-semibold" : ""}`} onClick={() => setAba(a)}>
            {a === "editar" ? "Campos" : "Prévia"}
          </button>
        ))}
      </div>

      {aba === "editar" ? (
        <section id="painel-editar" role="tabpanel" aria-labelledby="aba-editar">
          <ol className="space-y-2">
            {campos.map((c, i) => (
              <li key={c.id} className="rounded border border-borda p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm text-texto-suave">{i + 1}.</span>
                  <button type="button" className="flex-1 text-left font-semibold underline" aria-expanded={aberto === c.id}
                    onClick={() => setAberto(aberto === c.id ? null : c.id)}>
                    {c.rotulo.slice(0, 80) || "(sem texto)"}
                  </button>
                  <span className="text-sm">{TIPOS_CAMPO[c.tipo]}{c.obrigatorio ? " · obrigatório" : ""}{c.bloqueado ? " · bloqueado" : ""}
                    {c.visibilidade && c.visibilidade !== "todos" ? ` · ${c.visibilidade === "interno" ? "só servidores" : "só cidadão"}` : ""}{c.regra ? " · com regra" : ""}</span>
                  <button type="button" className="underline" onClick={() => mover(i, -1)} disabled={i === 0}>Subir<span className="sr-only"> {c.rotulo}</span></button>
                  <button type="button" className="underline" onClick={() => mover(i, 1)} disabled={i === campos.length - 1}>Descer<span className="sr-only"> {c.rotulo}</span></button>
                  <button type="button" className="text-erro underline" onClick={() => remover(c.id)}>Excluir<span className="sr-only"> {c.rotulo}</span></button>
                </div>
                {aberto === c.id && propriedades(c, i)}
              </li>
            ))}
            {campos.length === 0 && <li className="text-texto-suave">Nenhum campo ainda. Escolha o tipo abaixo e inclua.</li>}
          </ol>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="ed-novo-tipo" className="block font-semibold">Tipo do novo campo</label>
              <select id="ed-novo-tipo" className={ENTRADA} value={novoTipo} onChange={(e) => setNovoTipo(e.target.value as TipoCampo)}>
                {Object.entries(TIPOS_CAMPO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </div>
            <button type="button" className="botao-secundario" onClick={incluir}>Incluir campo</button>
          </div>
        </section>
      ) : (
        <section id="painel-previa" role="tabpanel" aria-labelledby="aba-previa" className="max-w-3xl">
          <div className="mb-4 max-w-xs">
            <label htmlFor="ed-publico" className="block font-semibold">Ver como</label>
            <select id="ed-publico" className={ENTRADA} value={publico} onChange={(e) => { setPublico(e.target.value as Publico); setTestado(""); }}>
              <option value="externo">Cidadão na Central</option>
              <option value="interno">Servidor no painel</option>
            </select>
          </div>
          <form className="space-y-4 rounded border border-borda p-4" onSubmit={(e) => { e.preventDefault(); setTestado("Tudo certo: o formulário seria aceito."); }}>
            <PreencherFormulario key={`${publico}-${JSON.stringify(campos)}`} campos={campos} publico={publico} prefixo="previa"
              contexto={{ nome: "Maria da Silva (exemplo)", documento: "11144477735", email: "maria@exemplo.com.br", hoje: new Date().toISOString().slice(0, 10) }} />
            <button type="submit" className="botao-primario">Testar envio</button>
            <p role="status" className="font-semibold text-sucesso">{testado}</p>
          </form>
        </section>
      )}

      <div className="sticky bottom-0 flex flex-wrap items-center gap-4 border-t border-borda bg-fundo py-3">
        <button type="button" className="botao-primario" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar formulário"}</button>
        <div role="status" aria-live="polite">
          {aviso.ok && <p className="font-semibold text-sucesso">{aviso.ok}</p>}
          {aviso.erro && <p className="font-semibold text-erro">{aviso.erro}</p>}
          {!!aviso.problemas?.length && <ul className="list-disc pl-5 text-erro">{aviso.problemas.map((p) => <li key={p}>{p}</li>)}</ul>}
        </div>
      </div>
    </div>
  );
}
