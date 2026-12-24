import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { formatarDia, ROTULO_PAPEL_EXTERNO, type MinhaRepresentacao } from "@/lib/central";
import { carregarUsuarioCentral } from "@/lib/central-dados";
import { exigirOrgao } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { autorizarRepresentante, revogarRepresentante } from "../actions";

export const metadata: Metadata = { title: "Procuradores e interessados" };

// Autorizações dadas e recebidas na Central (req. 131).
export default async function Procuradores({ params }: PageProps<"/[orgao]/central/procuradores">) {
  const { orgao: slug } = await params;
  const orgao = await exigirOrgao(slug);
  const aqui = `/${slug}/central/procuradores`;
  const { usuario, perfil } = await carregarUsuarioCentral(orgao.id);
  if (!usuario) redirect(`/${slug}/central/entrar?proximo=${encodeURIComponent(aqui)}`);
  if (!perfil) redirect(`/${slug}/central/cadastro?proximo=${encodeURIComponent(aqui)}`);

  const supabase = await createClient();
  const { data } = await supabase.rpc("central_minhas_representacoes", { p_orgao: orgao.id });
  const lista = (data ?? []) as MinhaRepresentacao[];
  const concedidas = lista.filter((r) => r.sentido === "concedida");
  const recebidas = lista.filter((r) => r.sentido === "recebida");

  const Linha = ({ r }: { r: MinhaRepresentacao }) => (
    <li className="flex flex-wrap items-center gap-3 rounded border border-borda p-3">
      <span className="flex-1">
        <strong>{r.nome}</strong> · {ROTULO_PAPEL_EXTERNO[r.papel]} · {r.protocolo
          ? <>protocolo <Link href={`/${slug}/central/protocolos/${r.documento_id}`}>{r.protocolo}</Link></>
          : "todos os protocolos"}
        {r.valido_ate ? ` · até ${formatarDia(r.valido_ate)}` : ""}
        {r.origem === "atendente" ? " · registrada pelo atendimento" : ""}
        {r.poderes && <span className="block text-sm text-texto-suave">Poderes: {r.poderes}</span>}
      </span>
      <Formulario acao={revogarRepresentante} classeBotao="text-erro underline" className=""
        botao={<>{r.sentido === "concedida" ? "Revogar" : "Renunciar"}<span className="sr-only"> {r.nome}</span></>}>
        <input type="hidden" name="orgao" value={slug} />
        <input type="hidden" name="representacao" value={r.id} />
      </Formulario>
    </li>
  );

  return (
    <>
      <nav aria-label="Você está em" className="text-sm"><Link href={`/${slug}/central`}>Central de Atendimento</Link></nav>
      <h1 className="mt-2 text-2xl font-bold">Procuradores e interessados</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        O procurador acompanha, envia mensagens e anexos nos seus protocolos. O interessado só acompanha o andamento.
        Procuração com firma ou representação de empresa também pode ser registrada no atendimento presencial.
      </p>

      <section aria-labelledby="t-concedidas" className="mt-6 max-w-3xl">
        <h2 id="t-concedidas" className="text-lg font-semibold">Quem eu autorizei</h2>
        {concedidas.length ? <ul className="mt-2 space-y-2">{concedidas.map((r) => <Linha key={r.id} r={r} />)}</ul>
          : <p className="mt-1 text-texto-suave">Nenhuma autorização ativa.</p>}

        <h3 className="mt-5 font-semibold">Autorizar para todos os meus protocolos</h3>
        <Formulario acao={autorizarRepresentante} botao="Autorizar" className="mt-2 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="orgao" value={slug} />
          <Campo id="representante" rotulo="CPF ou CNPJ" required inputMode="numeric" ajuda="A pessoa precisa ter cadastro na Central." />
          <CampoSelecao id="papel" rotulo="Autorizar como" defaultValue="procurador"
            opcoes={[{ valor: "procurador", rotulo: "Procurador (age por mim)" }, { valor: "interessado", rotulo: "Interessado (só acompanha)" }]} />
          <Campo id="valido_ate" rotulo="Válido até (opcional)" type="date" />
          <Campo id="poderes" rotulo="Poderes (opcional)" />
        </Formulario>
      </section>

      <section aria-labelledby="t-recebidas" className="mt-8 max-w-3xl">
        <h2 id="t-recebidas" className="text-lg font-semibold">Quem me autorizou</h2>
        {recebidas.length ? (
          <>
            <ul className="mt-2 space-y-2">{recebidas.map((r) => <Linha key={r.id} r={r} />)}</ul>
            <p className="mt-2 text-sm"><Link href={`/${slug}/central/protocolos`}>Ver os protocolos que acompanho</Link></p>
          </>
        ) : <p className="mt-1 text-texto-suave">Ninguém autorizou você.</p>}
      </section>
    </>
  );
}
