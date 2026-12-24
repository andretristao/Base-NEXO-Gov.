import type { Metadata } from "next";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { arvoreSetores, formatarData, formatarDataHora } from "@/lib/protocolo";
import { carregarConfiguracao } from "@/lib/protocolo-dados";
import { createClient } from "@/lib/supabase/server";
import { rotuloPapel, type Papel } from "@/lib/tipos";
import { formatarCpf } from "@/lib/dados-pessoais";
import { adicionarUsuario, alterarMembro, retificarIdentidade } from "./actions";

export const metadata: Metadata = { title: "Usuários e perfis" };

const PAPEIS = (Object.entries(rotuloPapel) as [Papel, string][]).map(([valor, rotulo]) => ({ valor, rotulo }));

type Membro = {
  usuario_id: string; nome: string; email: string; papel: Papel; ativo: boolean;
  setor_id: string | null; cargo: string | null; criado_em: string; ultimo_acesso: string | null;
  cpf: string | null; acesso_total: boolean; ver_dados_pessoais: boolean; setores_secundarios: string[];
  afastado_de: string | null; afastado_ate: string | null;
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
        Perfis: Administrador (tudo, inclusive usuários e configuração) · Gestor (conclui e publica documentos, gere modelos;
        alcança os setores subordinados ao seu) · Editor (cria e tramita) · Consulta (só leitura) ·
        Auditoria institucional (lê documentos, históricos e a trilha de auditoria de todos os setores, sem alterar nada).
      </p>
      <p className="mt-1 text-sm text-texto-suave">
        &quot;Vê todos os setores&quot; desmarcado: a pessoa só vê e movimenta documentos dos setores em que atua (principal e secundários).
        Nome e CPF não podem ser alterados pelo próprio usuário; use &quot;Retificar identidade&quot;.
      </p>
      <p className="mt-3"><a href={`/${slug}/painel/usuarios/exportar`} className="font-semibold">Exportar usuários ativos e inativos (CSV)</a></p>

      <ul className="mt-6 space-y-3">
        {membros.map((m) => (
          <li key={m.usuario_id} className={`rounded border p-4 ${m.ativo ? "border-borda" : "border-dashed border-borda bg-fundo-suave"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <strong>{m.nome || m.email}</strong> <span className="text-texto-suave">{m.email}</span>
                {m.cpf && <span className="ml-2 text-sm text-texto-suave">CPF {m.cpf.includes("*") ? m.cpf : formatarCpf(m.cpf)}</span>}
                {m.afastado_ate && m.afastado_ate >= new Date().toISOString().slice(0, 10) && (
                  <span className="ml-2 rounded border border-borda px-1.5 text-sm">Afastado até {formatarData(`${m.afastado_ate}T12:00:00-03:00`)}</span>
                )}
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
              <fieldset className="sm:col-span-2 lg:col-span-4">
                <legend className="font-semibold">Setores secundários</legend>
                <div className="mt-1 grid gap-1 sm:grid-cols-3">
                  {opcoesSetor.map((o) => (
                    <label key={o.valor} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="secundarios" value={o.valor} defaultChecked={m.setores_secundarios.includes(o.valor)} />
                      {o.rotulo}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-6 sm:col-span-2 lg:col-span-4">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="acesso_total" defaultChecked={m.acesso_total} /> Vê todos os setores
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="ver_dados_pessoais" defaultChecked={m.ver_dados_pessoais} /> Vê CPF/CNPJ completos
                </label>
              </div>
            </Formulario>
            <details className="mt-2">
              <summary className="cursor-pointer underline">Retificar identidade<span className="sr-only"> de {m.nome || m.email}</span></summary>
              <Formulario acao={retificarIdentidade} botao="Retificar" className="mt-2 grid max-w-3xl items-end gap-3 sm:grid-cols-3">
                <input type="hidden" name="orgao" value={slug} />
                <input type="hidden" name="usuario" value={m.usuario_id} />
                <Campo id={`nome-${m.usuario_id}`} name="nome" rotulo="Nome completo" defaultValue={m.nome} required />
                <Campo id={`cpf-${m.usuario_id}`} name="cpf" rotulo="CPF" defaultValue={m.cpf?.includes("*") ? "" : formatarCpf(m.cpf)} inputMode="numeric" />
                <Campo id={`just-${m.usuario_id}`} name="justificativa" rotulo="Justificativa" required minLength={5}
                  placeholder="Ex.: certidão de casamento" />
              </Formulario>
            </details>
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
