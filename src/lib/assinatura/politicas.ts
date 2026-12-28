// Políticas de assinatura PAdES da ICP-Brasil (DOC-ICP-15.03), conforme a LPA oficial
// (http://politicas.icpbrasil.gov.br/LPA_PAdES.der). O hash é o SHA-256 do arquivo .der da política.
export type PoliticaAssinatura = { oid: string; nome: string; uri: string; sha256: string; inicio: string; fim: string };

export const POLITICAS_PADES: PoliticaAssinatura[] = [
  { oid: "2.16.76.1.7.1.11.1.1", nome: "AD-RB (Referência Básica) v1.1", uri: "http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RB_v1_1.der",
    sha256: "95752d26ca974d46675ae7fb787b606a71ea941f26b59f6b6a321f97d63b9cb1", inicio: "2018-05-14", fim: "2029-03-02" },
  { oid: "2.16.76.1.7.1.11.1", nome: "AD-RB (Referência Básica) v1.0", uri: "http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RB_v1_0.der",
    sha256: "739a8249a24b681e4b2280e16055d254b26b684a7ac7bc0e5aca234cc0506bbd", inicio: "2015-08-25", fim: "2029-03-02" },
  { oid: "2.16.76.1.7.1.12.1.1", nome: "AD-RT (com carimbo do tempo) v1.1", uri: "http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RT_v1_1.der",
    sha256: "953f7a202391c912216b9e84cf5dae75fe3e10e7f725fc77b60fca32fbac6426", inicio: "2018-05-14", fim: "2029-03-02" },
  { oid: "2.16.76.1.7.1.12.1", nome: "AD-RT (com carimbo do tempo) v1.0", uri: "http://politicas.icpbrasil.gov.br/PA_PAdES_AD_RT_v1_0.der",
    sha256: "92d4f1c9cf16ae43a7e6461470b9474cc97dc9f9ff03ade6eeaf3f1ff8c11380", inicio: "2015-08-25", fim: "2029-03-02" },
];

// Política usada nas assinaturas qualificadas da plataforma.
export const POLITICA_PADRAO = POLITICAS_PADES[0];
