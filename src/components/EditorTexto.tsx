"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TextStyleKit } from "@tiptap/extension-text-style";
import TextAlign from "@tiptap/extension-text-align";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";

const LIMITE_IMAGEM = 1024 * 1024;
const TAMANHOS = ["12px", "14px", "16px", "18px", "20px", "24px", "32px"];

// Converte texto simples antigo em parágrafos para o editor.
function paraHtml(texto: string) {
  if (!texto) return "";
  if (/<(p|h[1-6]|ul|ol|table|div|br)[\s>/]/i.test(texto)) return texto;
  const escapar = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return texto.split(/\n{2,}/).map((p) => `<p>${escapar(p).replace(/\n/g, "<br>")}</p>`).join("");
}

function Botao({ rotulo, ativo, onClick, children, desabilitado }: {
  rotulo: string; ativo?: boolean; onClick: () => void; children: ReactNode; desabilitado?: boolean;
}) {
  return (
    <button type="button" aria-label={rotulo} title={rotulo} aria-pressed={ativo === undefined ? undefined : ativo}
      disabled={desabilitado} onClick={onClick} onMouseDown={(e) => e.preventDefault()}
      className={`min-w-9 rounded border px-2 py-1 text-sm font-semibold disabled:opacity-40 ${ativo ? "border-primaria bg-primaria text-[var(--texto-botao)]" : "border-borda bg-fundo"}`}>
      {children}
    </button>
  );
}

