"use client";

import { useState } from "react";

type Endereco = { cep?: string | null; logradouro?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null; municipio?: string | null; uf?: string | null };

// Endereço com preenchimento assistido pelo CEP (ViaCEP); todos os campos continuam editáveis.
export function EnderecoCep({ inicial }: { inicial?: Endereco }) {
  const [valores, setValores] = useState<Endereco>(inicial ?? {});
  const [aviso, setAviso] = useState("");
  const campo = "mt-1 w-full rounded border border-borda bg-fundo px-3 py-2";
  const alterar = (k: keyof Endereco) => (e: React.ChangeEvent<HTMLInputElement>) => setValores((v) => ({ ...v, [k]: e.target.value }));

  async function buscar() {
    const cep = (valores.cep ?? "").replace(/\D/g, "");
    if (cep.length !== 8) return;
    setAviso("Buscando o endereço…");
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = (await r.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
      if (d.erro) { setAviso("CEP não encontrado. Preencha o endereço."); return; }
      setValores((v) => ({ ...v, logradouro: d.logradouro || v.logradouro, bairro: d.bairro || v.bairro, municipio: d.localidade || v.municipio, uf: d.uf || v.uf }));
      setAviso("Endereço preenchido pelo CEP. Confira e corrija se precisar.");
    } catch {
      setAviso("Não foi possível consultar o CEP. Preencha o endereço.");
    }
  }

  return (
    <fieldset className="grid gap-4 sm:grid-cols-6">
      <legend className="mb-2 font-semibold">Endereço</legend>
      <div className="sm:col-span-2">
        <label htmlFor="cep" className="block font-semibold">CEP</label>
        <input id="cep" name="cep" inputMode="numeric" autoComplete="postal-code" className={campo}
          value={valores.cep ?? ""} onChange={alterar("cep")} onBlur={buscar} aria-describedby="cep-aviso" />
      </div>
      <p id="cep-aviso" role="status" className="self-end text-sm text-texto-suave sm:col-span-4">{aviso}</p>
      <div className="sm:col-span-4">
        <label htmlFor="logradouro" className="block font-semibold">Logradouro</label>
        <input id="logradouro" name="logradouro" autoComplete="address-line1" className={campo} value={valores.logradouro ?? ""} onChange={alterar("logradouro")} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="numero" className="block font-semibold">Número</label>
        <input id="numero" name="numero" className={campo} value={valores.numero ?? ""} onChange={alterar("numero")} />
      </div>
      <div className="sm:col-span-3">
        <label htmlFor="complemento" className="block font-semibold">Complemento</label>
        <input id="complemento" name="complemento" autoComplete="address-line2" className={campo} value={valores.complemento ?? ""} onChange={alterar("complemento")} />
      </div>
      <div className="sm:col-span-3">
        <label htmlFor="bairro" className="block font-semibold">Bairro</label>
        <input id="bairro" name="bairro" className={campo} value={valores.bairro ?? ""} onChange={alterar("bairro")} />
      </div>
      <div className="sm:col-span-4">
        <label htmlFor="municipio" className="block font-semibold">Município</label>
        <input id="municipio" name="municipio" autoComplete="address-level2" className={campo} value={valores.municipio ?? ""} onChange={alterar("municipio")} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="uf" className="block font-semibold">UF</label>
        <input id="uf" name="uf" maxLength={2} autoComplete="address-level1" className={campo} value={valores.uf ?? ""} onChange={alterar("uf")} />
      </div>
    </fieldset>
  );
}
