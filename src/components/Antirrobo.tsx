import Script from "next/script";

// Campo-isca (invisível para pessoas e leitores de tela) + widget Turnstile quando configurado.
export function Antirrobo({ chave }: { chave?: string }) {
  return (
    <>
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="site_empresa">Não preencha este campo</label>
        <input id="site_empresa" name="site_empresa" type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      {chave && (
        <>
          <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" strategy="afterInteractive" />
          <div className="cf-turnstile" data-sitekey={chave} data-language="pt-br" />
        </>
      )}
    </>
  );
}
