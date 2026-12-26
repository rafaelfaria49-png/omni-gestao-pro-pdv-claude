/**
 * Dados institucionais exibidos nas páginas públicas (/privacy, /terms, /data-deletion).
 *
 * Fonte única: qualquer mudança de entidade responsável, contato ou data de vigência é feita AQUI.
 * Situação (GOAL 008): textos preparados para aprovação do Founder. A entidade abaixo é a que está
 * registrada hoje no portfólio da Meta; a titularidade jurídica do software NÃO é presumida por isso.
 */
export const LEGAL = {
  produto: "OmniGestão Pro",
  /** Razão social registrada no portfólio empresarial da Meta (Business ID 844282315437370). */
  entidade: "RF DE LIMA TAGUAI",
  nomeComercial: "RafaCell Assistec",
  pais: "Brasil",
  /** Canal de contato já publicado em /privacy antes do GOAL 008. */
  email: "rafacellassistec49@gmail.com",
  site: "https://app.omnigestaopro.tech",
  vigencia: { iso: "2026-12-26", pt: "26 de dezembro de 2026", en: "December 26, 2026" },
} as const
