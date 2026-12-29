import "server-only";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { conferirCadeia, lerTitular } from "@/lib/assinatura/certificado";
import { atributosAssinados, montarCms, sha256 } from "@/lib/assinatura/cms";
import { embutirCms, prepararPdf } from "@/lib/assinatura/pades";
import { deBase64, garantirBase, gravarVersao, paraBase64, versaoAtual, type Solicitacao } from "@/lib/assinatura/servidor";
import { verificarPdf } from "@/lib/assinatura/verificar";
import type { Orgao } from "@/lib/tipos";
import { mensagemErro } from "@/lib/erros";
import { createClient } from "@/lib/supabase/server";
import { origemAtual } from "@/lib/verificacao";

// Fica fora das server actions de propósito: as bibliotecas de PDF e de certificado entram
// uma vez só no pacote do servidor (rota /<órgão>/painel/assinaturas/assinar), junto com as
// demais rotas que geram PDF, em vez de serem copiadas para cada página.

async function contexto() {
  const h = await headers();
  return { ip: (h.get("cf-connecting-ip") ?? h.get("x-forwarded-for") ?? "").split(",")[0].trim() || null, agente: h.get("user-agent") };
}

async function carregarSolicitacao(supabase: Awaited<ReturnType<typeof createClient>>, id: string) {
  const { data } = await supabase.from("solicitacoes_assinatura")
    .select("id, orgao_id, documento_id, anexo_id, usuario_id, funcao, ordem, modalidade, situacao, externo").eq("id", id).maybeSingle();
  return data as Solicitacao | null;
}

// Quem assina: servidor pela área restrita ou signatário externo pela Central (req. 139).
// As rotas conferem o acesso e montam o ator; as regras de vez, 2FA e CPF ficam no banco.
export type Ator = { slug: string; orgao: Orgao; usuarioId: string; externo: boolean };

function revalidar(ator: Ator, documentoId?: string) {
  revalidatePath(ator.externo ? `/${ator.slug}/central/assinaturas` : `/${ator.slug}/painel/assinaturas`);
  if (documentoId) revalidatePath(`/${ator.slug}/painel/documentos/${documentoId}`);
}

export type ResultadoLote = { solicitacao: string; ok: boolean; mensagem: string };

// Assinatura eletrônica avançada (req. 137): conta pessoal com 2FA e confirmação do código do
// autenticador no momento de assinar; registra o hash SHA-256 da versão assinada. Serve para
// uma assinatura ou para um lote (req. 148, 149), com resultado por documento.
export async function assinarAvancada(ator: Ator, solicitacoes: string[], codigo: string): Promise<{ erro?: string; resultados?: ResultadoLote[] }> {
  const { orgao, slug } = ator;
  if (!solicitacoes.length) return { erro: "Escolha ao menos um documento." };
  const supabase = await createClient();
  const { data: fatores } = await supabase.auth.mfa.listFactors();
  const fator = fatores?.totp.find((f) => f.status === "verified");
  if (!fator) return { erro: "Cadastre o autenticador (2FA) em Minha conta > Segurança para assinar." };
  const { error: erroCodigo } = await supabase.auth.mfa.challengeAndVerify({ factorId: fator.id, code: codigo.replace(/\D/g, "") });
  if (erroCodigo) return { erro: "Código inválido ou expirado. Use o código atual do aplicativo autenticador." };

  const { ip, agente } = await contexto();
  const origem = await origemAtual();
  const resultados: ResultadoLote[] = [];
  const documentos = new Set<string>();
  for (const id of solicitacoes.slice(0, 50)) {
    try {
      const s = await carregarSolicitacao(supabase, id);
      if (!s || s.situacao !== "pendente" || s.usuario_id !== ator.usuarioId) { resultados.push({ solicitacao: id, ok: false, mensagem: "Pedido não está mais pendente." }); continue; }
      if (s.modalidade === "qualificada") { resultados.push({ solicitacao: id, ok: false, mensagem: "Este documento pede assinatura com certificado ICP-Brasil." }); continue; }
      const { versao } = await garantirBase(supabase, orgao, s, origem);
      const { error } = await supabase.rpc("registrar_assinatura", {
        p_solicitacao: s.id, p_modalidade: "avancada", p_versao: versao.id, p_sha256: versao.sha256, p_tamanho: versao.tamanho,
        p_certificado: null, p_cpf: null, p_ip: ip, p_agente: agente,
      });
      if (error) { resultados.push({ solicitacao: id, ok: false, mensagem: mensagemErro(error) }); continue; }
      documentos.add(s.documento_id);
      resultados.push({ solicitacao: id, ok: true, mensagem: "Assinado." });
    } catch (e) {
      resultados.push({ solicitacao: id, ok: false, mensagem: (e as Error).message });
    }
  }
  revalidar(ator);
  for (const d of documentos) revalidatePath(`/${slug}/painel/documentos/${d}`);
  return { resultados };
}

