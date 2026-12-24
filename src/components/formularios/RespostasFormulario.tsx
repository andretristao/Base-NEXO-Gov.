import { ehEstrutura, exibirValor, type CampoFormulario, type Respostas } from "@/lib/formularios";

// Leitura das respostas de um formulário preenchido, com os títulos de seção.
export function RespostasFormulario({ campos, respostas, mascarar }: {
  campos: CampoFormulario[];
  respostas: Respostas;
  // troca CPF/CNPJ pela forma mascarada (LGPD) para quem não pode ver dados pessoais
  mascarar?: (texto: string) => string;
}) {
  const blocos: { titulo?: string; itens: CampoFormulario[] }[] = [{ itens: [] }];
  for (const c of campos) {
    if (c.tipo === "titulo") blocos.push({ titulo: c.rotulo, itens: [] });
    else if (!ehEstrutura(c) && c.id in respostas) blocos[blocos.length - 1].itens.push(c);
  }
  const preenchidos = blocos.filter((b) => b.itens.length);
  if (!preenchidos.length) return <p className="text-texto-suave">Nenhuma resposta.</p>;
  return (
    <div className="space-y-4">
      {preenchidos.map((b, i) => (
        <div key={i}>
          {b.titulo && <h3 className="font-semibold">{b.titulo}</h3>}
          <dl className="mt-1 grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {b.itens.map((c) => {
              const v = exibirValor(c, respostas[c.id]);
              return (
                <div key={c.id} className={c.tipo === "texto_longo" || c.tipo === "endereco" ? "sm:col-span-2" : ""}>
                  <dt className="text-sm text-texto-suave">{c.rotulo}</dt>
                  <dd className="whitespace-pre-line">{mascarar ? mascarar(v) : v}</dd>
                </div>
              );
            })}
          </dl>
        </div>
      ))}
    </div>
  );
}