function Barra({ editor, telaCheia, alternarTelaCheia }: { editor: Editor; telaCheia: boolean; alternarTelaCheia: () => void }) {
  const id = useId();
  const [link, setLink] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const arquivo = useRef<HTMLInputElement>(null);
  const docx = useRef<HTMLInputElement>(null);
  const estado = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      negrito: e.isActive("bold"), italico: e.isActive("italic"), sublinhado: e.isActive("underline"), riscado: e.isActive("strike"),
      h2: e.isActive("heading", { level: 2 }), h3: e.isActive("heading", { level: 3 }),
      lista: e.isActive("bulletList"), numerada: e.isActive("orderedList"), citacao: e.isActive("blockquote"),
      esquerda: e.isActive({ textAlign: "left" }), centro: e.isActive({ textAlign: "center" }),
      direita: e.isActive({ textAlign: "right" }), justificado: e.isActive({ textAlign: "justify" }),
      tabela: e.isActive("table"), link: e.isActive("link"),
      tamanho: (e.getAttributes("textStyle").fontSize as string | undefined) ?? "",
      cor: (e.getAttributes("textStyle").color as string | undefined) ?? "#1b1b1b",
      desfazer: e.can().undo(), refazer: e.can().redo(),
    }),
  });
  const c = () => editor.chain().focus();

  function inserirImagem(f: File | undefined) {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setAviso("Escolha um arquivo de imagem.");
    if (f.size > LIMITE_IMAGEM) return setAviso("A imagem passa de 1 MB. Reduza antes de inserir.");
    const leitor = new FileReader();
    leitor.onload = () => {
      c().setImage({ src: String(leitor.result), alt: f.name.replace(/\.[^.]+$/, "") }).run();
      setAviso(`Imagem ${f.name} inserida.`);
    };
    leitor.readAsDataURL(f);
  }

  // Aproveita modelos institucionais em Word: converte o .docx em HTML no navegador.
  async function importarDocx(f: File | undefined) {
    if (!f) return;
    if (!/\.docx$/i.test(f.name)) return setAviso("Escolha um arquivo .docx.");
    if (f.size > 10 * 1024 * 1024) return setAviso("O arquivo passa de 10 MB.");
    setAviso(`Importando ${f.name}…`);
    try {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() });
      if (editor.isEmpty) editor.chain().focus().setContent(value).run();
      else c().insertContent(value).run();
      setAviso(`${f.name} importado. Confira a formatação.`);
    } catch {
      setAviso("Não foi possível ler este .docx.");
    }
  }

  function aplicarLink() {
    const url = (link ?? "").trim();
    if (!url) c().extendMarkRange("link").unsetLink().run();
    else c().extendMarkRange("link").setLink({ href: /^(https?:|mailto:)/i.test(url) ? url : `https://${url}` }).run();
    setLink(null);
  }

  return (
    <div className="sticky top-0 z-10 border-b border-borda bg-fundo-suave p-2">
      <div role="toolbar" aria-label="Formatação do texto" className="flex flex-wrap items-center gap-1">
        <Botao rotulo="Desfazer" onClick={() => c().undo().run()} desabilitado={!estado.desfazer}>↶</Botao>
        <Botao rotulo="Refazer" onClick={() => c().redo().run()} desabilitado={!estado.refazer}>↷</Botao>
        <span className="mx-1 h-6 w-px bg-borda" aria-hidden />
        <Botao rotulo="Negrito" ativo={estado.negrito} onClick={() => c().toggleBold().run()}><b>N</b></Botao>
        <Botao rotulo="Itálico" ativo={estado.italico} onClick={() => c().toggleItalic().run()}><i>I</i></Botao>
        <Botao rotulo="Sublinhado" ativo={estado.sublinhado} onClick={() => c().toggleUnderline().run()}><u>S</u></Botao>
        <Botao rotulo="Tachado" ativo={estado.riscado} onClick={() => c().toggleStrike().run()}><s>T</s></Botao>
        <label htmlFor={`${id}-tamanho`} className="sr-only">Tamanho da fonte</label>
        <select id={`${id}-tamanho`} value={estado.tamanho} title="Tamanho da fonte"
          onChange={(e) => (e.target.value ? c().setFontSize(e.target.value).run() : c().unsetFontSize().run())}
          className="rounded border border-borda bg-fundo px-1 py-1 text-sm">
          <option value="">Tamanho</option>
          {TAMANHOS.map((t) => <option key={t} value={t}>{t.replace("px", "")}</option>)}
        </select>
        <label className="flex items-center gap-1 rounded border border-borda bg-fundo px-1 py-0.5 text-sm" title="Cor do texto">
          <span className="sr-only">Cor do texto</span>
          <span aria-hidden>A</span>
          <input type="color" value={estado.cor} onChange={(e) => c().setColor(e.target.value).run()} className="h-6 w-7 cursor-pointer border-0 bg-transparent p-0" />
        </label>
        <span className="mx-1 h-6 w-px bg-borda" aria-hidden />
        <Botao rotulo="Título" ativo={estado.h2} onClick={() => c().toggleHeading({ level: 2 }).run()}>T1</Botao>
        <Botao rotulo="Subtítulo" ativo={estado.h3} onClick={() => c().toggleHeading({ level: 3 }).run()}>T2</Botao>
        <Botao rotulo="Lista com marcadores" ativo={estado.lista} onClick={() => c().toggleBulletList().run()}>• Lista</Botao>
        <Botao rotulo="Lista numerada" ativo={estado.numerada} onClick={() => c().toggleOrderedList().run()}>1. Lista</Botao>
        <Botao rotulo="Citação" ativo={estado.citacao} onClick={() => c().toggleBlockquote().run()}>❝</Botao>
        <span className="mx-1 h-6 w-px bg-borda" aria-hidden />
        <Botao rotulo="Alinhar à esquerda" ativo={estado.esquerda} onClick={() => c().setTextAlign("left").run()}>⟸</Botao>
        <Botao rotulo="Centralizar" ativo={estado.centro} onClick={() => c().setTextAlign("center").run()}>≡</Botao>
        <Botao rotulo="Alinhar à direita" ativo={estado.direita} onClick={() => c().setTextAlign("right").run()}>⟹</Botao>
        <Botao rotulo="Justificar" ativo={estado.justificado} onClick={() => c().setTextAlign("justify").run()}>☰</Botao>
        <span className="mx-1 h-6 w-px bg-borda" aria-hidden />
        <Botao rotulo="Link" ativo={estado.link} onClick={() => setLink(editor.getAttributes("link").href ?? "")}>Link</Botao>
        <Botao rotulo="Inserir imagem" onClick={() => arquivo.current?.click()}>Imagem</Botao>
        <input ref={arquivo} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => { inserirImagem(e.target.files?.[0]); e.target.value = ""; }} />
        <Botao rotulo="Importar arquivo do Word (.docx)" onClick={() => docx.current?.click()}>Importar DOCX</Botao>
        <input ref={docx} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => { void importarDocx(e.target.files?.[0]); e.target.value = ""; }} />
        <Botao rotulo="Inserir tabela 3 por 3" onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>Tabela</Botao>
        {estado.tabela && (
          <>
            <Botao rotulo="Adicionar linha abaixo" onClick={() => c().addRowAfter().run()}>+ Linha</Botao>
            <Botao rotulo="Adicionar coluna à direita" onClick={() => c().addColumnAfter().run()}>+ Coluna</Botao>
            <Botao rotulo="Excluir linha" onClick={() => c().deleteRow().run()}>− Linha</Botao>
            <Botao rotulo="Excluir coluna" onClick={() => c().deleteColumn().run()}>− Coluna</Botao>
            <Botao rotulo="Excluir tabela" onClick={() => c().deleteTable().run()}>× Tabela</Botao>
          </>
        )}
        <span className="mx-1 h-6 w-px bg-borda" aria-hidden />
        <Botao rotulo={telaCheia ? "Sair da tela cheia" : "Tela cheia"} ativo={telaCheia} onClick={alternarTelaCheia}>
          {telaCheia ? "Sair da tela cheia" : "Tela cheia"}
        </Botao>
      </div>
      {link !== null && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={`${id}-link`} className="block text-sm font-semibold">Endereço do link (vazio remove)</label>
            <input id={`${id}-link`} type="url" value={link} onChange={(e) => setLink(e.target.value)} autoFocus
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); aplicarLink(); } if (e.key === "Escape") setLink(null); }}
              className="mt-1 w-72 rounded border border-borda bg-fundo px-2 py-1" placeholder="https://" />
          </div>
          <button type="button" onClick={aplicarLink} className="rounded border border-borda px-3 py-1 font-semibold">Aplicar</button>
          <button type="button" onClick={() => setLink(null)} className="underline">Cancelar</button>
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only">{aviso}</p>
    </div>
  );
}

