import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores, formatarData, formatarDataHora } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { rotuloPapel, type Papel } from "@/lib/tipos";
import { adicionarUsuario, alterarMembro } from "./actions";

export const metadata: Metadata = { title: "Usuários e perfis" };

const PAPEIS = (Object.entries(rotuloPapel) as [Papel, string][]).map(([valor, rotulo]) => ({ valor, rotulo }));

type Membro = {
  usuario_id: string; nome: string; email: string; papel: Papel; ativo: boolean;
  setor_id: string | null; cargo: string | null; criado_em: string; ultimo_acesso: string | null;
};

export default async function Usuarios({ params }: PageProps<"/[orgao]/painel/usuarios">) {
  const { orgao: slug } = await params;
  const { orgao, usuario } = await exigirAcessoOrgao(slug, ["administrador"]);
  const supabase = await createClient();
  const [{ data }, config] = await Promise.all([
    supabase.rpc("usuarios_do_orgao", { p_orgao: orgao.id }),
    carregarConfiguracao(orgao.id),
  ]);
  const membros = (data ?? []) as Membro[];
  const ativos = membros.filter((m) => m.ativo).length;
  const opcoesSetor = arvoreSetores(config.setores.filter((s) => s.ativo))
    .map((s) => ({ valor: s.id, rotulo: `${"— ".repeat(s.nivel)}${s.nome} (${s.sigla})` }));

  return (
    <>
      <h1 className="text-2xl font-bold">Usuários e perfis</h1>
      <p className="mt-1 text-texto-suave">
        {ativos} usuário(s) ativo(s){orgao.limite_usuarios ? ` de ${orgao.limite_usuarios} contratados` : ""}.
        Usuário desativado não entra no painel, mas o histórico dele continua nos documentos.
      </p>
      <p className="mt-1 text-sm text-texto-suave">
        Perfis: Administrador (tudo, inclusive usuários e configuração) · Gestor (conclui e publica documentos, gere modelos) ·
        Editor (cria e tramita) · Consulta (só leitura).
      </p>

      <ul className="mt-6 space-y-3">
        {membros.map((m) => (
          <li key={m.usuario_id} className={`rounded border p-4 ${m.ativo ? "border-borda" : "border-dashed border-borda bg-fundo-suave"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <strong>{m.nome || m.email}</strong> <span className="text-texto-suave">{m.email}</span>
                {!m.ativo && <span className="ml-2 rounded border border-erro px-1.5 text-sm text-erro">Desativado</span>}
              </p>
              <p className="text-sm text-texto-suave">
                Cadastro em {formatarData(m.criado_em)} · Último acesso: {m.ultimo_acesso ? formatarDataHora(m.ultimo_acesso) : "nunca"}
              </p>
            </div>
            <Formulario acao={alterarMembro} botao={<>Salvar<span className="sr-only"> {m.email}</span></>}
              className="mt-3 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_12rem_auto]">
              <input type="hidden" name="orgao" value={slug} />
              <input type="hidden" name="usuario" value={m.usuario_id} />
              <CampoSelecao id={`setor-${m.usuario_id}`} name="setor_id" rotulo="Setor (lotação)" vazio="Sem lotação"
                opcoes={opcoesSetor} defaultValue={m.setor_id ?? ""} />
              <Campo id={`cargo-${m.usuario_id}`} name="cargo" rotulo="Cargo" defaultValue={m.cargo ?? ""} />
              <CampoSelecao id={`papel-${m.usuario_id}`} name="papel" rotulo="Perfil" opcoes={PAPEIS} defaultValue={m.papel} />
            </Formulario>
            {m.usuario_id !== usuario.id && (
              <div className="mt-2 flex flex-wrap gap-6">
                <Formulario acao={alterarMembro} classeBotao="underline" className="flex items-center gap-2"
                  botao={<>{m.ativo ? "Desativar" : "Reativar"}<span className="sr-only"> {m.email}</span></>}>
                  <input type="hidden" name="orgao" value={slug} />
                  <input type="hidden" name="usuario" value={m.usuario_id} />
                  <input type="hidden" name="acao" value={m.ativo ? "desativar" : "ativar"} />
                </Formulario>
                <Formulario acao={alterarMembro} classeBotao="text-erro underline" className="flex items-center gap-2"
                  botao={<>Remover do órgão<span className="sr-only"> {m.email}</span></>}>
                  <input type="hidden" name="orgao" value={slug} />
                  <input type="hidden" name="usuario" value={m.usuario_id} />
                  <input type="hidden" name="acao" value="remover" />
                </Formulario>
              </div>
            )}
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">Adicionar usuário</h2>
      <p className="text-sm text-texto-suave">Se a pessoa ainda não tiver conta, ela recebe um convite por e-mail.</p>
      <Formulario acao={adicionarUsuario} botao="Adicionar" className="mt-4 grid max-w-3xl gap-4 sm:grid-cols-2">
        <input type="hidden" name="orgao" value={slug} />
        <Campo id="nome" rotulo="Nome" />
        <Campo id="email" rotulo="E-mail" type="email" required />
        <CampoSelecao id="setor_id" rotulo="Setor (lotação)" vazio="Sem lotação" opcoes={opcoesSetor} />
        <Campo id="cargo" rotulo="Cargo" />
        <CampoSelecao id="papel" rotulo="Perfil" opcoes={PAPEIS} defaultValue="editor" />
      </Formulario>
    </>
  );
}
