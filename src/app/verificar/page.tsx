import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Campo } from "@/components/Formulario";
import { PaginaSimples } from "@/components/PaginaSimples";
import { supabaseConfigurado } from "@/lib/env";
import { formatarDataHora, rotuloNivel, type NivelAcesso } from "@/lib/protocolo";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Verificar autenticidade de documento" };

type Resultado = {
  orgao: string; orgao_slug: string; tipo: string; numero: number; ano: number; protocolo: string; emitido_em: string;
  situacao: string; nivel_acesso: NivelAcesso; assunto: string | null; documento_id: string | null;
};

type AssinaturaRegistrada = { nome: string; funcao: string; modalidade: string; em: string; cpf: string | null; anexo: string | null; sha256: string };

// Página pública: confirma que o documento existe e foi emitido pela plataforma. Para documento
// restrito ou sigiloso mostra só a identificação, sem assunto nem conteúdo (LGPD e sigilo).
export default async function Verificar({ searchParams }: PageProps<"/verificar">) {
  await connection();
  const bruto = (await searchParams).codigo;
  const codigo = typeof bruto === "string" ? bruto.trim().slice(0, 40) : "";
  let resultado: Resultado | null = null;
  let assinaturas: AssinaturaRegistrada[] = [];
  if (codigo && supabaseConfigurado()) {
    const supabase = await createClient();
    const [{ data }, { data: lista }] = await Promise.all([
      supabase.rpc("verificar_autenticidade", { p_codigo: codigo }),
      supabase.rpc("assinaturas_por_codigo", { p_codigo: codigo }),
    ]);
    resultado = (data as Resultado | null) ?? null;
    assinaturas = (lista as AssinaturaRegistrada[] | null) ?? [];
  }

  return (
    <PaginaSimples titulo="Verificar autenticidade" largura="max-w-2xl">
      <p>Informe o código verificador impresso no documento (ou leia o QR Code).</p>
      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Campo id="codigo" rotulo="Código verificador" defaultValue={codigo} placeholder="Ex.: K7QM-3XPA-9TRD" required
            autoComplete="off" />
        </div>
        <button type="submit" className="botao-primario">Verificar</button>
      </form>

      <p className="mt-3 text-sm">Tem o arquivo PDF assinado? <Link href="/verificar/assinatura">Verifique as assinaturas do arquivo</Link>.</p>

      {codigo && (
        <section aria-labelledby="titulo-resultado" aria-live="polite" className="mt-8">
          <h2 id="titulo-resultado" className="text-xl font-semibold">
            {resultado ? "Documento autêntico" : "Código não encontrado"}
          </h2>
          {resultado ? (
            <dl className="mt-3 grid gap-2 rounded border border-sucesso p-4 sm:grid-cols-[10rem_1fr]">
              <dt className="font-semibold">Órgão emissor</dt><dd>{resultado.orgao}</dd>
              <dt className="font-semibold">Documento</dt><dd>{resultado.tipo} nº {resultado.numero}/{resultado.ano}</dd>
              <dt className="font-semibold">Protocolo</dt><dd>{resultado.protocolo}</dd>
              <dt className="font-semibold">Emitido em</dt><dd>{formatarDataHora(resultado.emitido_em)}</dd>
              <dt className="font-semibold">Situação</dt><dd>{resultado.situacao}</dd>
              <dt className="font-semibold">Acesso</dt><dd>{rotuloNivel[resultado.nivel_acesso]}</dd>
              {resultado.assunto && <><dt className="font-semibold">Assunto</dt><dd>{resultado.assunto}</dd></>}
              {resultado.documento_id && (
                <><dt className="font-semibold">Íntegra</dt>
                <dd><Link href={`/${resultado.orgao_slug}/documentos/${resultado.documento_id}`}>Ver no portal</Link></dd></>
              )}
            </dl>
          ) : (
            <p className="mt-2">Confira se digitou o código corretamente. Documentos não emitidos pela plataforma não têm código válido.</p>
          )}
          {resultado && assinaturas.length > 0 && (
            <>
              <h3 className="mt-6 text-lg font-semibold">Assinaturas</h3>
              <ul className="mt-2 list-disc space-y-1 pl-6">
                {assinaturas.map((a, i) => (
                  <li key={i}>
                    {a.nome} ({a.funcao}){a.cpf ? `, CPF ${a.cpf}` : ""}{a.anexo ? `, no anexo ${a.anexo}` : ""}:{" "}
                    {a.modalidade === "qualificada" ? "assinatura qualificada com certificado ICP-Brasil" : "assinatura eletrônica avançada"} em {formatarDataHora(a.em)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {resultado && resultado.nivel_acesso !== "publico" && (
            <p className="mt-3 text-sm text-texto-suave">
              Documento de acesso {rotuloNivel[resultado.nivel_acesso].toLowerCase()}: a verificação confirma a emissão, sem mostrar o conteúdo.
            </p>
          )}
        </section>
      )}
    </PaginaSimples>
  );
}