// Assinatura qualificada (req. 138, 141): o navegador manda a cadeia do certificado, o servidor
// confere a cadeia ICP-Brasil e a revogação, reserva o campo no PDF e devolve os atributos que
// a chave privada (que nunca sai do computador) vai assinar.
export async function prepararQualificada(ator: Ator, solicitacaoId: string, cadeiaBase64: string[]): Promise<{ erro?: string; preparo?: string; atributos?: string; titular?: string }> {
  const { orgao } = ator;
  const supabase = await createClient();
  const s = await carregarSolicitacao(supabase, solicitacaoId);
  if (!s || s.situacao !== "pendente" || s.usuario_id !== ator.usuarioId) return { erro: "Pedido não está pendente para você." };
  if (s.modalidade === "avancada") return { erro: "Este pedido é de assinatura avançada." };
  if (!cadeiaBase64.length || cadeiaBase64.length > 10) return { erro: "Certificado não recebido." };
  try {
    const cadeia = cadeiaBase64.map(deBase64);
    const titular = lerTitular(cadeia[0]);
    const agora = new Date();
    const conferida = await conferirCadeia(cadeia, agora);
    if (!conferida.confiavel) return { erro: `Certificado não aceito: ${conferida.problemas.join("; ")}.` };
    const { data: ident } = await supabase.rpc("identificacao_signatario", { p_orgao: orgao.id, p_externo: ator.externo });
    const cpfCadastro = (ident as { cpf: string | null }[] | null)?.[0]?.cpf;
    if (cpfCadastro && titular.cpf && cpfCadastro !== titular.cpf) return { erro: "O CPF do certificado não é o do seu cadastro." };

    const { bytes } = await garantirBase(supabase, orgao, s, await origemAtual());
    const preparado = await prepararPdf(bytes, {
      nome: titular.nome, motivo: `${s.funcao} · assinatura digital ICP-Brasil`, local: `${orgao.municipio}/${orgao.uf}`, data: agora,
    });
    const atributos = await atributosAssinados(preparado.hash, cadeia[0]);
    await supabase.from("assinatura_preparos").delete().eq("solicitacao_id", s.id);
    const { data, error } = await supabase.from("assinatura_preparos").insert({
      solicitacao_id: s.id, pdf: paraBase64(preparado.pdf), inicio: preparado.inicio, fim: preparado.fim,
      atributos: paraBase64(atributos), cadeia: cadeiaBase64, titular: { ...titular, cadeia: conferida },
    }).select("id").single();
    if (error) return { erro: mensagemErro(error) };
    return { preparo: data.id, atributos: paraBase64(atributos), titular: titular.nome };
  } catch (e) {
    return { erro: (e as Error).message };
  }
}

