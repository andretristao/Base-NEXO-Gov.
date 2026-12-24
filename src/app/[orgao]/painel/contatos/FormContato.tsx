import { Campo, CampoSelecao, CampoTexto, Formulario } from "@/components/Formulario";
import { EnderecoCep } from "@/components/EnderecoCep";
import { rotuloTipoContato, type CampoContato, type Contato } from "@/lib/contatos";
import { salvarContato } from "./actions";

export function FormContato({ slug, contato, campos, podeEditar }: {
  slug: string; contato: Contato | null; campos: CampoContato[]; podeEditar: boolean;
}) {
  if (!podeEditar && contato) {
    return <p className="mt-3 text-texto-suave">Seu perfil só consulta contatos.</p>;
  }
  return (
    <Formulario acao={salvarContato} botao={contato ? "Salvar contato" : "Cadastrar contato"} className="mt-4 max-w-3xl space-y-4">
      <input type="hidden" name="orgao" value={slug} />
      {contato && <input type="hidden" name="id" value={contato.id} />}
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <CampoSelecao id="tipo" rotulo="Tipo" defaultValue={contato?.tipo ?? "pj"}
          opcoes={Object.entries(rotuloTipoContato).map(([valor, rotulo]) => ({ valor, rotulo }))} />
        <Campo id="nome" rotulo="Nome ou razão social" defaultValue={contato?.nome ?? ""} required minLength={2} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Campo id="documento" rotulo="CPF ou CNPJ" inputMode="numeric" defaultValue={contato?.documento ?? ""} ajuda="Só números; conferido pelo dígito." />
        <Campo id="email" rotulo="E-mail" type="email" defaultValue={contato?.email ?? ""} />
        <Campo id="telefone" rotulo="Telefone" type="tel" defaultValue={contato?.telefone ?? ""} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="organizacao" rotulo="Organização ou vínculo" defaultValue={contato?.organizacao ?? ""} />
        <Campo id="cargo" rotulo="Cargo ou função" defaultValue={contato?.cargo ?? ""} />
      </div>
      <fieldset className="rounded border border-borda p-4">
        <legend className="px-1 font-semibold">Endereço</legend>
        <EnderecoCep inicial={contato ?? undefined} />
      </fieldset>
      {campos.length > 0 && (
        <fieldset className="grid gap-4 rounded border border-borda p-4 sm:grid-cols-2">
          <legend className="px-1 font-semibold">Campos adicionais</legend>
          {campos.map((c) => (
            <Campo key={c.id} id={`extra_${c.chave}`} rotulo={`${c.rotulo}${c.obrigatorio ? "" : " (opcional)"}`} required={c.obrigatorio}
              type={c.tipo === "data" ? "date" : "text"} inputMode={c.tipo === "numero" ? "decimal" : undefined}
              defaultValue={contato?.extras?.[c.chave] ?? ""} />
          ))}
        </fieldset>
      )}
      <CampoTexto id="observacao" rotulo="Observação" rows={3} defaultValue={contato?.observacao ?? ""} />
      {contato && (
        <CampoSelecao id="ativo" rotulo="Situação" defaultValue={contato.ativo ? "sim" : "nao"}
          opcoes={[{ valor: "sim", rotulo: "Ativo (aparece nas listas de envio)" }, { valor: "nao", rotulo: "Inativo" }]} />
      )}
    </Formulario>
  );
}
