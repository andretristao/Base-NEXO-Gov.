"use client";

import { useEffect, useRef, useState } from "react";

// Campo de arquivos que deixa organizar a ordem antes do envio (req. 108): a ordem da lista é a
// ordem em que os arquivos vão para o servidor e ficam no processo.
export function ArquivosOrdenaveis({ id, nome = "arquivo", rotulo, ajuda, accept, required }: {
  id: string; nome?: string; rotulo: string; ajuda?: string; accept?: string; required?: boolean;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [aviso, setAviso] = useState("");

  // o formulário limpa os campos depois de enviar: a lista acompanha
  useEffect(() => {
    const form = entrada.current?.form;
    const limpar = () => { setArquivos([]); setAviso(""); };
    form?.addEventListener("reset", limpar);
    return () => form?.removeEventListener("reset", limpar);
  }, []);

  function aplicar(lista: File[], mensagem: string) {
    const dt = new DataTransfer();
    for (const f of lista) dt.items.add(f);
    if (entrada.current) entrada.current.files = dt.files;
    setArquivos(lista);
    setAviso(mensagem);
  }

  function mover(i: number, delta: number) {
    const j = i + delta;
    if (j < 0 || j >= arquivos.length) return;
    const lista = [...arquivos];
    [lista[i], lista[j]] = [lista[j], lista[i]];
    aplicar(lista, `${lista[j].name} agora é o ${j + 1}º.`);
  }

  return (
    <div>
      <label htmlFor={id} className="block font-semibold">{rotulo}</label>
      {ajuda && <p id={`${id}-ajuda`} className="text-sm text-texto-suave">{ajuda}</p>}
      <input ref={entrada} id={id} name={nome} type="file" multiple accept={accept} required={required}
        aria-describedby={ajuda ? `${id}-ajuda` : undefined}
        className="mt-1 w-full rounded border border-borda bg-fundo px-3 py-2"
        onChange={(e) => aplicar(Array.from(e.target.files ?? []), "")} />
      {arquivos.length > 1 && (
        <ol className="mt-2 space-y-1" aria-label="Ordem dos arquivos">
          {arquivos.map((f, i) => (
            <li key={`${f.name}-${f.size}-${f.lastModified}`} className="flex flex-wrap items-center gap-2 rounded bg-fundo-suave px-2 py-1">
              <span className="flex-1">{i + 1}. {f.name}</span>
              <button type="button" className="underline disabled:no-underline disabled:opacity-60" disabled={i === 0} onClick={() => mover(i, -1)}>
                Subir<span className="sr-only"> {f.name}</span>
              </button>
              <button type="button" className="underline disabled:no-underline disabled:opacity-60" disabled={i === arquivos.length - 1} onClick={() => mover(i, 1)}>
                Descer<span className="sr-only"> {f.name}</span>
              </button>
              <button type="button" className="text-erro underline" onClick={() => aplicar(arquivos.filter((_, k) => k !== i), `${f.name} retirado.`)}>
                Retirar<span className="sr-only"> {f.name}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="sr-only" role="status" aria-live="polite">{aviso}</p>
    </div>
  );
}