export async function concluirQualificada(ator: Ator, preparoId: string, assinaturaBase64: string): Promise<{ erro?: string; ok?: string }> {
  const supabase = await createClient();
  const { data: preparo } = await supabase.from("assinatura_preparos")
    .select("id, solicitacao_id, pdf, inicio, fim, atributos, cadeia, titular, criado_em").eq("id", preparoId).maybeSingle();
  if (!preparo) return { erro: "Preparo da assinatura não encontrado. Tente de novo." };
  if (Date.now() - new Date(preparo.criado_em).getTime() > 15 * 60 * 1000) return { erro: "O preparo expirou. Tente de novo." };
  const s = await carregarSolicitacao(supabase, preparo.solicitacao_id);
  if (!s || s.usuario_id !== ator.usuarioId) return { erro: "Pedido não encontrado." };
  try {
    const cadeia = (preparo.cadeia as string[]).map(deBase64);
    const cms = montarCms(deBase64(preparo.atributos), deBase64(assinaturaBase64), cadeia);
    const pdf = embutirCms({ pdf: deBase64(preparo.pdf), inicio: preparo.inicio, fim: preparo.fim }, cms);
    const conferencia = await verificarPdf(pdf, false);
    const ultima = conferencia.assinaturas[conferencia.assinaturas.length - 1];
    if (!ultima?.integra || !ultima.autentica || !ultima.cobreArquivoInteiro) return { erro: "A assinatura recebida não confere com o certificado. Nada foi gravado." };
    const anterior = await versaoAtual(supabase, s.documento_id, s.anexo_id);
    const versao = await gravarVersao(supabase, s, pdf, "assinatura_qualificada", (anterior?.versao ?? 1) + 1);
    const titular = preparo.titular as { cpf: string | null };
    const { ip, agente } = await contexto();
    const { error } = await supabase.rpc("registrar_assinatura", {
      p_solicitacao: s.id, p_modalidade: "qualificada", p_versao: versao.id, p_sha256: versao.sha256, p_tamanho: versao.tamanho,
      p_certificado: preparo.titular, p_cpf: titular.cpf, p_ip: ip, p_agente: agente,
    });
    if (error) return { erro: mensagemErro(error) };
    revalidar(ator, s.documento_id);
    return { ok: "Assinado com certificado ICP-Brasil." };
  } catch (e) {
    return { erro: (e as Error).message };
  }
}

// Assinatura qualificada com certificado em nuvem (req. 138, 148, 149): com o token do PSC já
// autorizado pelo titular, prepara cada PDF, manda todos os hashes numa chamada só e embute as
// assinaturas devolvidas. Cada documento é conferido antes de gravar, como no A1.
export async function assinarComPsc(
  ator: Ator, solicitacoes: string[], psc: { cadeia: string[]; cpf: string | null; rotulos?: Map<string, string> },
  assinar: (itens: { id: string; rotulo: string; hash: string }[]) => Promise<Map<string, string>>,
): Promise<ResultadoLote[]> {
  const resultados: ResultadoLote[] = [];
  const preparos: { solicitacao: string; preparo: string; hash: string }[] = [];
  const cert = deBase64(psc.cadeia[0]);
  if (psc.cpf) {
    const titular = lerTitular(cert);
    if (titular.cpf && titular.cpf !== psc.cpf.replace(/\D/g, "")) {
      return solicitacoes.map((id) => ({ solicitacao: id, ok: false, mensagem: "O certificado devolvido pelo provedor não é do CPF que autorizou." }));
    }
  }
  for (const id of solicitacoes) {
    const prep = await prepararQualificada(ator, id, psc.cadeia);
    if (prep.erro || !prep.preparo || !prep.atributos) { resultados.push({ solicitacao: id, ok: false, mensagem: prep.erro ?? "Falha ao preparar." }); continue; }
    preparos.push({ solicitacao: id, preparo: prep.preparo, hash: paraBase64(await sha256(deBase64(prep.atributos))) });
  }
  if (!preparos.length) return resultados;
  let assinaturas: Map<string, string>;
  try {
    assinaturas = await assinar(preparos.map((p) => ({ id: p.solicitacao, rotulo: psc.rotulos?.get(p.solicitacao) ?? "Documento", hash: p.hash })));
  } catch (e) {
    return [...resultados, ...preparos.map((p) => ({ solicitacao: p.solicitacao, ok: false, mensagem: (e as Error).message }))];
  }
  for (const p of preparos) {
    const raw = assinaturas.get(p.solicitacao);
    if (!raw) { resultados.push({ solicitacao: p.solicitacao, ok: false, mensagem: "O provedor não devolveu a assinatura deste documento." }); continue; }
    const fim = await concluirQualificada(ator, p.preparo, raw);
    resultados.push({ solicitacao: p.solicitacao, ok: !fim.erro, mensagem: fim.erro ?? "Assinado com certificado ICP-Brasil em nuvem." });
  }
  return resultados;
}