// Editor de texto do documento. Grava o HTML num campo oculto com o nome informado e avisa o
// formulário a cada alteração (evento "input"), para o salvamento automático.
export function EditorTexto({ nome, rotulo, ajuda, valorInicial }: {
  nome: string; rotulo: string; ajuda?: string; valorInicial?: string;
}) {
  const id = useId();
  const oculto = useRef<HTMLInputElement>(null);
  const [telaCheia, setTelaCheia] = useState(false);
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false, autolink: true } }),
      TextStyleKit,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { resizable: false } }),
      Image.configure({ allowBase64: true }),
    ],
    content: paraHtml(valorInicial ?? ""),
    editorProps: {
      attributes: {
        id: `${id}-area`,
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": `${id}-rotulo`,
        ...(ajuda ? { "aria-describedby": `${id}-ajuda` } : {}),
        spellcheck: "true",
        lang: "pt-BR",
        class: "conteudo-rico tiptap",
      },
    },
    onUpdate: ({ editor: e }) => {
      if (!oculto.current) return;
      oculto.current.value = e.isEmpty ? "" : e.getHTML();
      oculto.current.dispatchEvent(new Event("input", { bubbles: true }));
    },
  });

  useEffect(() => {
    if (!telaCheia) return;
    const sair = (e: KeyboardEvent) => { if (e.key === "Escape") setTelaCheia(false); };
    window.addEventListener("keydown", sair);
    return () => window.removeEventListener("keydown", sair);
  }, [telaCheia]);

  return (
    <div>
      <p id={`${id}-rotulo`} className="font-semibold">{rotulo}</p>
      {ajuda && <p id={`${id}-ajuda`} className="text-sm text-texto-suave">{ajuda}</p>}
      <input ref={oculto} type="hidden" name={nome} defaultValue={valorInicial ? paraHtml(valorInicial) : ""} />
      <div className={`editor-rico mt-1 rounded border border-borda bg-fundo ${telaCheia ? "tela-cheia" : ""}`}>
        {editor ? (
          <>
            <Barra editor={editor} telaCheia={telaCheia} alternarTelaCheia={() => setTelaCheia((v) => !v)} />
            <EditorContent editor={editor} />
          </>
        ) : (
          <p className="p-3 text-texto-suave">Carregando o editor…</p>
        )}
      </div>
    </div>
  );
}
