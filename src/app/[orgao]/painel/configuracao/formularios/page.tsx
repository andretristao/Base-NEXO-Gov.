import type { Metadata } from "next";
import Link from "next/link";
import { Campo, CampoSelecao, Formulario } from "@/components/Formulario";
import { exigirAcessoOrgao } from "@/lib/dal";
import { carregarFormularios } from "@/lib/formularios-dados";
import { ehEstrutura } from "@/lib/formularios";
import { formatarDataHora } from "@/lib/protocolo";
import { carregarAssuntos, carregarConfiguracao } from "@/lib/protocolo-dados";
import { carregarCarta } from "@/lib/central-dados";
import { criarFormulario } from "./actions";

export const metadata: Metadata = { title: "Formulários" };

export default async function Formularios({ params }: PageProps<"/[orgao]/painel/configuracao/formularios">) {
  const { orgao: slug } = await params;
  const { orgao } = await exigirAcessoOrgao(slug, ["administrador"]);
  const [formularios, assuntos, config, carta] = await Promise.all([
    carregarFormularios(orgao.id), carregarAssuntos(orgao.id), carregarConfiguracao(orgao.id), carregarCarta(orgao.id),
  ]);
  const usos = (id: string) => [
    ...carta.servicos.filter((s) => s.formulario_id === id).map((s) => `serviço ${s.nome}`),
    ...assuntos.filter((a) => a.formulario_id === id).map((a) => `assunto ${a.nome}`),
    ...config.tipos.filter((t) => t.formulario_id === id).map((t) => `tipo ${t.nome}`),
  ];

  return (
    <>
      <h1 className="text-2xl font-bold">Formulários</h1>
      <p className="mt-1 max-w-3xl text-texto-suave">
        Monte formulários com campos, seções e regras, sem programação, e ligue-os a um serviço da Carta, a um assunto ou a
        um tipo de documento. O cidadão preenche na Central de Atendimento; a equipe, ao criar o documento ou depois, nos
        campos de uso interno. Vale o formulário do serviço; sem ele, o do assunto; sem ele, o do tipo.
      </p>

      <table className="mt-6 w-full max-w-5xl text-left">
        <caption className="sr-only">Formulários cadastrados</caption>
        <thead>
          <tr className="border-b border-borda">
            <th scope="col" className="py-2 pr-3">Formulário</th>
            <th scope="col" className="py-2 pr-3">Campos</th>
            <th scope="col" className="py-2 pr-3">Usado em</th>
            <th scope="col" className="py-2 pr-3">Versão</th>
            <th scope="col" className="py-2">Situação</th>
          </tr>
        </thead>
        <tbody>
          {formularios.map((f) => {
            const u = usos(f.id);
            return (
              <tr key={f.id} className="border-b border-borda align-top">
                <td className="py-2 pr-3"><Link href={`/${slug}/painel/configuracao/formularios/${f.id}`}>{f.nome}</Link>
                  {f.descricao && <p className="text-sm text-texto-suave">{f.descricao}</p>}</td>
                <td className="py-2 pr-3">{f.campos.filter((c) => !ehEstrutura(c)).length}</td>
                <td className="py-2 pr-3 text-sm">{u.length ? u.join("; ") : "Não ligado"}</td>
                <td className="py-2 pr-3 text-sm">{f.versao} · {formatarDataHora(f.atualizado_em)}</td>
                <td className="py-2">{f.ativo ? "Ativo" : "Inativo"}</td>
              </tr>
            );
          })}
          {formularios.length === 0 && <tr><td colSpan={5} className="py-3 text-texto-suave">Nenhum formulário cadastrado.</td></tr>}
        </tbody>
      </table>

      <h2 className="mt-10 text-xl font-semibold">Novo formulário</h2>
      <Formulario acao={criarFormulario} botao="Criar e montar os campos" className="mt-3 grid max-w-3xl items-end gap-4 sm:grid-cols-2">
        <input type="hidden" name="orgao" value={slug} />
        <Campo id="nome" rotulo="Nome" required maxLength={200} placeholder="Ex.: Requerimento de aposentadoria" />
        <CampoSelecao id="copiar_de" rotulo="Começar de" vazio="Formulário em branco"
          opcoes={formularios.map((f) => ({ valor: f.id, rotulo: `Cópia de ${f.nome}` }))} />
        <div className="sm:col-span-2"><Campo id="descricao" rotulo="Descrição (opcional)" maxLength={500} /></div>
      </Formulario>
    </>
  );
}
