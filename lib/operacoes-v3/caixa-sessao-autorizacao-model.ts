// Escopo do token de supervisor para usar o caixa de outro operador. Puro: a tela pede a senha
// com este mesmo escopo e o servidor confere em `caixa-sessao-autorizacao.ts`.

/** Ação do token de supervisor que autoriza usar a sessão de caixa de outro operador. */
export const ACAO_CAIXA_SESSAO_COMPARTILHADA_V3 = "caixa_os_sessao_compartilhada";

/** Recurso do token: a sessão exata, desta loja. */
export function recursoSessaoCaixaV3(storeId: string, sessaoId: string): string {
  return `sessao:${storeId}:${sessaoId}`;
}
