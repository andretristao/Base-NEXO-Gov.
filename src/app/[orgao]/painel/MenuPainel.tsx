"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Icone, type NomeIcone } from "@/components/Icone";

export type ItemMenu = { href: string; rotulo: string; icone: NomeIcone; contador?: number; contadorRotulo?: string };
export type GrupoMenu = { titulo?: string; itens: ItemMenu[] };

// Menu lateral da área restrita, no estilo do wp-admin. Marca a página atual
// pelo item de caminho mais longo que casa com o endereço.
export function MenuPainel({ grupos }: { grupos: GrupoMenu[] }) {
  const caminho = usePathname();
  const todos = grupos.flatMap((g) => g.itens);
  const atual = todos
    .filter((i) => caminho === i.href || caminho.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  // No celular o menu fica recolhido atrás de um botão (req. 002); fecha ao escolher uma página.
  const [aberto, setAberto] = useState(false);
  const [caminhoAberto, setCaminhoAberto] = useState(caminho);
  if (caminhoAberto !== caminho) { setCaminhoAberto(caminho); setAberto(false); }
  const rotuloAtual = todos.find((i) => i.href === atual)?.rotulo;

  return (
    <>
    <button type="button" aria-expanded={aberto} aria-controls="menu-itens" onClick={() => setAberto((a) => !a)}
      className="flex w-full items-center gap-3 px-4 py-3 text-left font-semibold md:hidden">
      <Icone nome="menu" />
      <span>Menu{rotuloAtual ? <span className="font-normal text-white/80"> · {rotuloAtual}</span> : null}</span>
    </button>
    <div id="menu-itens" className={`${aberto ? "block" : "hidden"} space-y-4 border-t border-white/20 pb-3 pt-2 md:block md:border-t-0 md:py-3`}>
      {grupos.map((grupo, n) => (
        <div key={grupo.titulo ?? n}>
          {grupo.titulo && (
            <p className="px-4 pb-1 text-xs font-semibold uppercase tracking-wide text-white/80">{grupo.titulo}</p>
          )}
          <ul>
            {grupo.itens.map((i) => {
              const ativo = i.href === atual;
              return (
                <li key={i.href}>
                  <Link
                    href={i.href}
                    aria-current={ativo ? "page" : undefined}
                    className={`flex items-center gap-3 border-l-4 px-4 py-3 no-underline md:py-2 hover:bg-white/10 hover:underline ${
                      ativo ? "faixa-orgao border-white bg-orgao font-semibold" : "border-transparent"
                    }`}
                  >
                    <Icone nome={i.icone} />
                    {i.rotulo}
                    {!!i.contador && (
                      <span className="ml-auto rounded-full bg-white px-2 text-xs font-bold leading-5 text-[#1d2327]">
                        {i.contador > 99 ? "99+" : i.contador}
                        <span className="sr-only"> {i.contadorRotulo ?? "pendentes"}</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
    </>
  );
}
