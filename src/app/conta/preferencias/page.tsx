import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { PaginaSimples } from "@/components/PaginaSimples";
import { exigirUsuario } from "@/lib/dal";
import { formatarCpf } from "@/lib/dados-pessoais";
import { createClient } from "@/lib/supabase/server";
import { salvarPreferencias } from "./actions";

export const metadata: Metadata = { title: "Preferências da conta" };

const MOTIVOS = ["Férias", "Licença-maternidade", "Licença-paternidade", "Licença médica", "Licença capacitação", "Outro afastamento"];

export default async function Preferencias() {
  const usuario = await exigirUsuario("/conta/preferencias");
  const supabase = await createClient();
  const { data: u } = await supabase.from("usuarios")
    .select("nome, email, cpf, telefone, afastado_de, afastado_ate, afastamento_motivo, notificar_novo_documento, notificar_tramitacao")
    .eq("id", usuario.id).single();

  return (
    <PaginaSimples titulo="Preferências da conta">
      <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
        <dt className="font-semibold">Nome</dt><dd>{u?.nome || "—"}</dd>
        <dt className="font-semibold">CPF</dt><dd>{u?.cpf ? formatarCpf(u.cpf) : "Não informado"}</dd>
        <dt className="font-semibold">E-mail</dt><dd>{u?.email}</dd>
      </dl>
      <p className="mt-2 text-sm text-texto-suave">
        Nome e CPF identificam você nas assinaturas e no histórico. Para corrigir, peça ao administrador do órgão (a retificação fica registrada).
      </p>

      <Formulario acao={salvarPreferencias} botao="Salvar preferências" className="mt-6 space-y-6">
        <Campo id="telefone" rotulo="Telefone" type="tel" defaultValue={u?.telefone ?? ""} />
        <fieldset className="rounded border border-borda p-4">
          <legend className="px-1 font-semibold">Afastamento</legend>
          <p className="text-sm text-texto-suave">Durante o período, quem for encaminhar documentos para você vê o aviso de afastamento.</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Campo id="afastado_de" rotulo="De" type="date" defaultValue={u?.afastado_de ?? ""} />
            <Campo id="afastado_ate" rotulo="Até" type="date" defaultValue={u?.afastado_ate ?? ""} />
            <CampoSelecao id="afastamento_motivo" rotulo="Motivo" vazio="Escolha" defaultValue={u?.afastamento_motivo ?? ""}
              opcoes={MOTIVOS.map((m) => ({ valor: m, rotulo: m }))} />
          </div>
        </fieldset>
        <fieldset className="rounded border border-borda p-4">
          <legend className="px-1 font-semibold">Avisar por e-mail quando</legend>
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" name="notificar_novo_documento" defaultChecked={u?.notificar_novo_documento ?? true} />
            Eu ou meu setor recebermos um novo documento
          </label>
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" name="notificar_tramitacao" defaultChecked={u?.notificar_tramitacao ?? true} />
            Houver tramitação em documento que criei ou sob minha responsabilidade
          </label>
        </fieldset>
      </Formulario>
      <p className="mt-6"><Link href="/painel">Voltar ao painel</Link></p>
    </PaginaSimples>
  );
}
